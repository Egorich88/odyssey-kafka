package main

import (
	"context"
	"errors"
	"slices"
	"sync"
	"time"
)

// TopicConfigLoader читает эффективные конфигурации топиков без типов Kafka-клиента.
type TopicConfigLoader interface {
	LoadTopicConfigs(ctx context.Context, profile string, topics []string) ([]string, map[string]map[string]string, error)
}

type topicConfigSnapshot struct {
	clusterID string
	revision  uint64
	topics    []string
	values    map[string]map[string]string
	expires   time.Time
}

type topicConfigCache struct {
	mu       sync.Mutex
	entries  map[string]topicConfigSnapshot
	inflight map[string]chan struct{}
	version  map[string]uint64
}

var topicConfigSnapshots = topicConfigCache{}

func copyTopicConfigs(values map[string]map[string]string) map[string]map[string]string {
	result := make(map[string]map[string]string, len(values))
	for topic, configs := range values {
		copy := make(map[string]string, len(configs))
		for key, value := range configs {
			copy[key] = value
		}
		result[topic] = copy
	}
	return result
}

func (c *topicConfigCache) get(ctx context.Context, profile, clusterID string, revision uint64, topics []string) (map[string]map[string]string, error) {
	if revision == 0 {
		return nil, errors.New("Kafka profile unavailable")
	}
	var expected []string
	if topics != nil {
		expected = slices.Clone(topics)
		slices.Sort(expected)
	}
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		c.mu.Lock()
		entry, found := c.entries[profile]
		if found && time.Now().Before(entry.expires) && entry.revision == revision &&
			(clusterID == "" || entry.clusterID == clusterID) &&
			(topics == nil || slices.Equal(entry.topics, expected)) {
			values := copyTopicConfigs(entry.values)
			c.mu.Unlock()
			return values, nil
		}
		if pending := c.inflight[profile]; pending != nil {
			c.mu.Unlock()
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-pending:
			}
			continue
		}
		if c.inflight == nil {
			c.inflight = make(map[string]chan struct{})
		}
		pending := make(chan struct{})
		c.inflight[profile] = pending
		generation := c.version[profile]
		c.mu.Unlock()

		loadedTopics, values, err := kafkaProviders.topicConfigLoader.LoadTopicConfigs(ctx, profile, expected)
		c.mu.Lock()
		stale := c.version[profile] != generation
		if err == nil && !stale {
			slices.Sort(loadedTopics)
			if c.entries == nil {
				c.entries = make(map[string]topicConfigSnapshot)
			}
			// Пустые ответы и недоступные конфигурации перепроверяются чаще.
			ttl := 30 * time.Second
			if len(values) != len(loadedTopics) {
				ttl = 5 * time.Second
			}
			c.entries[profile] = topicConfigSnapshot{clusterID, revision, slices.Clone(loadedTopics), copyTopicConfigs(values), time.Now().Add(ttl)}
			for key, value := range c.entries {
				if time.Now().After(value.expires) {
					delete(c.entries, key)
				}
			}
		}
		delete(c.inflight, profile)
		close(pending)
		c.mu.Unlock()
		if stale {
			continue
		}
		return values, err
	}
}

func (c *topicConfigCache) invalidate(profile string) {
	c.mu.Lock()
	delete(c.entries, profile)
	if c.version == nil {
		c.version = make(map[string]uint64)
	}
	c.version[profile]++
	c.mu.Unlock()
}
