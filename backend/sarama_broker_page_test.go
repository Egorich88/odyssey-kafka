package main

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/IBM/sarama"
)

func TestBrokerConfigFiltersSensitiveEntries(t *testing.T) {
	values := filterBrokerConfig([]sarama.ConfigEntry{
		{Name: "num.partitions", Value: "12"},
		{Name: "min.insync.replicas", Value: "2", Sensitive: true},
		{Name: "log.retention.ms", Value: "unexpected"},
		{Name: "ssl.keystore.password", Value: "synthetic"},
	})
	if len(values) != 1 || values["num.partitions"] != "12" {
		t.Fatal("возвращены параметры вне безопасного числового списка")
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
