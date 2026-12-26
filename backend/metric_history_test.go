package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

func TestHistoryBoundsAndOrder(t *testing.T) {
	cluster := NewThroughputCollector("one:1", 2)
	topics := NewTopicsPanelCollector("one:1", 2, time.Second)
	lag := NewLagCollector("one:1", 2, time.Second)
	events := NewEventCollector("one:1", 2, time.Second)
	var ssh hotHistory[monitorPoint] = &monitorSeries{}
	for i := int64(1); i <= 121; i++ {
		cluster.buffer.Add(DashboardThroughputPoint{Timestamp: i})
		topics.storage.Add(TopicsPanelPoint{Topic: "topic", Timestamp: i, Time: "00:00:00"})
		lag.storage.Add(LagPoint{Group: "g", Timestamp: i, Time: "00:00:00"})
		events.buffer.Add(DashboardEvent{Timestamp: i, Time: "00:00:00"})
		ssh.Add(monitorPoint{At: time.UnixMilli(i)})
	}
	a, b, c, d, e := cluster.GetPoints(), topics.GetPoints(), lag.storage.GetAll(), events.GetEvents(), ssh.GetAll()
	if len(a) != 2 || len(b) != 2 || len(c) != 2 || len(d) != 2 || len(e) != 120 {
		t.Fatal("не соблюдены границы истории")
	}
	for i := range a {
		want := int64(120 + i)
		if a[i].Timestamp != want || b[i].Timestamp != want || c[i].Timestamp != want || d[1-i].Timestamp != want {
			t.Fatal("порядок после оборота кольца")
		}
	}
	if e[0].At.UnixMilli() != 2 || e[119].At.UnixMilli() != 121 {
		t.Fatal("порядок SSH")
	}
}

func TestHistoryJMXProfileAndBudget(t *testing.T) {
	var runtime jmxRuntime
	now := time.UnixMilli(500)
	w := historyWindow{now, now}
	for _, key := range []string{"a:1", "a:2", "b:1"} {
		h := jmxRAM{&runtime, key}
		h.Add(jmxSample{At: now, BrokerID: 7, Status: key})
	}
	h := jmxRAM{&runtime, "a:2"}
	got := h.read(w)
	if len(got) != 1 || got[0].Status != "a:2" {
		t.Fatal("смешаны профили или ревизии JMX")
	}
	for i := 0; i < 2401; i++ {
		h.Add(jmxSample{At: now.Add(time.Second)})
	}
	if len(runtime.history) != 2400 || len(h.read(w)) != 0 {
		t.Fatal("лимит снимков JMX")
	}
	values := map[string]float64{}
	for i := 0; i < 32; i++ {
		values[string(rune('A'+i))] = 0
	}
	for i := 0; i < 2001; i++ {
		h.Add(jmxSample{At: now, Values: values})
	}
	if runtime.size != 64000 || len(runtime.history) != 2000 {
		t.Fatal("лимит показателей JMX")
	}
}

func TestHistoryConcurrentLag(t *testing.T) {
	s := newLagMetricsStorage(16)
	var wg sync.WaitGroup
	for _, group := range []string{"a", "b", "c", "d"} {
		wg.Go(func() {
			for n := int64(1); n <= 128; n++ {
				s.Add(LagPoint{Group: group, Time: "12:00:00", Timestamp: n, Topics: map[string]int64{"foo": n}})
				last := map[string]int64{}
				for _, p := range s.GetAll() {
					if last[p.Group] >= p.Timestamp || p.Topics["foo"] != p.Timestamp {
						t.Error("неконсистентный снимок")
						return
					}
					last[p.Group] = p.Timestamp
				}
			}
		})
	}
	wg.Wait()
	if len(s.GetAll()) != 64 {
		t.Fatal("ограничение должно действовать на каждую группу")
	}
}

type historyKafkaStub struct {
	t *testing.T
}

func (s historyKafkaStub) check() {
	s.t.Helper()
	if !consumerLagStateMu.TryLock() {
		s.t.Fatal("Kafka вызвана под общей блокировкой lag")
	}
	consumerLagStateMu.Unlock()
}
func (s historyKafkaStub) OpenGroupMetrics(context.Context, string) (GroupMetrics, error) {
	s.check()
	return s, nil
}
func (s historyKafkaStub) OpenTopics(context.Context, string) (TopicReader, error) {
	s.check()
	return s, nil
}
func (s historyKafkaStub) Close() error { s.check(); return nil }
func (s historyKafkaStub) ListConsumerGroups() (map[string]string, error) {
	s.check()
	return map[string]string{"g": "consumer"}, nil
}
func (s historyKafkaStub) Measurement(string) (*groupMeasurement, error) {
	s.check()
	return &groupMeasurement{State: "Stable", Members: 1}, nil
}
func (s historyKafkaStub) Offsets(string) (map[string]map[int32]int64, error) {
	s.check()
	return map[string]map[int32]int64{"t": {0: 4}}, nil
}
func (s historyKafkaStub) EndOffset(string, int32) (int64, error) { s.check(); return 10, nil }
func (historyKafkaStub) RefreshMetadata(...string) error          { panic("лишний вызов") }
func (historyKafkaStub) Topics() ([]string, error)                { panic("лишний вызов") }
func (historyKafkaStub) Partitions(string) ([]int32, error)       { panic("лишний вызов") }

func recentHistoryRange() (int64, string) {
	base := time.Now().UTC().Truncate(time.Second).Add(-time.Minute)
	return base.UnixMilli(), "?from="+base.Add(time.Second).Format(time.RFC3339)+"&to="+base.Add(2*time.Second).Format(time.RFC3339)
}

func TestHistoryLagREST(t *testing.T) {
	oldStore, oldRegistry, oldState := activeProfileStore, kafkaProviders, consumerLagState
	oldCollectors := lagCollectorByBootstrap
	t.Cleanup(func() {
		activeProfileStore, kafkaProviders, consumerLagState = oldStore, oldRegistry, oldState
		lagCollectorByBootstrap = oldCollectors
	})
	consumerLagState = make(map[string]map[string]consumerLagSnapshot)
	activeProfileStore = &ownerStore{data: ownerData{Profiles: map[string]storedKafkaProfile{"a": {ID: "a", Revision: 2}, "b": {ID: "b", Revision: 2}}}}
	stub := historyKafkaStub{t}
	kafkaProviders.groupMetricsProvider = stub
	kafkaProviders.topicReaders = stub
	c := NewLagCollector("a:2", 4, time.Second)
	lagCollectorByBootstrap = map[string]*LagCollector{"a:2": c}
	base, query := recentHistoryRange()
 for _, ms := range []int64{999, 1000, 2000, 2001} {
		c.storage.Add(LagPoint{Group: "g", Time: "00:00:01", Timestamp: base+ms})
	}
	apply := func(key string, n, lag int64) int64 {
		rows := []ConsumerLagRow{{Group: "g", Topic: "t", Lag: lag}}
		applyLagSnapshot(key, time.Unix(n, 0), rows)
		return rows[0].Change
	}
	apply("a:2", 2, 9)
	apply("a:2", 1, 100)
	if apply("b:2", 3, 30) != 0 {
		t.Fatal("общая дельта для двух профилей")
	}
	apply("a:1", 4, 42)
	if consumerLagState["a:1"] != nil {
		t.Fatal("возвращена удалённая ревизия")
	}
	r := httptest.NewRequest(http.MethodGet, "/api/overview/consumer-lag"+query, nil)
	r = r.WithContext(context.WithValue(r.Context(), selectedKafkaProfile{}, "a:2"))
	w := httptest.NewRecorder()
	GetConsumerLagHandler(w, r)
	var body struct {
		Points []struct {
			Timestamp int64 `json:"timestamp"`
		} `json:"points"`
		Rows []struct {
			Group, Topic, Status, LastActivity string
			Lag, Change, Members               int64
		} `json:"rows"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil || len(body.Rows) != 1 || len(body.Points) != 2 || body.Points[0].Timestamp != base+1000 || body.Points[1].Timestamp != base+2000 {
		t.Fatalf("ответ lag: %s", w.Body)
	}
	row := body.Rows[0]
	if row.Change != -3 || row.Lag != 6 || row.Members != 1 || row.LastActivity == "" || row.Group != "g" || row.Topic != "t" || row.Status != "Stable" {
		t.Fatalf("строка lag: %+v", row)
	}
}

func TestHistoryOverviewREST(t *testing.T) {
	const key = "x:1"
	oldStore, oldCluster, oldTopics, oldEvents := activeProfileStore, collectorByBootstrap, topicsCollectorByBootstrap, eventCollectorByBootstrap
	t.Cleanup(func() {
		activeProfileStore, collectorByBootstrap, topicsCollectorByBootstrap, eventCollectorByBootstrap = oldStore, oldCluster, oldTopics, oldEvents
	})
	activeProfileStore = &ownerStore{data: ownerData{Profiles: map[string]storedKafkaProfile{"x": {ID: "x", Revision: 1}}}}
	cluster := NewThroughputCollector(key, 5)
	topics := NewTopicsPanelCollector(key, 5, time.Second)
	events := NewEventCollector(key, 5, time.Second)
	collectorByBootstrap = map[string]*ThroughputCollector{key: cluster}
	topicsCollectorByBootstrap = map[string]*TopicsPanelCollector{key: topics}
	eventCollectorByBootstrap = map[string]*EventCollector{key: events}
	// Сборщики не запускаем. Проверяем пустые ответы и обе границы периода.
	base, query := recentHistoryRange()
 for _, populated := range []bool{false, true} {
		if populated {
			for _, ts := range []int64{0, base+999, base+1000, base+2000, base+2001} {
				cluster.buffer.Add(DashboardThroughputPoint{Timestamp: ts})
				topics.storage.Add(TopicsPanelPoint{Time: "test", Topic: "t", Timestamp: ts})
				events.buffer.Add(DashboardEvent{Time: "test", Timestamp: ts})
			}
		}
		for _, tc := range []struct {
			path, field string
			handler     http.HandlerFunc
			want        []int64
		}{
			{"throughput", "points", getDashboardThroughputHandler, []int64{0, base+1000, base+2000}},
			{"topics-throughput", "points", GetTopicsPanelHandler, []int64{0, base+1000, base+2000}},
			{"events", "events", getDashboardEventsHandler, []int64{base+2000, base+1000}},
		} {
			req := httptest.NewRequest(http.MethodGet, "/api/overview/"+tc.path+""+query, nil)
			req = req.WithContext(context.WithValue(req.Context(), selectedKafkaProfile{}, key))
			w := httptest.NewRecorder()
			tc.handler(w, req)
			var response map[string][]struct{ Timestamp int64 }
			if !populated {
				tc.want = nil
			}
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &response) != nil || response[tc.field] == nil || len(response[tc.field]) != len(tc.want) {
				t.Fatalf("%s: %s", tc.path, w.Body)
			}
			for i, ts := range tc.want {
				if response[tc.field][i].Timestamp != ts {
					t.Fatalf("%s: %s", tc.path, w.Body)
				}
			}
		}
	}
}

func TestHistoryMonitoringREST(t *testing.T) {
	auth := testOwnerAuth(t, false)
	p, err := auth.store.putProfile(storedKafkaProfile{Name: "monitor"}, true)
	if err != nil {
		t.Fatal(err)
	}
	cookie, _ := testOwnerLogin(t, auth)
	m := &monitorService{store: auth.store, auth: auth, profiles: map[string]map[int32]*monitorSeries{}}
	now := time.Now().UTC()
	for _, key := range []string{profileKey(p), "other:1"} {
		series := &monitorSeries{}
		series.Add(monitorPoint{At: now, Status: key})
		m.profiles[key] = map[int32]*monitorSeries{7: series}
		jmxRAM{&m.jmx, key}.Add(jmxSample{At: now, BrokerID: 7, Status: key})
	}
	for path, handler := range map[string]http.HandlerFunc{"/api/monitoring/ssh": m.ServeHTTP, "/api/monitoring/jmx/history": m.serveJMX} {
		r := ownerRequest(auth, http.MethodGet, path, "")
		r.AddCookie(cookie)
		r.Header.Set("X-Kafka-Profile-ID", p.ID)
		for _, rev := range []string{"2", "1"} {
			r.Header.Set("X-Kafka-Profile-Revision", rev)
			w := httptest.NewRecorder()
			handler(w, r)
			if rev == "2" {
				if w.Code != 409 {
					t.Fatalf("%s: %d", path, w.Code)
				}
				continue
			}
			if w.Code != 200 {
				t.Fatalf("%s: %d", path, w.Code)
			}
			if path == "/api/monitoring/ssh" {
				var body struct {
					Revision uint64
					History  map[string][]monitorPoint
				}
				if json.Unmarshal(w.Body.Bytes(), &body) != nil || body.Revision != 1 || len(body.History["7"]) != 1 || body.History["7"][0].Status != profileKey(p) {
					t.Fatal("ошибка выборки SSH")
				}
			} else {
				var body []jmxSample
				if json.Unmarshal(w.Body.Bytes(), &body) != nil || len(body) != 1 || body[0].BrokerID != 7 || body[0].Status != profileKey(p) {
					t.Fatal("ошибка выборки JMX")
				}
			}
		}
	}
}
