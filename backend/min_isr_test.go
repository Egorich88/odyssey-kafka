package main

import (
	"context"
	"errors"
	"slices"
	"sync/atomic"
	"testing"
	"time"
)

func TestEffectiveMinISR(t *testing.T) {
	for _, tc := range []struct {
		name    string
		value   string
		present bool
		count   int
		known   bool
	}{
		{"наследованное значение", "2", true, 2, true},
		{"минимум один", "1", true, 1, true},
		{"ноль недопустим", "0", true, 0, false},
		{"ошибка чтения", "", true, 0, false},
		{"нет конфигурации", "", false, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			configs := map[string]string{}
			if tc.present {
				configs["min.insync.replicas"] = tc.value
			}
			count, known := effectiveMinISR(configs)
			if count != tc.count || known != tc.known {
				t.Fatalf("получено %d, %t; ожидалось %d, %t", count, known, tc.count, tc.known)
			}
		})
	}
	below, known := underMinISR(1, map[string]string{"min.insync.replicas": "2"})
	if !below || !known {
		t.Fatal("одна ISR ниже эффективного порога два")
	}
	below, known = underMinISR(2, map[string]string{"min.insync.replicas": "2"})
	if below || !known {
		t.Fatal("две ISR соответствуют эффективному порогу два")
	}
}

type testTopicConfigLoader struct {
	calls int
	value string
	err   error
}

func (l *testTopicConfigLoader) LoadTopicConfigs(_ context.Context, _ string, topics []string) ([]string, map[string]map[string]string, error) {
	l.calls++
	if l.err != nil {
		return nil, nil, l.err
	}
	if topics == nil {
		topics = []string{"topic-a"}
	}
	values := make(map[string]map[string]string)
	for _, topic := range topics {
		values[topic] = map[string]string{"min.insync.replicas": l.value}
	}
	return slices.Clone(topics), values, nil
}

func TestTopicConfigCacheClusterRevisionAndChanges(t *testing.T) {
	loader := &testTopicConfigLoader{value: "2"}
	previous := kafkaProviders.topicConfigLoader
	kafkaProviders.topicConfigLoader = loader
	defer func() { kafkaProviders.topicConfigLoader = previous }()
	cache := &topicConfigCache{}
	read := func(cluster string, revision uint64, topics []string) map[string]map[string]string {
		values, err := cache.get(t.Context(), "profile:1", cluster, revision, topics)
		if err != nil {
			t.Fatal(err)
		}
		return values
	}
	first := read("cluster-a", 1, []string{"topic-a"})
	first["topic-a"]["min.insync.replicas"] = "99"
	if got := read("cluster-a", 1, []string{"topic-a"})["topic-a"]["min.insync.replicas"]; got != "2" || loader.calls != 1 {
		t.Fatalf("кэш изменён вызывающим кодом или запрос продублирован: %s, %d", got, loader.calls)
	}
	loader.value = "3"
	cache.invalidate("profile:1")
	if got := read("cluster-a", 1, []string{"topic-a"})["topic-a"]["min.insync.replicas"]; got != "3" || loader.calls != 2 {
		t.Fatalf("изменение конфигурации не применено: %s, %d", got, loader.calls)
	}
	read("cluster-b", 1, []string{"topic-a"})
	read("cluster-b", 2, []string{"topic-a"})
	read("cluster-b", 2, []string{"topic-b"})
	if loader.calls != 5 {
		t.Fatalf("кластер, ревизия и список топиков не разделены: %d", loader.calls)
	}
	cache.mu.Lock()
	entry := cache.entries["profile:1"]
	entry.expires = time.Now().Add(-time.Second)
	cache.entries["profile:1"] = entry
	cache.mu.Unlock()
	read("cluster-b", 2, []string{"topic-b"})
	if loader.calls != 6 {
		t.Fatal("истёкшая конфигурация не обновлена")
	}
	loader.err = errors.New("недоступно")
	cache.invalidate("profile:1")
	if _, err := cache.get(t.Context(), "profile:1", "cluster-b", 2, []string{"topic-b"}); err == nil {
		t.Fatal("ошибка Kafka скрыта нулевым значением")
	}
}

type blockingTopicConfigLoader struct {
	calls   atomic.Int32
	started chan struct{}
	release chan struct{}
}

func (l *blockingTopicConfigLoader) LoadTopicConfigs(_ context.Context, _ string, topics []string) ([]string, map[string]map[string]string, error) {
	call := l.calls.Add(1)
	if call == 1 {
		close(l.started)
		<-l.release
	}
	return slices.Clone(topics), map[string]map[string]string{
		"topic-a": {"min.insync.replicas": "2"},
	}, nil
}

func TestTopicConfigCacheSharesConcurrentRead(t *testing.T) {
	loader := &blockingTopicConfigLoader{started: make(chan struct{}), release: make(chan struct{})}
	previous := kafkaProviders.topicConfigLoader
	kafkaProviders.topicConfigLoader = loader
	defer func() { kafkaProviders.topicConfigLoader = previous }()
	cache := &topicConfigCache{}
	results := make(chan error, 2)
	read := func() {
		_, err := cache.get(t.Context(), "profile:1", "cluster-a", 1, []string{"topic-a"})
		results <- err
	}
	go read()
	<-loader.started
	go read()
	close(loader.release)
	for range 2 {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	if calls := loader.calls.Load(); calls != 1 {
		t.Fatalf("одновременные чтения повторили запрос: %d", calls)
	}
}
