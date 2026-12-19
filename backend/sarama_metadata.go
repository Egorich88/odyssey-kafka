package main

import (
	"context"
	"errors"
	"github.com/IBM/sarama"
	"sort"
	"time"
)

type saramaMetadata struct {
	sarama.Client
	profile string
}

func (SaramaProvider) OpenMetadata(profile string, healthTimeouts bool) (BrokerMetadata, uint64, error) {
	cfg, rev := kafkaConfigAndRevision(profile)
	cfg.Version = sarama.V2_8_0_0
	if healthTimeouts {
		cfg.Net.DialTimeout = 3 * time.Second
		cfg.Net.ReadTimeout = 2 * time.Second
		cfg.Net.WriteTimeout = 2 * time.Second
	}
	client, err := sarama.NewClient(kafkaProfileBrokers(profile), cfg)
	if err != nil {
		return nil, rev, err
	}
	return saramaMetadata{client, profile}, rev, nil
}
func nodeDTO(b *sarama.Broker) BrokerNode { return BrokerNode{b.ID(), b.Addr(), b.Rack()} }
func (m saramaMetadata) Nodes() []BrokerNode {
	brokers := m.Brokers()
	nodes := make([]BrokerNode, 0, len(brokers))
	for _, b := range brokers {
		nodes = append(nodes, nodeDTO(b))
	}
	return nodes
}
func (m saramaMetadata) Quorum(ctx context.Context) (string, *controllerQuorumSnapshot) {
	return loadControllerQuorum(ctx, m.Client, m.profile, m.Config())
}
func (m saramaMetadata) LeaderNode(topic string, p int32) (*BrokerNode, error) {
	b, err := m.Leader(topic, p)
	if errors.Is(err, sarama.ErrLeaderNotAvailable) {
		return nil, errKafkaLeaderUnavailable
	}
	if err != nil || b == nil {
		return nil, err
	}
	node := nodeDTO(b)
	return &node, nil
}

type saramaObservation struct {
	saramaGroupMetrics
	client sarama.Client
}

func (SaramaProvider) OpenObservation(profile string, disk bool) (BrokerObservation, uint64, error) {
	admin, client, rev, err := newBrokerStatusAdmin(profile, disk)
	if err != nil {
		return nil, rev, err
	}
	return saramaObservation{saramaGroupMetrics{admin}, client}, rev, nil
}
func (o saramaObservation) Groups() (map[string]string, map[brokerEndpoint]brokerStatus, error) {
	return listObservedGroups(o.client)
}
func (o saramaObservation) RefreshDisk(p brokerDiskProfile, s map[brokerEndpoint]brokerStatus) <-chan struct{} {
	return overviewBrokerDisks.refresh(p, o.client, s, o.Close)
}

func (SaramaProvider) ControllerAddress(profile string) string {
	config := kafkaConfigForProfile(profile)
	config.Version = sarama.V2_8_0_0
	client, err := sarama.NewClient(kafkaProfileBrokers(profile), config)
	if err != nil {
		return "controller"
	}
	defer client.Close()
	controller, err := client.Controller()
	if err != nil {
		return "controller"
	}
	return controller.Addr()
}

func loadControllerQuorum(ctx context.Context, client interface{ Brokers() []*sarama.Broker }, profile string, config *sarama.Config) (string, *controllerQuorumSnapshot) {
	// Контекст ограничивает также ожидание single-flight и общего слота.
	// GetMetadata использует сетевые таймауты принадлежащего HTTP-запросу клиента Sarama.
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	brokers := client.Brokers()
	if len(brokers) == 0 || ctx.Err() != nil {
		return "", nil
	}
	// Выбор транспортного брокера не участвует в назначении роли.
	sort.Slice(brokers, func(i, j int) bool { return brokers[i].ID() < brokers[j].ID() })
	broker := brokers[0]
	if err := broker.Open(config); err != nil && err != sarama.ErrAlreadyConnected {
		return "", nil
	}
	metadata, err := broker.GetMetadata(&sarama.MetadataRequest{Version: 3, Topics: []string{}})
	if err != nil || metadata == nil || metadata.ClusterID == nil || *metadata.ClusterID == "" || ctx.Err() != nil {
		return "", nil
	}
	clusterID := *metadata.ClusterID
	value := overviewControllerQuorum.get(ctx, profile+"\x00"+clusterID, func() (*controllerQuorumSnapshot, error) {
		return readControllerQuorum(ctx, broker.Addr(), clusterID, config)
	})
	if _, revision := kafkaAuthProfileSnapshot(profile); revision == 0 {
		return clusterID, nil
	}
	return clusterID, value
}
