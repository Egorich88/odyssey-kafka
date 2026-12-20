package main

import (
	"sync"
	"time"
)

const (
	brokerDiskPollInterval = 30 * time.Second
	brokerDiskSampleTTL    = 90 * time.Second
	brokerDiskInitialWait  = 300 * time.Millisecond
	brokerDiskMaxProfiles  = 64
	brokerDiskParallelism  = 4
)

type brokerDiskUsage struct {
	usedGiB  float64
	totalGiB float64
}

type brokerDiskProfile struct {
	bootstrap string
	revision  uint64
}

type brokerDiskSample struct {
	at    time.Time
	disks map[brokerEndpoint]brokerDiskUsage
}

type brokerDiskCache struct {
	mu      sync.Mutex
	running bool
	samples map[brokerDiskProfile]brokerDiskSample
}

var overviewBrokerDisks = brokerDiskCache{samples: make(map[brokerDiskProfile]brokerDiskSample)}

func (c *brokerDiskCache) get(profile brokerDiskProfile, now time.Time) map[brokerEndpoint]brokerDiskUsage {
	c.mu.Lock()
	defer c.mu.Unlock()
	sample, ok := c.samples[profile]
	if !ok || now.Sub(sample.at) >= brokerDiskSampleTTL {
		return nil
	}
	return sample.disks
}

func (c *brokerDiskCache) startRefresh(profile brokerDiskProfile, read func() map[brokerEndpoint]brokerDiskUsage) <-chan struct{} {
	c.mu.Lock()
	now := time.Now()
	if last, exists := c.samples[profile]; c.running || (exists && now.Sub(last.at) < brokerDiskPollInterval) {
		c.mu.Unlock()
		return nil
	}
	c.running = true
	c.mu.Unlock()
	done := make(chan struct{})

	// Продлеваем жизнь существующего клиента, пока читаются данные дисков.
	go func() {
		defer close(done)
		disks := read()

		c.mu.Lock()
		defer c.mu.Unlock()
		if _, exists := c.samples[profile]; !exists && len(c.samples) >= brokerDiskMaxProfiles {
			var oldest brokerDiskProfile
			var oldestAt time.Time
			for key, sample := range c.samples {
				if oldestAt.IsZero() || sample.at.Before(oldestAt) {
					oldest = key
					oldestAt = sample.at
				}
			}
			delete(c.samples, oldest)
		}
		c.samples[profile] = brokerDiskSample{at: now, disks: disks}
		c.running = false
	}()
	return done
}

type kafkaLogDir struct {
	total, usable int64
	failed        bool
}

func mostUsedLogDir(dirs []kafkaLogDir) (brokerDiskUsage, bool) {
	var disk brokerDiskUsage
	maxFraction := -1.0
	for _, dir := range dirs {
		if dir.failed || dir.total <= 0 ||
			dir.usable < 0 || dir.usable > dir.total {
			continue
		}
		used := float64(dir.total - dir.usable)
		total := float64(dir.total)
		fraction := used / total
		// Каталоги могут находиться на одном томе, поэтому ёмкости не складываем.
		if fraction > maxFraction || (fraction == maxFraction && total > disk.totalGiB*(1<<30)) {
			maxFraction = fraction
			disk = brokerDiskUsage{usedGiB: used / (1 << 30), totalGiB: total / (1 << 30)}
		}
	}
	return disk, maxFraction >= 0
}
