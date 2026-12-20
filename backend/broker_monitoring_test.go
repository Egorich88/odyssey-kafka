package main

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"runtime"
	"syscall"
	"testing"
	"time"
)

func TestObservedWinsockConnectionRefusal(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Проверка кода Winsock")
	}
	err := &net.OpError{Op: "dial", Err: syscall.Errno(10061)}
	if got := brokerProbeStatus(false, err); got != brokerOffline {
		t.Fatalf("Подтверждённый отказ Winsock: %s", got)
	}
}

func TestBrokerEventsKeepLastConfirmedStatus(t *testing.T) {
	collector := NewEventCollector("events.test:9092", 10, 0)
	endpoint := brokerEndpoint{1, "events.test:9092"}
	observe := func(revision uint64, status brokerStatus) {
		collector.observeBrokerStatuses("12:00:00", revision, map[brokerEndpoint]brokerStatus{endpoint: status})
	}
	observe(1, brokerOnline)
	observe(1, brokerUnknown)
	observe(1, brokerOnline)
	if got := len(collector.buffer.GetAll()); got != 0 {
		t.Fatalf("Ложные события: %d", got)
	}
	observe(1, brokerOffline)
	observe(1, brokerUnknown)
	observe(1, brokerOnline)
	if got := len(collector.buffer.GetAll()); got != 2 {
		t.Fatalf("Ожидались подтверждённый отказ и восстановление, получено %d", got)
	}
	observe(2, brokerOffline)
	if got := len(collector.buffer.GetAll()); got != 2 {
		t.Fatalf("Переход между разными профилями создал событие: %d", got)
	}
}

func TestBrokerStatusProfileRevision(t *testing.T) {
	s, _, _ := testOwnerStore(t)
	old := activeProfileStore
	activeProfileStore = s
	t.Cleanup(func() { activeProfileStore = old })
	p, err := s.putProfile(storedKafkaProfile{Config: kafkaAuthConfig{Bootstrap: "profile-a.test:9092,profile-b.test:9092", AuthType: "PLAINTEXT"}}, true)
	if err != nil {
		t.Fatal(err)
	}
	first := p.Revision
	oldKey := profileKey(p)
	p.Config.AuthType = "SASL_PLAIN"
	p.Config.Username = "synthetic-user"
	p.Config.Password = "synthetic-password"
	p, err = s.putProfile(p, false)
	if err != nil {
		t.Fatal(err)
	}
	config, revision := kafkaAuthProfileSnapshot(profileKey(p))
	tlsConfig, mechanism, err := franzAuth(config)
	if revision == first || err != nil || tlsConfig == nil || mechanism == nil || len(kafkaProfileBrokers(profileKey(p))) != 2 {
		t.Fatal("Профили не изолированы")
	}
	if len(kafkaProfileBrokers(oldKey)) != 0 {
		t.Fatal("Старая ревизия доступна")
	}
}

func TestBrokerConfigRejectsUnscopedReadAndWrites(t *testing.T) {
	for _, tc := range []struct {
		method string
		status int
	}{
		{http.MethodGet, http.StatusBadRequest},
		{http.MethodPost, http.StatusMethodNotAllowed},
	} {
		w := httptest.NewRecorder()
		getBrokerConfigHandler(w, httptest.NewRequest(tc.method, "/api/overview/broker-config?id=1", nil))
		if w.Code != tc.status {
			t.Fatalf("%s: получен статус %d, ожидался %d", tc.method, w.Code, tc.status)
		}
	}
}

func TestBrokerDiskCacheIsScopedToProfileAndExpires(t *testing.T) {
	now := time.Now()
	profile := brokerDiskProfile{bootstrap: "a.test:9093,b.test:9093", revision: 1}
	cache := brokerDiskCache{samples: map[brokerDiskProfile]brokerDiskSample{
		profile: {at: now, disks: map[brokerEndpoint]brokerDiskUsage{{id: 1}: {usedGiB: 1, totalGiB: 10}}},
	}}
	if len(cache.get(profile, now)) != 1 {
		t.Fatal("Свежий снимок отсутствует")
	}
	if cache.get(brokerDiskProfile{bootstrap: profile.bootstrap, revision: 2}, now) != nil ||
		cache.get(profile, now.Add(brokerDiskSampleTTL)) != nil {
		t.Fatal("Кеш отдал снимок старого профиля или просроченный снимок")
	}
}

func TestKafkaCacheWaitDeadline(t *testing.T) {
	cache := topicConfigCache{inflight: map[string]chan struct{}{"p": make(chan struct{})}}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	_, err := cache.get(ctx, "p", "id", 1, nil)
	if classifyKafkaError(err) != kafkaTimeout {
		t.Fatalf("Ожидался таймаут: %v", err)
	}
}
