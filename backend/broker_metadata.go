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

type BrokerMetadata interface {
	Close() error
	Nodes() []BrokerNode
	Quorum(context.Context) (string, *controllerQuorumSnapshot)
	Topics() ([]string, error)
	Partitions(string) ([]int32, error)
	Replicas(string, int32) ([]int32, error)
	InSyncReplicas(string, int32) ([]int32, error)
	LeaderNode(string, int32) (*BrokerNode, error)
}
type BrokerMetadataProvider interface {
	OpenMetadata(profile string, healthTimeouts bool) (BrokerMetadata, uint64, error)
}

var brokerMetadataProvider BrokerMetadataProvider = SaramaProvider{}

type BrokerObservation interface {
	GroupMetrics
	Groups() (map[string]string, map[brokerEndpoint]brokerStatus, error)
	RefreshDisk(brokerDiskProfile, map[brokerEndpoint]brokerStatus) <-chan struct{}
}
type BrokerObservationProvider interface {
	OpenObservation(string, bool) (BrokerObservation, uint64, error)
}

var brokerObservationProvider BrokerObservationProvider = SaramaProvider{}
