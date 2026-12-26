package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	bolt "go.etcd.io/bbolt"
)

// Границы семейства не гарантируют непрерывность или наличие всех рядов.
type metricSpan struct {
	First int64 `json:"first"`
	Last  int64 `json:"last"`
}
type metricBounds map[string]*metricSpan

func (b metricBounds) include(f string, ms int64, w historyWindow) {
	if ms <= 0 || !w.contains(time.UnixMilli(ms)) {
		return
	}
	if b[f] == nil {
		b[f] = &metricSpan{ms, ms}
		return
	}
	b[f].First = min(b[f].First, ms)
	b[f].Last = max(b[f].Last, ms)
}

// Обходим только заполненные элементы кольца, без копии всех рядов.
func ringSpan[T any](b metricBounds, f string, w historyWindow, points []T, idx int, full bool, stamp func(T) int64) {
	n := idx
	if full {
		n = len(points)
	}
	for i := 0; i < n; i++ {
		at := stamp(points[(idx-n+i+len(points))%len(points)])
		if at >= w.from.UnixMilli() {
			b.include(f, at, w)
			break
		}
	}
	if n > 0 {
		b.include(f, stamp(points[(idx+len(points)-1)%len(points)]), w)
	}
}

func (m *monitorService) ramBounds(ctx context.Context, key string, w historyWindow) (metricBounds, bool) {
	b := metricBounds{}
	collectorMu.RLock()
	tp := collectorByBootstrap[key]
	collectorMu.RUnlock()
	if tp != nil {
		for _, p := range tp.GetPoints() {
			b.include("throughput", p.Timestamp, w)
		}
	}
	eventCollectorMu.RLock()
	events := eventCollectorByBootstrap[key]
	eventCollectorMu.RUnlock()
	if events != nil {
		for _, p := range events.GetEvents() {
			b.include("events", p.Timestamp, w)
		}
	}
	m.mu.Lock()
	for _, s := range m.profiles[key] {
		for _, p := range s.GetAll() {
			b.include("ssh", p.At.UnixMilli(), w)
		}
	}
	for _, r := range m.jmx.history {
		if r.key == key {
			b.include("jmx", r.point.At.UnixMilli(), w)
		}
	}
	m.mu.Unlock()
	lagCollectorMu.RLock()
	lag := lagCollectorByBootstrap[key]
	lagCollectorMu.RUnlock()
	if lag != nil {
		if s, ok := lag.storage.(*lagMetricsStorage); ok {
			s.mu.RLock()
			for _, r := range s.data {
				if ctx.Err() != nil {
					break
				}
				r.mu.RLock()
				ringSpan(b, "lag", w, r.points, r.idx, r.full, func(p LagPoint) int64 { return p.Timestamp })
				r.mu.RUnlock()
			}
			s.mu.RUnlock()
		}
	}
	topicsCollectorMu.RLock()
	tc := topicsCollectorByBootstrap[key]
	topicsCollectorMu.RUnlock()
	if tc != nil {
		if s, ok := tc.storage.(*topicsMetricsStorage); ok {
			s.mu.RLock()
			for _, r := range s.data {
				if ctx.Err() != nil {
					break
				}
				r.mu.RLock()
				ringSpan(b, "topic", w, r.points, r.idx, r.full, func(p TopicsPanelPoint) int64 { return p.Timestamp })
				r.mu.RUnlock()
			}
			s.mu.RUnlock()
		}
	}
	return b, ctx.Err() != nil
}

var errBoundsLimit = errors.New("превышен лимит серий")

// Seek по серии к первой и последней точке окна. Не читаем промежуточную историю.
func (s *boltMetrics) diskBounds(ctx context.Context, q metricSeries, w historyWindow) (metricBounds, error) {
	out := metricBounds{}
	budget := metricQueryBytes
	remaining := 3072
	err := s.db.View(func(tx *bolt.Tx) error {
		bucket := tx.Bucket([]byte(metricSchema))
		if bucket == nil {
			return errMetricsSchema
		}
		c := bucket.Cursor()
		for _, family := range []string{"throughput", "events", "lag", "topic", "ssh", "jmx"} {
			q.family, q.series = family, "x"
			prefix, err := q.prefix()
			if err != nil {
				return err
			}
			prefix = prefix[:len(prefix)-3]
			for k, _ := c.Seek(prefix); bytes.HasPrefix(k, prefix); {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if remaining == 0 {
					return errBoundsLimit
				}
				remaining--
				series, _, err := parseMetricKey(k)
				if err != nil {
					return err
				}
				p, err := series.prefix()
				if err != nil {
					return err
				}
				check := func(k, v []byte) error {
					budget -= len(k) + len(v)
					if budget < 0 || !validMetric(series, k, v) {
						return errMetricIdentity
					}
					_, ns, err := parseMetricKey(k)
					if err != nil {
						return err
					}
					out.include(family, time.Unix(0, ns).UnixMilli(), w)
					return nil
				}
				first, v := c.Seek(binary.BigEndian.AppendUint64(bytes.Clone(p), uint64(w.from.UnixNano())))
				if bytes.HasPrefix(first, p) {
					if err := check(first, v); err != nil {
						return err
					}
					k2, _ := c.Seek(binary.BigEndian.AppendUint64(bytes.Clone(p), uint64(w.to.UnixNano())+1))
					var last, value []byte
					if k2 == nil {
						last, value = c.Last()
					} else {
						last, value = c.Prev()
					}
					if bytes.HasPrefix(last, p) {
						if err := check(last, value); err != nil {
							return err
						}
					}
				}
				k, _ = c.Seek(append(p, 0xff))
			}
		}
		return nil
	})
	return out, err
}

func (m *monitorService) historyBounds(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != "GET" {
		ownerError(w, 405)
		return
	}
	key := getProfileKeyFromRequest(r)
	id, rev, ok := strings.Cut(key, ":")
	revision, err := strconv.ParseUint(rev, 10, 64)
	if !ok || err != nil || rev != r.Header.Get("X-Kafka-Profile-Revision") {
		ownerError(w, 409)
		return
	}
	now := time.Now()
	window := historyWindow{now.Add(-activeHistoryWindow), now}
	ctx, cancel := context.WithTimeout(r.Context(), 250*time.Millisecond)
	defer cancel()
	ram, partial := m.ramBounds(ctx, key, window)
	disk := metricBounds{}
	if e := persistentMetrics; e != nil {
		cluster := e.cluster(key)
		e.mu.Lock()
		db, _ := e.store.(*boltMetrics)
		e.mu.Unlock()
		if cluster == "" || db == nil {
			partial = true
		} else {
			q := metricSeries{profile: id, revision: revision, cluster: cluster}
			// В горячем индексе есть восстановленные и ещё не записанные точки.
			hotWindow := historyWindow{now.Add(-e.cfg.hotWindow), now}
			e.hot.mu.RLock()
			for s, keys := range e.hot.bySeries {
				if s.profile != id || s.revision != revision || s.cluster != cluster {
					continue
				}
				prefix, err := s.prefix()
				if err != nil {
					partial = true
					continue
				}
				for k := range keys {
					ns := int64(binary.BigEndian.Uint64([]byte(k[len(prefix) : len(prefix)+8])))
					ram.include(s.family, time.Unix(0, ns).UnixMilli(), hotWindow)
				}
			}
			e.hot.mu.RUnlock()
			disk, err = db.diskBounds(ctx, q, window)
			partial = partial || err != nil
			if cluster != e.cluster(key) {
				ownerError(w, 409)
				return
			}
		}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"ram": ram, "disk": disk, "partial": partial, "retentionHours": int(activeHistoryWindow / time.Hour)})
}
