package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestMetricSettingsOwner(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODYSSEY_METRICS_DIR", dir)
	t.Setenv("ODYSSEY_METRICS_ENABLED", "false")
	t.Setenv("ODYSSEY_METRICS_RETENTION_DAYS", "7")
	control, err := loadStorageControl(nil)
	if err != nil {
		t.Fatal(err)
	}
	a := testOwnerAuth(t, false)
	cookie, csrf := testOwnerLogin(t, a)
	call := func(method, path, body string, session, token bool, code int) string {
		t.Helper()
		r := ownerRequest(a, method, path, body)
		if session {
			r.AddCookie(cookie)
		}
		if token {
			r.Header.Set("X-CSRF-Token", csrf)
		}
		w := httptest.NewRecorder()
		a.handler(control).ServeHTTP(w, r)
		if w.Code != code || strings.Contains(w.Body.String(), dir) {
			t.Fatalf("код %d, ожидался %d", w.Code, code)
		}
		return w.Body.String()
	}
	for _, p := range []string{storagePath, storagePath + "/status"} {
		call("GET", p, "", false, false, 401)
		call("GET", p, "", true, false, 200)
	}
	old := control.saved
	payload := func(hours int, budget int64, confirm bool) string {
		v, _ := json.Marshal(map[string]any{"expected": old, "settings": storageOptions{true, hours, budget}, "confirmReduction": confirm})
		return string(v)
	}
	valid := payload(1, 1<<30, true)
	wrongOrigin := ownerRequest(a, "PUT", storagePath, valid)
	wrongOrigin.AddCookie(cookie)
	wrongOrigin.Header.Set("X-CSRF-Token", csrf)
	wrongOrigin.Header.Set("Origin", "https://invalid.example")
	response := httptest.NewRecorder()
	a.handler(control).ServeHTTP(response, wrongOrigin)
	if response.Code != 401 {
		t.Fatal(response.Code)
	}
	call("PUT", storagePath, valid, true, false, 401)
	call("PUT", storagePath, valid, false, true, 401)
	call("PUT", storagePath, payload(0, 1<<30, true), true, true, 400)
	call("PUT", storagePath, payload(12, 1<<30, true), true, true, 400)
	call("PUT", storagePath, payload(7, 1, true), true, true, 400)
	call("PUT", storagePath, payload(1, 1<<30, false), true, true, 412)
	call("PUT", storagePath, valid, true, true, 200)
	call("PUT", storagePath, valid, true, true, 409)
	if control.active != old || control.engine != nil || !strings.Contains(call("GET", storagePath, "", true, false, 200), `"restartRequired":true`) {
		t.Fatal("изменён работающий движок")
	}
	restarted, err := loadStorageControl(func(string) string { return "" })
	if err != nil || restarted.active != control.saved || restarted.engine == nil {
		t.Fatal("восстановление настроек", err)
	}
	old = control.saved
	call("PUT", storagePath, payload(72, 1<<30, false), true, true, 200)
	if err := restarted.engine.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(control.path(), []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadStorageControl(nil); err == nil {
		t.Fatal("повреждённая конфигурация")
	}
}

func TestCommunityRetention(t *testing.T) {
	for _, n := range []int{1, 6, 24, 72, 73, 720} {
		t.Run(fmt.Sprint(n), func(t *testing.T) {
			t.Setenv("ODYSSEY_METRICS_RETENTION_HOURS", fmt.Sprint(n))
			t.Setenv("ODYSSEY_METRICS_RETENTION_DAYS", "1")
			c, err := metricsConfigFromEnv()
			if err != nil || c.hours != min(n, 72) {
				t.Fatal(c, err)
			}
			var opt storageOptions
			if err := json.Unmarshal([]byte(fmt.Sprintf(`{"enabled":true,"retentionHours":%d,"diskBytes":2147483648}`, n)), &opt); err != nil || opt.Hours != c.hours {
				t.Fatal(err, opt)
			}
		})
	}
	for _, n := range []int{1, 7, 30} {
		dir := t.TempDir()
		t.Setenv("ODYSSEY_METRICS_DIR", dir)
		t.Setenv("ODYSSEY_METRICS_RETENTION_HOURS", "")
		t.Setenv("ODYSSEY_METRICS_RETENTION_DAYS", fmt.Sprint(n))
		c, err := metricsConfigFromEnv()
		if err != nil || c.hours != min(n*24, 72) {
			t.Fatal(c, err)
		}
		data := fmt.Sprintf(`{"enabled":false,"retentionDays":%d,"diskBytes":2147483648}`, n)
		if err := os.WriteFile(dir+"/settings.json", []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		t.Setenv("ODYSSEY_METRICS_RETENTION_HOURS", "6")
		s, err := loadStorageControl(nil)
		if err != nil || s.active.Hours != c.hours {
			t.Fatal(err, s)
		}
		if err = s.save(s.active); err != nil {
			t.Fatal(err)
		}
		raw, err := os.ReadFile(s.path())
		if err != nil || !strings.Contains(string(raw), "retentionHours") || strings.Contains(string(raw), "retentionDays") {
			t.Fatal(err)
		}
	}
}
func TestCommunityWindow(t *testing.T) {
	for _, id := range []string{"72h", "7d", "30d"} {
		from, to := metricRange(httptest.NewRequest("GET", "/?range="+id, nil))
		if to.Sub(from) != 72*time.Hour {
			t.Fatal(id, to.Sub(from))
		}
	}
	from, to := metricRange(httptest.NewRequest("GET", "/?from=2020-01-01T00:00:00Z&to=2020-01-02T00:00:00Z", nil))
	if !from.After(to) {
		t.Fatal("устаревшее окно")
	}
}
