package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestMonitorCounterDeltas(t *testing.T) {
	makeSample := func(raw string) *linuxSnapshot {
		t.Helper()
		var sample linuxSnapshot
		if err := json.Unmarshal([]byte(raw), &sample); err != nil {
			t.Fatal(err)
		}
		return &sample
	}
	first := makeSample(`{"version":1,"metrics":{"metrics.cpu":{"status":"available","value":{"total_ticks":100,"idle_ticks":30,"logical_cpus":4}},"metrics.memory":{"status":"available","value":{"total_bytes":300,"available_bytes":300}},"metrics.network":{"status":"available","value":{"eth0":{"rx_bytes":10,"tx_bytes":20}}}}}`)
	second := makeSample(`{"version":1,"metrics":{"metrics.cpu":{"status":"available","value":{"total_ticks":200,"idle_ticks":55,"logical_cpus":4}},"metrics.network":{"status":"available","value":{"eth0":{"rx_bytes":30,"tx_bytes":60}}}}}`)
	now := time.Now()
	initial, previous := monitorMeasurement(first, monitorCounters{}, now)
	if initial.CPU != nil || initial.RX != nil || initial.RAMUsed == nil || *initial.RAMUsed != 0 {
		t.Fatalf("неверный первый замер: %+v", initial)
	}
	current, subsequent := monitorMeasurement(second, previous, now.Add(10*time.Second))
	if current.CPU == nil || *current.CPU != 75 || current.RX == nil || *current.RX != 2 || current.TX == nil || *current.TX != 4 {
		t.Fatalf("неверные дельты: %+v", current)
	}
	reset, _ := monitorMeasurement(first, subsequent, now.Add(20*time.Second))
	if reset.CPU != nil || reset.RX != nil || reset.TX != nil {
		t.Fatal("сброс счётчиков породил значение")
	}
}

func TestMonitorSettingsRequireOwner(t *testing.T) {
	monitor := &monitorService{auth: &ownerAuth{}}
	for _, method := range []string{http.MethodGet, http.MethodPut, http.MethodPost} {
		response := httptest.NewRecorder()
		monitor.ServeHTTP(response, httptest.NewRequest(method, "https://localhost/api/monitoring/ssh", nil))
		if response.Code != http.StatusUnauthorized {
			t.Fatalf("%s: %d", method, response.Code)
		}
	}
}

func TestMonitorProbeValidatesCSRFAndSavedTarget(t *testing.T) {
	auth := testOwnerAuth(t, false)
	profile, err := auth.store.putProfile(storedKafkaProfile{Config: kafkaAuthConfig{
		Bootstrap: "192.0.2.1:9092", AuthType: "PLAINTEXT",
	}}, true)
	if err != nil {
		t.Fatal(err)
	}
	cookie, csrf := testOwnerLogin(t, auth)
	monitor := &monitorService{auth: auth, store: auth.store}
	for _, test := range []struct {
		body, revision, token string
		code                  int
		status                string
	}{
		{`{"brokerId":0}`, "1", "", 401, ""},
		{`{"brokerId":0}`, "2", csrf, 409, ""},
		{`{"brokerId":0,"endpoint":"192.0.2.1:22"}`, "1", csrf, 400, ""},
		{`{"brokerId":0}`, "1", csrf, 200, "notConfigured"},
	} {
		request := ownerRequest(auth, http.MethodPost, "/api/monitoring/ssh", test.body)
		request.AddCookie(cookie)
		request.Header.Set("X-CSRF-Token", test.token)
		request.Header.Set("X-Kafka-Profile-ID", profile.ID)
		request.Header.Set("X-Kafka-Profile-Revision", test.revision)
		response := httptest.NewRecorder()
		monitor.ServeHTTP(response, request)
		if response.Code != test.code {
			t.Fatalf("ожидался статус %d, получен %d", test.code, response.Code)
		}
		if test.status != "" {
			var result map[string]string
			if json.Unmarshal(response.Body.Bytes(), &result) != nil || result["status"] != test.status {
				t.Fatalf("неверный статус диагностики: %s", response.Body.String())
			}
		}
	}
}

func TestMonitorStoresSamplesByRevisionAndCancelsOldPoll(t *testing.T) {
	now := time.Now()
	oldContext, cancelOld := context.WithCancel(context.Background())
	defer cancelOld()
	newContext, cancelNew := context.WithCancel(context.Background())
	defer cancelNew()
	old := storedKafkaProfile{ID: "profile", Revision: 1}
	current := storedKafkaProfile{ID: "profile", Revision: 2}
	other := storedKafkaProfile{ID: "other", Revision: 1}
	newSample := func(at time.Time, cancel context.CancelFunc) *monitorSeries {
		return &monitorSeries{points: [120]monitorPoint{{At: at, Status: "connected"}}, count: 1, cancel: cancel}
	}
	monitor := &monitorService{
		store: &ownerStore{data: ownerData{Profiles: map[string]storedKafkaProfile{"profile": current, "other": other}}},
		profiles: map[string]map[int32]*monitorSeries{
			profileKey(old):     {1: newSample(now, cancelOld)},
			profileKey(current): {1: newSample(now, cancelNew)},
			profileKey(other):   {1: newSample(now.Add(-2*time.Minute), nil)},
		},
	}
	monitor.stopOld(current.ID)
	if oldContext.Err() == nil || newContext.Err() != nil {
		t.Fatal("неверная отмена по ревизии")
	}
	if monitor.latest(profileKey(old), 1, now) != nil ||
		monitor.latest(profileKey(current), 1, now) == nil ||
		monitor.latest(profileKey(other), 1, now) != nil {
		t.Fatal("данные другой ревизии или устаревший снимок попали в результат")
	}
}
