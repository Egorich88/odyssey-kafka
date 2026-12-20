package main

import (
	"context"
	"errors"
)

type BrokerNode struct {
	ID            int32
	Address, Rack string
}

var errKafkaLeaderUnavailable = errors.New("Kafka leader unavailable")

var errKafkaControllerUnavailable = errors.New("Kafka controller unavailable")
var errKafkaMetadataIncomplete = errors.New("Kafka metadata incomplete")

type BrokerMetadata interface {
	Close() error
	Nodes() []BrokerNode
	// Поле controller_id из Metadata. В KRaft это может быть случайный живой брокер.
	// Для назначения ролей требуется отдельный снимок кворума.
	MetadataControllerID() (int32, error)
	Quorum(context.Context) (string, *controllerQuorumSnapshot)
	Topics() ([]string, error)
	Partitions(string) ([]int32, error)
	Replicas(string, int32) ([]int32, error)
	InSyncReplicas(string, int32) ([]int32, error)
	LeaderNode(string, int32) (*BrokerNode, error)
}
type BrokerMetadataProvider interface {
	OpenMetadata(ctx context.Context, profile string, healthTimeouts bool) (BrokerMetadata, uint64, error)
}

type BrokerObservation interface {
	GroupMetrics
	Groups() (map[string]string, map[brokerEndpoint]brokerStatus, error)
	RefreshDisk(brokerDiskProfile, map[brokerEndpoint]brokerStatus) <-chan struct{}
}
type BrokerObservationProvider interface {
	OpenObservation(context.Context, string, bool) (BrokerObservation, uint64, error)
}
