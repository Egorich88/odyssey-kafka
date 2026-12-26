package main

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Настройки из окружения не входят в профиль подключения и REST API.
const communityHours = 72

func retentionHours(n int, legacy bool) int {
	if n > communityHours || (legacy && n > communityHours/24) {
		log.Print("[metrics] Community: срок ограничен до 72 ч, очистка удалит более старую историю")
		return communityHours
	}
	if legacy {
		return n * 24
	}
	return n
}

func validRetention(n int) bool { return n == 1 || n == 6 || n == 24 || n == 72 }

func (c metricsConfig) retention() time.Duration {
	return time.Duration(min(c.hours, communityHours)) * time.Hour
}

type metricsConfig struct {
	dir                               string
	hours                             int
	cleanup                           time.Duration
	reserve                           uint64
	queueCount, queueBytes, batchSize int
	flush, hotWindow, lockTimeout     time.Duration
	diskLimit                         int64
}

func defaultMetricsConfig() metricsConfig {
	return metricsConfig{hours: communityHours, cleanup: time.Hour, reserve: 128 << 20, dir: "/var/lib/odyssey/metrics", queueCount: 10000, queueBytes: 32 << 20, batchSize: 500,
		flush: 2 * time.Second, hotWindow: time.Hour, lockTimeout: time.Second, diskLimit: 2 << 30}
}

func (c metricsConfig) validate() error {
	if !validRetention(c.hours) || c.cleanup < time.Minute || c.cleanup > 24*time.Hour || c.reserve == 0 || !filepath.IsAbs(c.dir) || c.queueCount < 1 || c.queueCount > 1000000 || c.queueBytes < 1 || c.queueBytes > 1<<30 ||
		c.batchSize < 1 || c.batchSize > c.queueCount || c.batchSize > 10000 || c.flush < time.Millisecond || c.flush > time.Minute ||
		c.hotWindow <= 0 || c.hotWindow > time.Hour || c.lockTimeout <= 0 || c.lockTimeout > time.Minute || c.diskLimit <= 0 {
		return errors.New("недопустимые параметры истории метрик")
	}
	return nil
}

func metricsConfigFromEnv() (metricsConfig, error) {
	c := defaultMetricsConfig()
	const prefix = "ODYSSEY_METRICS_"
	if path := os.Getenv(prefix + "DIR"); path != "" {
		c.dir = path
	}
	for name, ptr := range map[string]any{
		"CLEANUP_INTERVAL": &c.cleanup, "MIN_FREE_BYTES": &c.reserve, "QUEUE_COUNT": &c.queueCount, "QUEUE_BYTES": &c.queueBytes,
		"BATCH_SIZE": &c.batchSize, "FLUSH": &c.flush, "HOT_WINDOW": &c.hotWindow,
		"LOCK_TIMEOUT": &c.lockTimeout, "DISK_BYTES": &c.diskLimit,
	} {
		if value := os.Getenv(prefix + name); value != "" {
			var err error
			switch p := ptr.(type) {
			case *int:
				*p, err = strconv.Atoi(value)
			case *uint64:
				*p, err = strconv.ParseUint(value, 10, 64)
			case *int64:
				*p, err = strconv.ParseInt(value, 10, 64)
			case *time.Duration:
				*p, err = time.ParseDuration(value)
			}
			if err != nil {
				return c, fmt.Errorf("некорректная переменная %s%s", prefix, name)
			}
		}
	}
	raw, legacy := os.Getenv(prefix+"RETENTION_HOURS"), false
	if raw == "" {
		raw, legacy = os.Getenv(prefix+"RETENTION_DAYS"), true
	}
	if raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			return c, fmt.Errorf("некорректный срок хранения метрик")
		}
		if legacy && n != 1 && n != 7 && n != 30 {
			return c, errors.New("неверный срок в днях")
		}
		c.hours = retentionHours(n, legacy)
	}
	if c.hotWindow > time.Hour {
		c.hotWindow = time.Hour
	}
	return c, c.validate()
}

type metricStats struct {
	Recovery                                                                         string
	Cleaned                                                                          time.Time
	Aggregated                                                                       uint64
	Rollups, RollupPasses                                                            uint64
	Deleted, CleanupErrors, Recovered, RecoveryErrors, Invalid, DiskStops, FreeBytes uint64
	FileBytes                                                                        int64
	State                                                                            string
	Pending, Bytes                                                                   int
	Dropped, UnknownCluster, WriteErrors                                             uint64
}

type metricEngine struct {
	hot      metricHot
	wake     chan struct{}
	cfg      metricsConfig
	store    metricBatchStore
	cluster  func(string) string
	queue    chan metricRecord
	done     chan struct{}
	mu       sync.Mutex
	stats    metricStats
	closed   bool
	closeErr error
}

// Устанавливается в main до запуска сборщиков и дальше не меняется.
var persistentMetrics *metricEngine

func newMetricEngine(c metricsConfig, store metricBatchStore, cluster func(string) string) *metricEngine {
	e := &metricEngine{wake: make(chan struct{}, 1), cfg: c, store: store, cluster: cluster, queue: make(chan metricRecord, c.queueCount), done: make(chan struct{}), stats: metricStats{State: "ready", Recovery: "waiting"}}
	if store == nil {
		e.stats.State = "opening"
	}
	go e.run()
	return e
}

func (e *metricEngine) diagnostics() metricStats {
	if e == nil {
		return metricStats{State: "disabled"}
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.stats
}

func (e *metricEngine) drop(unknown bool) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.stats.Dropped++
	if unknown {
		e.stats.UnknownCluster++
	}
	return false
}

// В очередь передаются только собственные байты измерения, без ссылок на профиль.
// Не ждём места в очереди. Бюджет включает пакет в процессе фиксации.
func (e *metricEngine) submit(key, family, series string, at time.Time, point any) bool {
	if e == nil {
		return false
	}
	id, rev, _ := strings.Cut(key, ":")
	revision, err := strconv.ParseUint(rev, 10, 64)
	if err != nil || at.IsZero() || at.UnixNano() <= 0 {
		return e.drop(false)
	}
	cluster := e.cluster(key)
	if cluster == "" {
		return e.drop(true)
	}
	value, err := json.Marshal(point)
	if err != nil || len(value) > maxMetricValue {
		return e.drop(false)
	}
	prefix, err := (metricSeries{id, cluster, revision, family, series}).prefix()
	if err != nil {
		return e.drop(false)
	}
	r := metricRecord{binary.BigEndian.AppendUint64(prefix, uint64(at.UnixNano())), value}
	// У разных событий одного ряда может совпадать миллисекунда.
	if family == "events" {
		hash := sha256.Sum256(value)
		r.key = append(r.key, hash[:]...)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.closed || e.stats.Pending >= e.cfg.queueCount || r.size() > e.cfg.queueBytes-e.stats.Bytes {
		e.stats.Dropped++
		return false
	}
	// Pending ограничен ёмкостью канала, закрытие защищено тем же mutex.
	select {
	case e.queue <- r:
	default:
		e.stats.Dropped++
		return false
	}
	e.stats.Pending++
	e.stats.Bytes += r.size()
	return true
}

func (e *metricEngine) run() {
	defer close(e.done)
	if e.store == nil {
		store, err := openBoltMetrics(e.cfg)
		e.mu.Lock()
		if err != nil {
			e.stats.Recovery = "error"
			e.stats.State = "unavailable"
			e.stats.WriteErrors++
			if errors.Is(err, errMetricsSize) || errors.Is(err, errMetricSpace) {
				e.stats.DiskStops++
			}
			e.closeErr = err
			if !e.closed {
				e.closed = true
				close(e.queue)
			}
			e.stats.Dropped += uint64(e.stats.Pending)
			e.stats.Pending = 0
			e.stats.Bytes = 0
			e.mu.Unlock()
			for range e.queue {
			}
			log.Printf("[metrics] ошибка открытия: %v", err)
			return
		}
		e.store = store
		e.stats.State = "ready"
		e.mu.Unlock()
	}
	db, _ := e.store.(*boltMetrics)
	var sweep *metricSweep
	var pendingCleanup, pendingRecovery, pendingRoll bool
	clean := time.NewTicker(e.cfg.cleanup)
	roll := time.NewTicker(5 * time.Minute)
	defer roll.Stop()
	defer clean.Stop()
	step := time.NewTimer(0)
	defer step.Stop()
	if db != nil {
		pendingCleanup = true
		pendingRecovery = true
	}
	schedule := func() {
		if db != nil && sweep == nil && (pendingCleanup || pendingRecovery || pendingRoll) {
			sweep = &metricSweep{now: time.Now().UTC(), recovery: pendingRecovery, rollOnly: !pendingRecovery && !pendingCleanup}
			if pendingRecovery {
				e.mu.Lock()
				e.stats.Recovery = "running"
				e.mu.Unlock()
				pendingRecovery = false
			} else {
				pendingCleanup = false
				pendingRoll = false
			}
			step.Reset(0)
		}
	}
	schedule()
	timer := time.NewTicker(e.cfg.flush)
	defer timer.Stop()
	batch := make([]metricRecord, 0, e.cfg.batchSize)
	var size int
	flush := func() {
		if len(batch) == 0 {
			return
		}
		err := e.store.writeBatch(batch)
		var fileSize int64
		var free uint64
		if db != nil {
			fileSize, free, _ = db.budget()
		}
		e.mu.Lock()
		e.stats.FileBytes = fileSize
		e.stats.FreeBytes = free
		e.stats.Pending -= len(batch)
		e.stats.Bytes -= size
		if err != nil {
			e.stats.WriteErrors++
			if errors.Is(err, errMetricsSize) || errors.Is(err, errMetricSpace) {
				e.stats.DiskStops++
			}
			e.stats.Dropped += uint64(len(batch))
			e.stats.State = "degraded"
			e.closeErr = err
		} else {
			e.stats.State = "ready"
		}
		e.mu.Unlock()
		clear(batch)
		batch = batch[:0]
		size = 0
	}
	previous := metricStats{State: "ready"}
	defer func() { log.Printf("[metrics] %+v", e.diagnostics()) }()
	for {
		select {
		case <-roll.C:
			pendingRoll = true
			schedule()
		case <-clean.C:
			pendingCleanup = true
			schedule()
		case <-e.wake:
			pendingRecovery = true
			schedule()
		case <-step.C:
			if sweep == nil {
				continue
			}
			done, err := e.step(db, sweep)
			if err != nil {
				e.mu.Lock()
				if sweep.recovery {
					e.stats.Recovery = "error"
					e.stats.RecoveryErrors++
				} else {
					e.stats.CleanupErrors++
				}
				e.stats.State = "degraded"
				e.mu.Unlock()
				log.Printf("[metrics] ошибка обслуживания: %v", err)
			}
			if done {
				if err == nil && sweep.recovery {
					e.mu.Lock()
					e.stats.Recovery = "complete"
					e.mu.Unlock()
				}
				if err == nil && !sweep.recovery {
					e.mu.Lock()
					if !sweep.rollOnly {
						e.stats.Cleaned = time.Now().UTC()
					}
					e.stats.RollupPasses++
					e.mu.Unlock()
				}
				sweep = nil
				schedule()
			} else {
				step.Reset(50 * time.Millisecond)
			}
		case r, ok := <-e.queue:
			if !ok {
				flush()
				err := e.store.Close()
				e.mu.Lock()
				e.closeErr = errors.Join(e.closeErr, err)
				e.stats.State = "closed"
				e.mu.Unlock()
				return
			}
			e.hot.add(r)
			batch = append(batch, r)
			size += r.size()
			if len(batch) == e.cfg.batchSize {
				flush()
			}
		case <-timer.C:
			flush()
			stats := e.diagnostics()
			if stats.Rollups != previous.Rollups || stats.State != previous.State || stats.Dropped != previous.Dropped || stats.Deleted != previous.Deleted || stats.CleanupErrors != previous.CleanupErrors || stats.RecoveryErrors != previous.RecoveryErrors || stats.Recovered != previous.Recovered {
				log.Printf("[metrics] %+v", stats)
			}
			previous = stats
		}
	}
}

func (e *metricEngine) Close() error {
	if e == nil {
		return nil
	}
	e.mu.Lock()
	if !e.closed {
		e.closed = true
		close(e.queue)
	}
	e.mu.Unlock()
	<-e.done
	return e.closeErr
}

func (e *metricEngine) recent(ctx context.Context, s metricSeries, now time.Time, limit int) ([][]byte, error) {
	return e.query(ctx, s, historyWindow{now.Add(-e.cfg.hotWindow), now}, limit)
}

// Не переносим значения конфигурации Kafka в незашифрованную историю.
func storedEvent(event DashboardEvent) DashboardEvent {
	if event.MessageKey == "configChanged" || event.MessageKey == "configRemoved" {
		event.Message = event.MessageKey
		event.MessageArgs = nil
	}
	return event
}
func (e *metricEngine) event(key string, event DashboardEvent) {
	e.submit(key, "events", "cluster", time.UnixMilli(event.Timestamp), storedEvent(event))
}
