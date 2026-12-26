package main

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	bolt "go.etcd.io/bbolt"
)

func sampleRow(t *testing.T, q metricSeries, at time.Time, value string) metricRecord {
	t.Helper()
	prefix, err := q.prefix()
	if err != nil {
		t.Fatal(err)
	}
	return metricRecord{binary.BigEndian.AppendUint64(prefix, uint64(at.UnixNano())), []byte(value)}
}
func awaitMetric(t *testing.T, e *metricEngine, ok func(metricStats) bool) {
	t.Helper()
	timeout := time.Now().Add(5 * time.Second)
	for !ok(e.diagnostics()) {
		if time.Now().After(timeout) {
			t.Fatalf("таймаут %+v", e.diagnostics())
		}
		time.Sleep(time.Millisecond)
	}
}

func TestMetricRetention(t *testing.T) {
	for _, hours := range []int{1, 6, 24, 72} {
		t.Run(fmt.Sprint(hours), func(t *testing.T) {
			c := defaultMetricsConfig()
			c.dir = t.TempDir()
			c.hours = hours
			c.batchSize = 2
			db := testMetricStore(t, c)
			q := metricSeries{"a", "c", 1, "lag", "g"}
			now := time.Now().UTC()
			var batch []metricRecord
			for i := -6; i <= 1; i++ {
				batch = append(batch, sampleRow(t, q, now.Add(-time.Duration(hours)*time.Hour).Add(time.Duration(i)*time.Minute), "1"))
			}
			if err := db.writeBatch(batch); err != nil {
				t.Fatal(err)
			}
			e := newMetricEngine(c, db, func(string) string { return "" })
			defer e.Close()
			awaitMetric(t, e, func(s metricStats) bool { return s.Deleted == 7 })
			rows, err := db.read(t.Context(), q, historyWindow{now.AddDate(0, 0, -31), now}, 10)
			if err != nil || len(rows) != 1 {
				t.Fatal(err, len(rows))
			}
		})
	}
	c := defaultMetricsConfig()
	if c.hours != 72 {
		t.Fatal(c.hours)
	}
	c.hours = 73
	if c.validate() == nil {
		t.Fatal("неверный срок")
	}
}

func TestMetricRecoveryAndQuery(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	c.flush = time.Minute
	q := metricSeries{"a", "c", 1, "lag", "g"}
	now := time.Now().UTC().Truncate(time.Millisecond)
	s := testMetricStore(t, c)
	rows := []metricRecord{sampleRow(t, q, now.Add(-2*time.Hour), "1"), sampleRow(t, q, now.Add(-time.Minute), "2")}
	for _, other := range []metricSeries{{"a", "b", 1, "lag", "g"}, {"a", "c", 2, "lag", "g"}, {"b", "c", 1, "lag", "g"}} {
		rows = append(rows, sampleRow(t, other, now, "99"))
	}
	if err := s.writeBatch(rows); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	var confirmed atomic.Bool
	e := newMetricEngine(c, testMetricStore(t, c), func(key string) string {
		if confirmed.Load() && key == "a:1" {
			return "c"
		}
		return ""
	})
	defer e.Close()
	w := historyWindow{now.Add(-3 * time.Hour), now}
	if _, err := e.query(t.Context(), q, w, 10); !errors.Is(err, errMetricIdentity) {
		t.Fatal(err)
	}
	confirmed.Store(true)
	e.requestRecovery()
	awaitMetric(t, e, func(s metricStats) bool { return s.Recovered == 1 })
	if !e.submit("a:1", "lag", "g", now, 3) {
		t.Fatal("очередь")
	}
	awaitMetric(t, e, func(s metricStats) bool { e.hot.mu.RLock(); defer e.hot.mu.RUnlock(); return len(e.hot.values) == 2 })
	for _, limit := range []int{1, 2, 3} {
		got, err := e.query(t.Context(), q, w, limit)
		if err != nil || len(got) != limit {
			t.Fatalf("%q %v", got, err)
		}
		for i, v := range got {
			if string(v) != fmt.Sprint(4-limit+i) {
				t.Fatalf("%q", got)
			}
		}
	}
	if err := e.Close(); err != nil {
		t.Fatal(err)
	}
	got, err := e.query(t.Context(), q, w, 10)
	if err == nil || len(got) != 2 {
		t.Fatalf("RAM %q %v", got, err)
	}
	s = testMetricStore(t, c)
	got, err = s.read(t.Context(), q, w, 10)
	if err != nil || len(got) != 3 {
		t.Fatal(err, len(got))
	}
}

func TestMetricSpaceAndUnavailable(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	c.reserve = ^uint64(0)
	c.batchSize = 1
	e := newMetricEngine(c, testMetricStore(t, c), func(string) string { return "c" })
	if !e.submit("a:1", "lag", "g", time.Now(), 1) {
		t.Fatal("очередь")
	}
	awaitMetric(t, e, func(s metricStats) bool { return s.DiskStops == 1 && s.CleanupErrors == 1 && s.State == "degraded" })
	if !errors.Is(e.Close(), errMetricSpace) {
		t.Fatal("резерв")
	}
	c.dir = t.TempDir()
	if err := os.WriteFile(filepath.Join(c.dir, "metrics.db"), []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	e = newMetricEngine(c, nil, func(string) string { return "c" })
	awaitMetric(t, e, func(s metricStats) bool { return s.State == "unavailable" })
	if e.Close() == nil {
		t.Fatal("повреждённая база")
	}
}

func TestMetricConcurrentCleanup(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	c.batchSize = 5
	c.flush = 10 * time.Millisecond
	s := testMetricStore(t, c)
	now := time.Now().UTC()
	q := metricSeries{"a", "c", 1, "lag", "g"}
	var rows []metricRecord
	for i := range 20 {
		rows = append(rows, sampleRow(t, q, now.Add(-8*24*time.Hour+time.Duration(i)), "0"))
	}
	if err := s.writeBatch(rows); err != nil {
		t.Fatal(err)
	}
	e := newMetricEngine(c, s, func(string) string { return "c" })
	defer e.Close()
	var wg sync.WaitGroup
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for range 3 {
		wg.Go(func() {
			for i := range 40 {
				if !e.submit("a:1", "lag", "g", now.Add(-time.Duration(i)), i) {
					t.Error("очередь")
				}
				if _, err := e.recent(ctx, q, now, 100); err != nil {
					t.Error(err)
				}
				time.Sleep(5 * time.Millisecond)
			}
		})
	}
	wg.Wait()
	awaitMetric(t, e, func(s metricStats) bool { return s.Deleted == 20 && s.Pending == 0 })
	got, err := e.recent(ctx, q, now, 100)
	if err != nil || len(got) != 40 {
		t.Fatal(err, len(got))
	}
}

func TestMetricCorruptValue(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	s := testMetricStore(t, c)
	now := time.Now()
	q := metricSeries{"a", "c", 1, "lag", "g"}
	r := sampleRow(t, q, now, "{")
	if err := s.db.Update(func(tx *bolt.Tx) error { return tx.Bucket([]byte(metricSchema)).Put(r.key, r.value) }); err != nil {
		t.Fatal(err)
	}
	e := newMetricEngine(c, s, func(string) string { return "c" })
	defer e.Close()
	got, err := e.recent(t.Context(), q, now, 10)
	if !errors.Is(err, errMetricIdentity) || len(got) != 0 {
		t.Fatal(err)
	}
}
