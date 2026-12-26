package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestHistoryRangeRejected(t *testing.T) {
	for _, q := range []string{"from=bad", "to=bad", "range=absolute", "range=72h&range=1h", "range=oops", "from=x&to=y", "from=2025-01-02T00:00:00Z&to=2025-01-01T00:00:00Z", "from=2025-01-01T00:00:00Z&to=2025-01-01T00:00:00Z", "from=2025-01-01T00:00:00Z&to=2999-01-01T00:00:00Z", "from=x&from=x&to=y", "foo=" + strings.Repeat("x", 2048)} {
		r := httptest.NewRequest("GET", "/?"+q, nil)
		r = r.WithContext(context.WithValue(r.Context(), selectedKafkaProfile{}, "x:1"))
		for _, h := range []http.HandlerFunc{getDashboardThroughputHandler, GetTopicsPanelHandler, GetConsumerLagHandler, getDashboardEventsHandler} {
			w := httptest.NewRecorder()
			h(w, r)
			if w.Code != 400 {
				t.Fatalf("%d: %s", w.Code, q)
			}
		}
	}
}
func TestBoundsPerFamily(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	db := testMetricStore(t, c)
	now := time.Now().Truncate(time.Millisecond)
	q := metricSeries{"a", "c", 1, "lag", "g"}
	var rows []metricRecord
	for _, h := range []int{-80, -10, -1, 1} {
		rows = append(rows, sampleRow(t, q, now.Add(time.Duration(h)*time.Hour), "0"))
	}
	for _, s := range []metricSeries{{"x", "c", 1, "lag", "g"}, {"a", "other", 1, "lag", "g"}, {"a", "c", 2, "lag", "g"}, {"a", "c", 1, "ssh", "1"}} {
		rows = append(rows, sampleRow(t, s, now.Add(-15*time.Hour), "1"))
	}
	if err := db.writeBatch(rows); err != nil {
		t.Fatal(err)
	}
	window := historyWindow{now.Add(-72 * time.Hour), now}
	b, err := db.diskBounds(context.Background(), q, window)
	if err != nil || len(b) != 2 || b["lag"].First != now.Add(-10*time.Hour).UnixMilli() || b["lag"].Last != now.Add(-time.Hour).UnixMilli() || b["ssh"].First != now.Add(-15*time.Hour).UnixMilli() {
		t.Fatal(b, err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = db.diskBounds(ctx, q, window); err == nil {
		t.Fatal("нет отмены")
	}
	m := &monitorService{profiles: map[string]map[int32]*monitorSeries{"a:1": {1: {}}}}
	m.profiles["a:1"][1].Add(monitorPoint{At: now})
	m.jmx.history = []jmxRecord{{"a:1", jmxSample{At: now.Add(-time.Minute)}}, {"a:2", jmxSample{At: now.Add(-time.Hour)}}}
	ram, partial := m.ramBounds(context.Background(), "a:1", window)
	if partial || len(ram) != 2 || ram["jmx"].First != now.Add(-time.Minute).UnixMilli() || ram["ssh"].First != now.UnixMilli() {
		t.Fatal(ram)
	}
	r := httptest.NewRequest("GET", "/api/overview/history-bounds", nil)
	r = r.WithContext(context.WithValue(r.Context(), selectedKafkaProfile{}, "a:1"))
	for _, rev := range []string{"2", "1"} {
		r.Header.Set("X-Kafka-Profile-Revision", rev)
		w := httptest.NewRecorder()
		m.historyBounds(w, r)
		if rev == "2" && w.Code != 409 || rev == "1" && (w.Code != 200 || !json.Valid(w.Body.Bytes())) {
			t.Fatal(w.Code)
		}
	}
}
func TestLegacyGuard(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODYSSEY_METRICS_DIR", dir)
	t.Setenv("ODYSSEY_METRICS_CONFIRM_72H", "")
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"enabled":true,"retentionDays":30,"diskBytes":2147483648}`), 0600); err != nil {
		t.Fatal(err)
	}
	c := defaultMetricsConfig()
	c.dir = dir
	db := testMetricStore(t, c)
	q := metricSeries{"x", "c", 1, "ssh", "1"}
	if err := db.writeBatch([]metricRecord{sampleRow(t, q, time.Now().Add(-80*time.Hour), "0")}); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if s, err := loadStorageControl(nil); err == nil || s != nil {
		t.Fatal("открыта старая база")
	}
	db = testMetricStore(t, c)
	if rows, err := db.read(context.Background(), q, historyWindow{time.Now().Add(-81 * time.Hour), time.Now()}, 2); err != nil || len(rows) != 1 {
		t.Fatal(err)
	}
	db.Close()
	t.Setenv("ODYSSEY_METRICS_CONFIRM_72H", "true")
	s, err := loadStorageControl(func(string) string { return "c" })
	if err != nil || s.active.Hours != 72 {
		t.Fatal(err)
	}
	if err = s.engine.Close(); err != nil {
		t.Fatal(err)
	}
}
