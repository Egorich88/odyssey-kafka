package main

import (
	"context"
	"testing"
)

func TestConfirmMetricSources(t *testing.T) {
	ssh := &monitorSettings{Targets: []monitorTarget{{BrokerID: 1}}}
	m := &monitorService{store: &ownerStore{data: ownerData{Profiles: map[string]storedKafkaProfile{
		"a": {ID: "a", Revision: 2, Monitor: ssh},
		"b": {ID: "b", Revision: 1, Monitor: ssh},
		"c": {ID: "c", Revision: 1},
	}}}}
	confirmed := func(k string) string {
		if k == "b:1" {
			return "known"
		}
		return ""
	}
	calls := make(chan string, 6)
	check := func(ctx context.Context, key string, _ []string) error {
		if _, ok := ctx.Deadline(); !ok {
			t.Error("нет дедлайна")
		}
		if !m.store.mu.TryLock() {
			t.Error("блокировка во время запроса")
		} else {
			m.store.mu.Unlock()
		}
		calls <- key
		return context.DeadlineExceeded
	}
	m.confirmMetricSources(t.Context(), confirmed, check)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	m.confirmMetricSources(ctx, confirmed, check)
	if len(calls) != 1 || <-calls != "a:2" {
		t.Fatal("неверный выбор профилей")
	}
}
