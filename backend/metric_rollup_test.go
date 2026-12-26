package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

func rollRow(t *testing.T, q metricSeries, at time.Time, p any) metricRecord {
	t.Helper()
	v, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	return sampleRow(t, q, at, string(v))
}
func TestMetricRollupFamilies(t *testing.T) {
	base := time.Now().UTC().Truncate(15 * time.Minute).Add(-2 * time.Hour)
	peak, zero := 99.0, 0.0
	n := uint64(100)
	tests := []struct {
		family, field string
		points        []any
		avg           float64
		count         uint64
	}{
		{"throughput", "incoming", []any{timedMetric(DashboardThroughputPoint{Incoming: 99}, 1, nil), timedMetric(DashboardThroughputPoint{}, 2, nil)}, 33, 2},
		{"topic", "value", []any{timedMetric(TopicsPanelPoint{Value: 99}, 1, nil), timedMetric(TopicsPanelPoint{}, 2, nil)}, 33, 2},
		{"lag", "value", []any{LagPoint{Value: 99, Topics: map[string]int64{"a": 99}}, LagPoint{}}, 49.5, 2},
		{"ssh", "cpu", []any{monitorPoint{Status: "connected", CPU: &peak, RAMUsed: &n, Filesystems: map[string]monitorFilesystem{"/": {Used: 99}}}, monitorPoint{Status: "offline"}, monitorPoint{Status: "connected", CPU: &zero}}, 49.5, 2},
		{"ssh", "rx", []any{timedMetric(monitorPoint{Status: "connected", RX: &peak}, 1, nil), timedMetric(monitorPoint{Status: "connected", RX: &zero}, 2, nil)}, 33, 2},
		{"jmx", "heap", []any{jmxSample{Status: "connected", Values: map[string]float64{"heap": 99}}, jmxSample{Status: "connected", Values: map[string]float64{"heap": 0}}}, 49.5, 2},
		{"jmx", "rate", []any{timedMetric(jmxSample{Status: "connected", Values: map[string]float64{"rate": 99}}, 1, []string{"rate"}), timedMetric(jmxSample{Status: "connected", Values: map[string]float64{"rate": 0}}, 2, []string{"rate"})}, 33, 2},
	}
	for _, tc := range tests {
		t.Run(tc.family+tc.field, func(t *testing.T) {
			q := metricSeries{"a", "c", 1, tc.family, "1"}
			var rows []metricRecord
			for i, p := range tc.points {
				rows = append(rows, rollRow(t, q, base.Add(time.Duration(i)*time.Second), p))
			}
			changes := rollMetrics(rows, time.Now())
			if len(changes) != 1 {
				t.Fatal(len(changes))
			}
			f := decodeFrame(changes[0].value)
			stat := f.Stats[tc.field]
			if stat.Count != tc.count || stat.Max != 99 || stat.Min != 0 || stat.Last != 0 || stat.average() != tc.avg {
				t.Fatalf("%+v", stat)
			}
			if tc.field == "cpu" && (len(f.Changes) != 3 || f.Stats["used:/"].Count != 1 || f.Stats["ramUsed"].Min != 100) {
				t.Fatal(f)
			}
			if tc.family == "lag" && f.Stats["topic:a"].Count != 1 {
				t.Fatal("отсутствие топика нельзя считать нулём")
			}
			if tc.family == "throughput" {
				var p DashboardThroughputPoint
				if json.Unmarshal(f.Sample, &p) != nil || p.Incoming != 33 {
					t.Fatal(string(f.Sample))
				}
			}
			if len(rollMetrics([]metricRecord{{rows[len(rows)-1].key, changes[0].value}}, time.Now())) != 0 {
				t.Fatal("повторная агрегация")
			}
		})
	}
	for _, family := range []string{"events", "lag", "throughput"} {
		q := metricSeries{"a", "c", 1, family, "x"}
		if len(rollMetrics([]metricRecord{sampleRow(t, q, base, "{}")}, time.Now())) != 0 {
			t.Fatal(family)
		}
	}
}

func runMetricSweep(t *testing.T, e *metricEngine, s *boltMetrics, now time.Time) {
	t.Helper()
	p := metricSweep{now: now}
	for range 100 {
		done, err := e.step(s, &p)
		if err != nil {
			t.Fatal(err)
		}
		if done {
			return
		}
	}
	t.Fatal("курсор не продвигается")
}
func TestMetricTierPromotion(t *testing.T) {
	c := defaultMetricsConfig()
	c.hours = 72
	c.dir = t.TempDir()
	c.batchSize = 2
	db := testMetricStore(t, c)
	e := &metricEngine{cfg: c, store: db, cluster: func(string) string { return "c" }}
	q := metricSeries{"x", "c", 1, "lag", "g"}
	start := time.Now().UTC().Truncate(15 * time.Minute).Add(-48 * time.Hour)
	var input []metricRecord
	for i, sec := range []int{1, 2, 3, 4, 61, 301} {
		at := start.Add(time.Duration(sec) * time.Second)
		input = append(input, rollRow(t, q, at, LagPoint{Group: "g", Timestamp: at.UnixMilli(), Value: int64(i)}))
	}
	if err := db.writeBatch(input); err != nil {
		t.Fatal(err)
	}
	for i, d := range []time.Duration{time.Minute * 30, time.Hour * 2, time.Hour * 25} {
		now := start.Add(d)
		runMetricSweep(t, e, db, now)
		window := historyWindow{start, now}
		rows, err := db.read(t.Context(), q, window, 100)
		if err != nil || len(rows) != []int{6, 3, 2}[i] {
			t.Fatalf("%d: %q %v", i, rows, err)
		}
		if err := db.writeBatch(input); err != nil {
			t.Fatal(err)
		}
		runMetricSweep(t, e, db, now)
		again, err := db.read(t.Context(), q, window, 100)
		if err != nil || !bytes.Equal(bytes.Join(rows, nil), bytes.Join(again, nil)) {
			t.Fatalf("повтор %d %q %q", i, rows, again)
		}
		if i == 2 {
			f := decodeFrame(rows[0])
			v := f.Stats["value"]
			if v.Count != 5 || v.Max != 4 || v.average() != 2 || f.Width != int64(5*time.Minute) {
				t.Fatalf("%+v", f)
			}
		}
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	e = newMetricEngine(c, testMetricStore(t, c), func(string) string { return "c" })
	defer e.Close()
	for _, hours := range []int{1, 6, 24, 72} {
		now := time.Now()
		w := historyWindow{now.Add(-time.Duration(hours) * time.Hour), now}
		got := mergedHistory[LagPoint](t.Context(), e, "x:1", "lag", "", w, nil)
		if hours == 72 {
			if len(got) != 2 || got[0].Value != 4 || got[1].Value != 5 {
				t.Fatal(got)
			}
		} else if len(got) != 0 {
			t.Fatal(got)
		}
		if len(mergedHistory[LagPoint](t.Context(), e, "x:2", "lag", "", w, nil)) != 0 || len(mergedHistory[LagPoint](t.Context(), e, "y:1", "lag", "", w, nil)) != 0 {
			t.Fatal("изоляция")
		}
	}
}

func TestMetricHistoricalREST(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	c.flush = 10 * time.Millisecond
	auth := testOwnerAuth(t, false)
	profile, err := auth.store.putProfile(storedKafkaProfile{Name: "history", Monitor: &monitorSettings{Targets: []monitorTarget{{BrokerID: 7}}}}, true)
	if err != nil {
		t.Fatal(err)
	}
	key := profileKey(profile)
	oldEngine, oldStore, oldRegistry := persistentMetrics, activeProfileStore, kafkaProviders
	oldTh, oldTopics, oldLag, oldEvents := collectorByBootstrap, topicsCollectorByBootstrap, lagCollectorByBootstrap, eventCollectorByBootstrap
	oldState := consumerLagState
	t.Cleanup(func() {
		persistentMetrics, activeProfileStore, kafkaProviders = oldEngine, oldStore, oldRegistry
		collectorByBootstrap, topicsCollectorByBootstrap, lagCollectorByBootstrap, eventCollectorByBootstrap = oldTh, oldTopics, oldLag, oldEvents
		consumerLagState = oldState
	})
	activeProfileStore = auth.store
	stub := historyKafkaStub{t}
	kafkaProviders.groupMetricsProvider = stub
	kafkaProviders.topicReaders = stub
	consumerLagState = make(map[string]map[string]consumerLagSnapshot)
	collectorByBootstrap = map[string]*ThroughputCollector{key: NewThroughputCollector(key, 5)}
	topicsCollectorByBootstrap = map[string]*TopicsPanelCollector{key: NewTopicsPanelCollector(key, 5, time.Second)}
	lagCollectorByBootstrap = map[string]*LagCollector{key: NewLagCollector(key, 5, time.Second)}
	eventCollectorByBootstrap = map[string]*EventCollector{key: NewEventCollector(key, 5, time.Second)}
	m := &monitorService{store: auth.store, auth: auth, profiles: map[string]map[int32]*monitorSeries{}}
	cookie, _ := testOwnerLogin(t, auth)
	at := time.Now().UTC().Truncate(time.Minute).Add(-2 * time.Hour)
	db := testMetricStore(t, c)
	e := &metricEngine{cfg: c, store: db, cluster: func(string) string { return "c" }}
	for i := range 2 {
		ts := at.Add(time.Duration(i) * time.Second)
		value := float64(10 * i)
		for _, x := range []struct {
			family, series string
			p              any
		}{
			{"throughput", "cluster", timedMetric(DashboardThroughputPoint{Time: "test", Timestamp: ts.UnixMilli(), Incoming: value}, 1, nil)},
			{"topic", "t", timedMetric(TopicsPanelPoint{Timestamp: ts.UnixMilli(), Topic: "t", Value: value}, 1, nil)},
			{"lag", "g", LagPoint{Group: "g", Timestamp: ts.UnixMilli(), Value: int64(value)}},
			{"ssh", "7", monitorPoint{At: ts, Status: "connected", CPU: &value}},
			{"jmx", "7", jmxSample{At: ts, BrokerID: 7, Status: "connected", Values: map[string]float64{"heap": value}}},
		} {
			q := metricSeries{profile.ID, "c", 1, x.family, x.series}
			if err := db.writeBatch([]metricRecord{rollRow(t, q, ts, x.p)}); err != nil {
				t.Fatal(err)
			}
		}
		collectorByBootstrap[key].buffer.Add(DashboardThroughputPoint{Time: "test", Timestamp: ts.UnixMilli(), Incoming: value})
	}
	runMetricSweep(t, e, db, time.Now())
	persistentMetrics = newMetricEngine(c, db, e.cluster)
	defer persistentMetrics.Close()
	for _, msg := range []string{"first", "second"} {
		persistentMetrics.event(key, DashboardEvent{Timestamp: at.UnixMilli(), Message: msg})
	}
	awaitMetric(t, persistentMetrics, func(d metricStats) bool { return d.Pending == 0 })
	for _, tc := range []struct {
		path     string
		handler  http.HandlerFunc
		expected string
	}{
		{"/api/overview/throughput", getDashboardThroughputHandler, `"incoming":5`},
		{"/api/overview/topics-throughput", GetTopicsPanelHandler, `"value":5`},
		{"/api/overview/consumer-lag", GetConsumerLagHandler, `"value":10`},
		{"/api/overview/events", getDashboardEventsHandler, `"events":[`},
		{"/api/monitoring/ssh", m.ServeHTTP, `"cpu":10`},
		{"/api/monitoring/jmx/history", m.serveJMX, `"heap":10`},
	} {
		r := ownerRequest(auth, http.MethodGet, tc.path+"?range=7d", "")
		r.AddCookie(cookie)
		r.Header.Set("X-Kafka-Profile-ID", profile.ID)
		r.Header.Set("X-Kafka-Profile-Revision", "1")
		r = r.WithContext(context.WithValue(r.Context(), selectedKafkaProfile{}, key))
		w := httptest.NewRecorder()
		tc.handler(w, r)
		raw := w.Body.Bytes()
		if w.Code != 200 || !json.Valid(raw) || bytes.Contains(raw, []byte(`"sample":`)) || !bytes.Contains(raw, []byte(tc.expected)) {
			t.Fatalf("%s %s", tc.path, raw)
		}
		if tc.path == "/api/overview/events" && bytes.Count(raw, []byte(`"message":`)) != 2 {
			t.Fatal("события")
		}
		if tc.path == "/api/overview/throughput" {
			var res DashboardThroughputResponse
			if json.Unmarshal(raw, &res) != nil || len(res.Points) != 1 {
				t.Fatal("дубликат RAM")
			}
			p := res.Points[0]
			stat := p.Statistics["incoming"]
			if p.Incoming != 5 || p.Resolution != 60 || stat.Count != 2 || stat.Min != 0 || stat.Max != 10 || stat.Avg != 5 || stat.Last != 10 {
				t.Fatal("искажение агрегата")
			}
		}
	}
}

type rollLagReader struct {
	TopicReader
	fail bool
}

func (r rollLagReader) EndOffset(string, int32) (int64, error) {
	if r.fail {
		return 0, context.DeadlineExceeded
	}
	return 4, nil
}
func TestMetricLagMissing(t *testing.T) {
	for _, offsets := range []map[int32]int64{nil, {0: -1}, {0: 4, 1: -1}} {
		if _, ok := measuredTopicLag(rollLagReader{}, "t", offsets); ok {
			t.Fatal("неполное измерение")
		}
	}
	if _, ok := measuredTopicLag(rollLagReader{fail: true}, "t", map[int32]int64{0: 4}); ok {
		t.Fatal("таймаут принят за ноль")
	}
	if v, ok := measuredTopicLag(rollLagReader{}, "t", map[int32]int64{0: 4}); !ok || v != 0 {
		t.Fatal("настоящий ноль потерян")
	}
}

func TestMetricRollupConcurrentREST(t *testing.T) {
	c := defaultMetricsConfig()
	c.dir = t.TempDir()
	c.flush = 10 * time.Millisecond
	c.batchSize = 3
	db := testMetricStore(t, c)
	now := time.Now().UTC().Truncate(time.Millisecond)
	old := now.Truncate(time.Minute).Add(-2 * time.Hour)
	q := metricSeries{"a", "c", 1, "lag", "g"}
	var rows []metricRecord
	for i := range 15 {
		at := old.Add(time.Duration(i) * time.Second)
		rows = append(rows, rollRow(t, q, at, LagPoint{Group: "g", Timestamp: at.UnixMilli(), Value: int64(i)}))
	}
	rows = append(rows, rollRow(t, q, now.Add(-9*24*time.Hour), LagPoint{Group: "g", Timestamp: now.Add(-9 * 24 * time.Hour).UnixMilli()}))
	if err := db.writeBatch(rows); err != nil {
		t.Fatal(err)
	}
	e := newMetricEngine(c, db, func(string) string { return "c" })
	defer e.Close()
	window := historyWindow{now.Add(-24 * time.Hour), now}
	var wg sync.WaitGroup
	for range 2 {
		wg.Go(func() {
			for i := range 40 {
				at := now.Add(-time.Duration(i) * time.Second)
				if !e.submit("a:1", "lag", "g", at, LagPoint{Group: "g", Timestamp: at.UnixMilli(), Value: int64(i)}) {
					t.Error("отказ очереди")
				}
				points := mergedHistory[LagPoint](t.Context(), e, "a:1", "lag", "", window, nil)
				for j := 1; j < len(points); j++ {
					if points[j].Timestamp <= points[j-1].Timestamp {
						t.Error("порядок")
					}
				}
				time.Sleep(8 * time.Millisecond)
			}
		})
	}
	wg.Wait()
	awaitMetric(t, e, func(s metricStats) bool {
		return s.Pending == 0 && s.Deleted == 1 && s.Rollups > 0 && s.RollupPasses > 0
	})
	points := mergedHistory[LagPoint](t.Context(), e, "a:1", "lag", "", window, nil)
	if len(points) != 41 || points[0].Value != 14 {
		t.Fatalf("точек %d", len(points))
	}
	ctx, stop := context.WithCancel(t.Context())
	stop()
	if got := mergedHistory[LagPoint](ctx, e, "a:1", "lag", "", window, nil); len(got) != 0 {
		t.Fatal("отмена")
	}
	if err := e.Close(); err != nil {
		t.Fatal(err)
	}
	e2 := newMetricEngine(c, testMetricStore(t, c), func(string) string { return "c" })
	defer e2.Close()
	awaitMetric(t, e2, func(s metricStats) bool { return s.Recovered == 40 })
	short := historyWindow{now.Add(-time.Minute), time.Now()}
	if got := mergedHistory[LagPoint](t.Context(), e2, "a:1", "lag", "", short, nil); len(got) != 40 {
		t.Fatal(len(got))
	}
}
