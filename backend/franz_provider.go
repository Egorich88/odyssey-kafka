package main

import (
	"context"
	"errors"
	"strings"
	"sync"

	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kgo"
)

// При запуске выбирается единый провайдер всех операций.
func newFranzRegistry(policy *kafkaAddressPolicy) kafkaProviderRegistry {
	p := &FranzProvider{clients: newFranzClientManager(policy, kafkaAuthProfileSnapshot)}
	return kafkaProviderRegistry{
		brokerConfigProvider:      p,
		brokerMetadataProvider:    p,
		brokerObservationProvider: p,
		brokerProvider:            p,
		dashboardProvider:         p,
		eventMetadata:             p,
		groupMetricsProvider:      p,
		groupProvider:             p,
		kafkaProfileValidator:     p,
		messagesProvider:          p,
		profileTLS:                p,
		topicAdministration:       p,
		topicConfigLoader:         p,
		topicReaders:              p,
	}
}

type FranzProvider struct{ clients *franzClientManager }

func (f *FranzProvider) Close()                      { f.clients.close() }
func (f *FranzProvider) InvalidateProfile(id string) { f.clients.invalidate(id) }

var errFranzStale = errors.New("профиль Kafka недоступен или изменён")
var errFranzCluster = errors.New("идентификатор кластера Kafka изменился")

func (f *FranzProvider) CheckConnection(ctx context.Context, key string, _ []string) error {
	ctx, cancel := context.WithTimeout(ctx, kafkaConnectTimeout)
	defer cancel()
	if err := ctx.Err(); err != nil {
		return err
	}
	entry, err := f.clients.acquire(key)
	if err != nil {
		return err
	}
	// В kadm v1.20.1 этот режим обходит кэш Metadata. Проверка требует живого ответа.
	md, err := entry.admin.BrokerMetadata(kadm.WithAuthorizedOps(ctx))
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		// Ответ брокера может содержать произвольный текст. Не отдаём его в HTTP.
		return errors.New("не удалось получить метаданные Kafka")
	}
	if len(md.Brokers) == 0 || md.Cluster == "" {
		return errors.New("неполные метаданные Kafka")
	}
	return f.clients.confirm(key, entry, md.Cluster)
}

// Менеджер принадлежит только FranzProvider. Ключ profileKey включает ID и ревизию.
// Сетевые запросы выполняются вне блокировки. Закрытие kgo прерывает
// операции удалённой ревизии, отмена отдельного запроса не закрывает общий клиент.
type franzClientManager struct {
	// Сборщики читают только подтверждённый ID без блокировки создания клиента.
	confirmed sync.Map
	onConfirm func()
	mu        sync.Mutex
	policy    *kafkaAddressPolicy
	snapshot  func(string) (kafkaAuthConfig, uint64)
	entries   map[string]*franzEntry
}
type franzEntry struct {
	client   *kgo.Client
	admin    *kadm.Client
	cluster  string
	revision uint64
}

func newFranzClientManager(policy *kafkaAddressPolicy, snapshot func(string) (kafkaAuthConfig, uint64)) *franzClientManager {
	return &franzClientManager{policy: policy, snapshot: snapshot, entries: make(map[string]*franzEntry)}
}
func (m *franzClientManager) acquire(key string) (*franzEntry, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.entries == nil {
		return nil, errFranzStale
	}
	cfg, rev := m.snapshot(key)
	if rev == 0 {
		return nil, errFranzStale
	}
	if e := m.entries[key]; e != nil {
		return e, nil
	}
	cl, err := newFranzClient(cfg, m.policy)
	if err != nil {
		return nil, err
	}
	e := &franzEntry{revision: rev, client: cl, admin: kadm.NewClient(cl)}
	m.entries[key] = e
	return e, nil
}
func (m *franzClientManager) confirm(key string, e *franzEntry, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, rev := m.snapshot(key); rev == 0 || rev != e.revision || m.entries[key] != e {
		return errFranzStale
	}
	if e.cluster != "" && e.cluster != id {
		m.confirmed.Delete(key)
		return errFranzCluster
	}
	e.cluster = id
	if id != "" {
		if _, loaded := m.confirmed.LoadOrStore(key, id); !loaded && m.onConfirm != nil {
			m.onConfirm()
		}
	}
	return nil
}
func (m *franzClientManager) invalidate(id string) {
	m.mu.Lock()
	var retired []*kgo.Client
	for key, e := range m.entries {
		if strings.HasPrefix(key, id+":") {
			if _, rev := m.snapshot(key); rev == 0 {
				delete(m.entries, key)
				m.confirmed.Delete(key)
				retired = append(retired, e.client)
			}
		}
	}
	m.mu.Unlock()
	for _, cl := range retired {
		cl.Close()
	}
}
func (m *franzClientManager) close() {
	m.mu.Lock()
	entries := m.entries
	m.entries = nil
	m.confirmed.Clear()
	m.mu.Unlock()
	for _, e := range entries {
		e.client.Close()
	}
}

func (f *FranzProvider) confirmedCluster(key string) string {
	id, _ := f.clients.confirmed.Load(key)
	cluster, _ := id.(string)
	return cluster
}
