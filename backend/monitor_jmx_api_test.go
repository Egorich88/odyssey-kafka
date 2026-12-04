package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestJMXSettingsOwnerRevisionAndSecretIsolation(t *testing.T) {
	auth := testOwnerAuth(t, false)
	p, _ := auth.store.putProfile(storedKafkaProfile{Name: "one"}, true)
	other, _ := auth.store.putProfile(storedKafkaProfile{Name: "two"}, true)
	cookie, csrf := testOwnerLogin(t, auth)
	m := &monitorService{store: auth.store, auth: auth, jmx: newJMXRuntime()}
	call := func(method, id string, rev uint64, login bool, token, body string) *httptest.ResponseRecorder {
		req := ownerRequest(auth, method, "/api/monitoring/jmx", body)
		if login {
			req.AddCookie(cookie)
		}
		req.Header.Set("X-CSRF-Token", token)
		req.Header.Set("X-Kafka-Profile-ID", id)
		req.Header.Set("X-Kafka-Profile-Revision", strconv.FormatUint(rev, 10))
		w := httptest.NewRecorder()
		m.serveJMX(w, req)
		return w
	}
	config := jmxSettings{jmxConfig: defaultJMXConfig(), Password: "test-only-value"}
	payload, _ := json.Marshal(config)
	for _, method := range []string{"GET", "PUT", "POST", "DELETE"} {
		if w := call(method, p.ID, 1, false, "", string(payload)); w.Code != 401 {
			t.Fatal(method, w.Code)
		}
	}
	if w := call("PUT", p.ID, 1, true, "", string(payload)); w.Code != 401 {
		t.Fatal(w.Code)
	}
	if w := call("PUT", p.ID, 1, true, csrf, string(payload)); w.Code != 200 {
		t.Fatal(w.Code)
	}
	if w := call("PUT", p.ID, 1, true, csrf, string(payload)); w.Code != 409 {
		t.Fatal(w.Code)
	}
	w := call("GET", p.ID, 2, true, "", "")
	if w.Code != 200 || strings.Contains(w.Body.String(), config.Password) || !strings.Contains(w.Body.String(), `"hasPassword":true`) {
		t.Fatal("секреты профиля")
	}
	if strings.Contains(call("GET", other.ID, 1, true, "", "").Body.String(), `"hasPassword":true`) {
		t.Fatal("смешаны профили")
	}
	if w := call("DELETE", p.ID, 2, true, csrf, ""); w.Code != 200 {
		t.Fatal(w.Code)
	}
}

func TestJMXCleanupIsScoped(t *testing.T) {
	p := storedKafkaProfile{ID: "one", Revision: 2}
	store := &ownerStore{data: ownerData{Profiles: map[string]storedKafkaProfile{"one": p}}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	j := newJMXRuntime()
	j.jobs["one:1"] = map[int32]*jmxJob{1: {cancel: cancel}}
	for _, key := range []string{"one:1", "one:2", "two:1"} {
		j.history = append(j.history, jmxRecord{key, jmxSample{At: time.Now()}})
	}
	m := &monitorService{store: store, jmx: j}
	m.stopOld("one")
	if ctx.Err() == nil || len(m.jmx.history) != 2 || m.jmx.jobs["one:1"] != nil {
		t.Fatal("устаревшая история или опрос")
	}
}
