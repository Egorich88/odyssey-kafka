package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	bolt "go.etcd.io/bbolt"
)

func testMetricStore(t *testing.T, c metricsConfig) *boltMetrics {
	t.Helper()
	s, err := openBoltMetrics(c)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func TestMetricBoltIsolationRestart(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	c.lockTimeout = 100 * time.Millisecond
	c.flush = time.Minute
	now := time.Now().UTC()
	series := []metricSeries{
		{"x", "c", 1, "ssh", "1"}, {"y", "c", 1, "ssh", "1"}, {"x", "other", 1, "ssh", "1"},
		{"x", "c", 2, "ssh", "1"}, {"x", "c", 1, "jmx", "1"}, {"x", "c", 1, "ssh", "2"},
	}
	for _, cluster := range []string{"c", "other", "c"} {
		s := testMetricStore(t, c)
		if second, err := openBoltMetrics(c); err == nil {
			second.Close()
			t.Fatal("два писателя")
		}
		e := newMetricEngine(c, s, func(string) string { return cluster })
		for i, q := range series {
			if q.cluster != cluster {
				continue
			}
			key := q.profile + ":1"
			if q.revision == 2 {
				key = "x:2"
			}
			for _, offset := range []time.Duration{0, -time.Nanosecond, 0} {
				if !e.submit(key, q.family, q.series, now.Add(offset), i) {
					t.Fatal("запись отклонена")
				}
			}
		}
		if err := e.Close(); err != nil {
			t.Fatal(err)
		}
		if err := e.Close(); err != nil || e.submit("x:1", "ssh", "1", now, 0) {
			t.Fatal("закрытие")
		}
	}
	db := testMetricStore(t, c)
	for i, q := range series {
		rows, err := db.read(t.Context(), q, historyWindow{now.Add(-time.Hour), now}, 10)
		if err != nil || len(rows) != 2 {
			t.Fatalf("%d: %d %v", i, len(rows), err)
		}
		for _, row := range rows {
			var got int
			if json.Unmarshal(row, &got) != nil || got != i {
				t.Fatal("смешивание рядов")
			}
		}
	}
}

func TestMetricBoltConcurrent(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	c.batchSize = 10
	c.flush = 20 * time.Millisecond
	s := testMetricStore(t, c)
	e := newMetricEngine(c, s, func(string) string { return "c" })
	t.Cleanup(func() { _ = e.Close() })
	q := metricSeries{"x", "c", 1, "lag", "g"}
	now := time.Now().UTC()
	var wg sync.WaitGroup
	for i := range 4 {
		wg.Go(func() {
			for j := range 25 {
				n := 25*i + j
				if !e.submit("x:1", "lag", "g", now.Add(time.Duration(n)*time.Millisecond), n) {
					t.Error("переполнение")
				}
				if _, err := e.recent(t.Context(), q, now, 100); err != nil {
					t.Error(err)
				}
			}
		})
	}
	wg.Wait()
	if !e.submit("x:1", "lag", "g", now.Add(-2*time.Hour), -1) {
		t.Fatal("приём")
	}
	deadline := time.Now().Add(5 * time.Second)
	for e.diagnostics().Pending != 0 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	rows, err := e.recent(t.Context(), q, now.Add(time.Second), 200)
	if err != nil || len(rows) != 100 || e.diagnostics().Pending != 0 {
		t.Fatalf("%v %d %+v", err, len(rows), e.diagnostics())
	}
	for i, row := range rows {
		var value int
		if json.Unmarshal(row, &value) != nil || value != i {
			t.Fatalf("нарушен порядок %d", i)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err = e.recent(ctx, q, now, 10); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

// Моделируем зависший вызов записи, затем возвращаем ошибку первого пакета.
type blockedMetricStore struct {
	started chan struct{}
	resume  chan struct{}
	calls   int
}

func (s *blockedMetricStore) Close() error { return nil }
func (s *blockedMetricStore) writeBatch(batch []metricRecord) error {
	s.calls++
	if s.calls == 1 {
		close(s.started)
		<-s.resume
		return os.ErrPermission
	}
	return nil
}
func TestMetricQueueBackpressure(t *testing.T) {
	c := defaultMetricsConfig()
	c.queueCount, c.queueBytes, c.batchSize = 2, 256, 1
	s := &blockedMetricStore{make(chan struct{}), make(chan struct{}), 0}
	e := newMetricEngine(c, s, func(key string) string {
		if key == "missing:1" {
			return ""
		}
		return "c"
	})
	release := sync.OnceFunc(func() { close(s.resume) })
	defer func() { release(); _ = e.Close() }()
	submit := func(n int) bool { return e.submit("p:1", "topic", "t", time.Now(), n) }
	if !submit(1) {
		t.Fatal("первый пакет")
	}
	select {
	case <-s.started:
	case <-time.After(time.Second):
		t.Fatal("writer не запущен")
	}
	done := make(chan bool, 1)
	go func() {
		done <- !e.submit("p:1", "topic", "t", time.Now(), make([]byte, 256)) && submit(2) && !submit(3) && !e.submit("missing:1", "ssh", "1", time.Now(), 0)
	}()
	select {
	case ok := <-done:
		if !ok {
			t.Fatal("лимиты очереди")
		}
	case <-time.After(time.Second):
		t.Fatal("сборщик ждёт диск")
	}
	if d := e.diagnostics(); d.Pending != 2 || d.Bytes <= 0 || d.Bytes > 256 || d.Dropped != 3 || d.UnknownCluster != 1 {
		t.Fatalf("%+v", d)
	}
	release()
	if !errors.Is(e.Close(), os.ErrPermission) {
		t.Fatal("потеря ошибки записи")
	}
	if d := e.diagnostics(); d.Pending != 0 || d.Bytes != 0 || d.WriteErrors != 1 || d.Dropped != 4 || d.State != "closed" || s.calls != 2 {
		t.Fatalf("%+v", d)
	}
}

func TestMetricDiskFailures(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	path := filepath.Join(c.dir, "metrics.db")
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := openBoltMetrics(c); err == nil {
		t.Fatal("открыт каталог вместо файла")
	}
	c.dir = t.TempDir()
	db, err := bolt.Open(filepath.Join(c.dir, "metrics.db"), 0600, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = db.Update(func(tx *bolt.Tx) error { _, err := tx.CreateBucket([]byte("odyssey.metrics.v2")); return err }); err != nil {
		t.Fatal(err)
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := openBoltMetrics(c); !errors.Is(err, errMetricsSchema) {
		t.Fatal(err)
	}
	c.dir = t.TempDir()
	c.diskLimit = 1
	e := newMetricEngine(c, testMetricStore(t, c), func(string) string { return "c" })
	e.submit("x:1", "lag", "g", time.Now(), 0)
	if !errors.Is(e.Close(), errMetricsSize) || e.diagnostics().Dropped != 1 {
		t.Fatal("порог диска")
	}
}

func TestMetricEngineConfiguration(t *testing.T) {
	startMetricEngine := func(cluster func(string) string) (*metricEngine, error) {
		s, err := loadStorageControl(cluster)
		if err != nil {
			return nil, err
		}
		return s.engine, nil
	}
	t.Setenv("ODYSSEY_METRICS_ENABLED", "false")
	if e, err := startMetricEngine(nil); e != nil || err != nil {
		t.Fatal("неожиданное открытие базы")
	}
	t.Setenv("ODYSSEY_METRICS_ENABLED", "true")
	t.Setenv("ODYSSEY_METRICS_DIR", t.TempDir())
	t.Setenv("ODYSSEY_METRICS_BATCH_SIZE", "0")
	if _, err := startMetricEngine(nil); err == nil {
		t.Fatal("нулевой пакет")
	}
	t.Setenv("ODYSSEY_METRICS_BATCH_SIZE", "2")
	t.Setenv("ODYSSEY_METRICS_FLUSH", "40ms")
	e, err := startMetricEngine(func(key string) string { return "c" })
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	if e.cfg.batchSize != 2 || e.cfg.flush != 40*time.Millisecond {
		t.Fatal("конфигурация")
	}
}

func TestMetricEventsAndIdentity(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	const key = "x:1"
	m := newFranzClientManager(nil, func(string) (kafkaAuthConfig, uint64) { return kafkaAuthConfig{}, 1 })
	entry := &franzEntry{revision: 1}
	m.entries[key] = entry
	f := &FranzProvider{clients: m}
	e := newMetricEngine(c, testMetricStore(t, c), f.confirmedCluster)
	defer e.Close()
	at := time.Now().UTC().Truncate(time.Millisecond)
	if e.submit(key, "ssh", "1", at, 0) {
		t.Fatal("не подтверждён кластер")
	}
	if err := m.confirm(key, entry, "cluster"); err != nil {
		t.Fatal(err)
	}
	a := DashboardEvent{Timestamp: at.UnixMilli(), MessageKey: "configChanged", Message: "private-value", MessageArgs: []any{"private-value"}}
	e.event(key, a)
	e.event(key, a)
	e.event(key, DashboardEvent{Timestamp: a.Timestamp, MessageKey: "lagCleared"})
	if !errors.Is(m.confirm(key, entry, "other"), errFranzCluster) || e.submit(key, "ssh", "1", at, 0) {
		t.Fatal("подмена кластера")
	}
	if err := e.Close(); err != nil {
		t.Fatal(err)
	}
	s := testMetricStore(t, c)
	rows, err := s.read(t.Context(), metricSeries{"x", "cluster", 1, "events", "cluster"}, historyWindow{at, at}, 10)
	if err != nil || len(rows) != 2 || bytes.Contains(bytes.Join(rows, nil), []byte("private-value")) {
		t.Fatalf("события: %d %v", len(rows), err)
	}
}

func TestMetricCloseDuringIngestion(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	e := newMetricEngine(c, testMetricStore(t, c), func(string) string { return "c" })
	var wg sync.WaitGroup
	for i := range 6 {
		wg.Go(func() {
			for n := range 80 {
				e.submit("a:1", "lag", "g", time.Unix(100, int64(100*i+n)), n)
			}
		})
	}
	for range 2 {
		wg.Go(func() {
			if err := e.Close(); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if d := e.diagnostics(); d.Pending != 0 || d.State != "closed" {
		t.Fatalf("%+v", d)
	}
}
