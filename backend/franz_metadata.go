package main

import (
	"context"
	"errors"
	"maps"
	"net"
	"slices"
	"strconv"

	"github.com/twmb/franz-go/pkg/kerr"
	"github.com/twmb/franz-go/pkg/kmsg"
)

var _ BrokerMetadataProvider = (*FranzProvider)(nil)

// Один снимок на операцию. Сокеты принадлежат менеджеру, снимок их не удерживает.
type franzMetadata struct {
	key        string
	manager    *franzClientManager
	entry      *franzEntry
	cluster    string
	controller int32
	nodes      map[int32]BrokerNode
	topics     map[string]map[int32]kmsg.MetadataResponseTopicPartition
	incomplete bool
}

func (f *FranzProvider) OpenMetadata(parent context.Context, key string, healthTimeouts bool) (BrokerMetadata, uint64, error) {
	timeout := kafkaReadTimeout
	if healthTimeouts {
		timeout = kafkaConnectTimeout
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	if err := ctx.Err(); err != nil {
		return nil, 0, err
	}
	entry, err := f.clients.acquire(key)
	if err != nil {
		return nil, 0, err
	}
	rev := entry.revision
	// Нужны ошибки отдельных топиков, в том числе при частичном доступе.
	// nil означает все видимые топики. Запрос не создаёт топики.
	req := kmsg.NewPtrMetadataRequest()
	req.AllowAutoTopicCreation = false
	resp, err := req.RequestWith(ctx, entry.client)
	if ctx.Err() != nil {
		return nil, rev, ctx.Err()
	}
	if err != nil {
		switch classifyKafkaError(err) {
		case kafkaCanceled:
			return nil, rev, context.Canceled
		case kafkaTimeout:
			return nil, rev, context.DeadlineExceeded
		case kafkaDenied:
			return nil, rev, errKafkaAddress
		case kafkaRefused:
			return nil, rev, errKafkaConnectionRefused
		}
		return nil, rev, errors.New("не удалось получить метаданные Kafka")
	}
	md, err := decodeFranzMetadata(resp)
	if err != nil {
		return nil, rev, err
	}
	if err = ctx.Err(); err != nil {
		return nil, rev, err
	}
	if err = f.clients.confirm(key, entry, md.cluster); err != nil {
		return nil, rev, err
	}
	md.key, md.manager, md.entry = key, f.clients, entry
	return md, rev, nil
}

func decodeFranzMetadata(r *kmsg.MetadataResponse) (*franzMetadata, error) {
	if r == nil || r.ErrorCode != 0 || r.ClusterID == nil || *r.ClusterID == "" || len(r.Brokers) == 0 {
		return nil, errKafkaMetadataIncomplete
	}
	m := &franzMetadata{cluster: *r.ClusterID, controller: r.ControllerID, nodes: make(map[int32]BrokerNode), topics: make(map[string]map[int32]kmsg.MetadataResponseTopicPartition)}
	for _, b := range r.Brokers {
		if _, dup := m.nodes[b.NodeID]; dup || b.NodeID < 0 || b.Host == "" || b.Port < 1 || b.Port > 65535 {
			return nil, errKafkaMetadataIncomplete
		}
		n := BrokerNode{ID: b.NodeID, Address: net.JoinHostPort(b.Host, strconv.Itoa(int(b.Port)))}
		if b.Rack != nil {
			n.Rack = *b.Rack
		}
		m.nodes[n.ID] = n
	}
	for _, t := range r.Topics {
		if t.Topic == nil || *t.Topic == "" {
			m.incomplete = true
			continue
		}
		name := *t.Topic
		if _, dup := m.topics[name]; dup || t.ErrorCode != 0 || len(t.Partitions) == 0 {
			m.topics[name] = nil
			continue
		}
		parts := make(map[int32]kmsg.MetadataResponseTopicPartition, len(t.Partitions))
		for _, p := range t.Partitions {
			if _, dup := parts[p.Partition]; dup || p.Partition < 0 {
				parts = nil
				break
			}
			parts[p.Partition] = p
		}
		m.topics[name] = parts
	}
	return m, nil
}

func (m *franzMetadata) Close() error { return nil }
func (m *franzMetadata) Nodes() []BrokerNode {
	nodes := make([]BrokerNode, 0, len(m.nodes))
	for _, id := range slices.Sorted(maps.Keys(m.nodes)) {
		nodes = append(nodes, m.nodes[id])
	}
	return nodes
}
func (m *franzMetadata) MetadataControllerID() (int32, error) {
	if _, ok := m.nodes[m.controller]; !ok {
		return -1, errKafkaControllerUnavailable
	}
	return m.controller, nil
}

// Metadata сообщает Cluster ID, но не состав кворума KRaft.
func (m *franzMetadata) Quorum(ctx context.Context) (string, *controllerQuorumSnapshot) {
	if ctx.Err() != nil {
		return "", nil
	}
	return m.cluster, m.readQuorum(ctx)
}
func (m *franzMetadata) Topics() ([]string, error) {
	names := slices.Sorted(maps.Keys(m.topics))
	if m.incomplete {
		return names, errKafkaMetadataIncomplete
	}
	return names, nil
}
func (m *franzMetadata) Partitions(topic string) ([]int32, error) {
	parts := m.topics[topic]
	if parts == nil {
		return nil, errKafkaMetadataIncomplete
	}
	return slices.Sorted(maps.Keys(parts)), nil
}
func (m *franzMetadata) partition(topic string, id int32) (kmsg.MetadataResponseTopicPartition, error) {
	p, ok := m.topics[topic][id]
	if !ok || p.ErrorCode != 0 && p.ErrorCode != kerr.LeaderNotAvailable.Code {
		return p, errKafkaMetadataIncomplete
	}
	return p, nil
}
func (m *franzMetadata) LeaderNode(topic string, id int32) (*BrokerNode, error) {
	p, err := m.partition(topic, id)
	if err != nil {
		return nil, err
	}
	if p.Leader == -1 || p.ErrorCode == kerr.LeaderNotAvailable.Code {
		return nil, errKafkaLeaderUnavailable
	}
	node, ok := m.nodes[p.Leader]
	if !ok {
		return nil, errKafkaMetadataIncomplete
	}
	return &node, nil
}
func (m *franzMetadata) Replicas(topic string, id int32) ([]int32, error) {
	p, err := m.partition(topic, id)
	if err != nil || len(p.Replicas) == 0 {
		return nil, errKafkaMetadataIncomplete
	}
	return slices.Clone(p.Replicas), nil
}
func (m *franzMetadata) InSyncReplicas(topic string, id int32) ([]int32, error) {
	p, err := m.partition(topic, id)
	if err != nil || p.ISR == nil {
		return nil, errKafkaMetadataIncomplete
	}
	return slices.Clone(p.ISR), nil
}
