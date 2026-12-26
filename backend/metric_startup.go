package main

import (
	"context"
	"strings"
	"sync"
	"time"
)

// До первого опроса SSH/JMX запрашиваем идентичность только для профилей
// с настроенным мониторингом. Общий дедлайн ограничивает задержку опроса.
// При ошибке остаётся RAM, запись без подтверждения по-прежнему запрещена.
func (m *monitorService) confirmMetricSources(parent context.Context, confirmed func(string) string, check func(context.Context, string, []string) error) {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	m.store.mu.Lock()
	profiles := m.store.data.Profiles
	m.store.mu.Unlock()

	var workers sync.WaitGroup
	defer workers.Wait()
	slots := make(chan struct{}, 4)
	for _, p := range profiles {
		ssh := p.Monitor != nil && len(p.Monitor.Targets) > 0
		jmx := m.jmx.available && p.JMX != nil && p.JMX.Enabled && len(p.JMX.Targets) > 0
		if (!ssh && !jmx) || confirmed(profileKey(p)) != "" {
			continue
		}
		select {
		case slots <- struct{}{}:
		case <-ctx.Done():
			return
		}
		workers.Go(func() {
			defer func() { <-slots }()
			if ctx.Err() == nil {
				_ = check(ctx, profileKey(p), strings.Split(p.Config.Bootstrap, ","))
			}
		})
	}
}
