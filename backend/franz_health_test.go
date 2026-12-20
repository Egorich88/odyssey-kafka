package main

import (
	"context"
	"github.com/twmb/franz-go/pkg/kmsg"
	"slices"
	"testing"
	"time"
)

func TestFranzQuorumChange(t *testing.T) {
	type state = kmsg.DescribeQuorumResponseTopicPartitionReplicaState
	r := &kmsg.DescribeQuorumResponse{Topics: []kmsg.DescribeQuorumResponseTopic{{Topic: "__cluster_metadata", Partitions: []kmsg.DescribeQuorumResponseTopicPartition{{LeaderID: 1, LeaderEpoch: 10, CurrentVoters: []state{{ReplicaID: 1}, {ReplicaID: 2}}, Observers: []state{{ReplicaID: 4}}}}}}}
	p := &r.Topics[0].Partitions[0]
	c := controllerQuorumCache{entries: map[string]*controllerQuorumEntry{}}
	read := func() *controllerQuorumSnapshot {
		if e := c.entries["profile"]; e != nil {
			e.at = time.Time{}
		}
		return c.get(t.Context(), "profile", func() (*controllerQuorumSnapshot, error) { return decodeFranzQuorum("cluster", r), nil })
	}
	if q := read(); q == nil || q.role("cluster", 1) != "active" || q.role("cluster", 2) != "standby" || !slices.Equal(q.ObserverIDs, []int32{4}) {
		t.Fatal(q)
	}
	p.LeaderID = 2
	if read() != nil {
		t.Fatal("смена без новой эпохи")
	}
	p.LeaderEpoch++
	if read().role("cluster", 2) != "active" {
		t.Fatal("новый лидер")
	}
	p.LeaderID = -1
	if read() != nil {
		t.Fatal("нет лидера")
	}
	p.LeaderID = 2
	p.ErrorCode = 1
	if read() != nil {
		t.Fatal("ошибка партиции")
	}
	r.Topics = nil
	if read() != nil {
		t.Fatal("неполный ответ")
	}
}
func TestFranzPartialProbe(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	probeFranzNodes(ctx, []BrokerNode{{ID: 1}}, func(context.Context, brokerEndpoint) { t.Error("после отмены") })
	brokers := []HealthBrokerInfo{{ID: 1}, {ID: 2}, {ID: 3}, {ID: 4}}
	on, off := applyBrokerStatuses(brokers, map[brokerEndpoint]brokerStatus{
		{id: 1}: brokerProbeStatus(true, nil), {id: 2}: brokerProbeStatus(false, context.DeadlineExceeded), {id: 3}: brokerProbeStatus(false, errKafkaConnectionRefused)})
	if on != 1 || off != 1 || brokers[1].BrokerStatus != brokerUnknown || brokers[3].BrokerStatus != brokerUnknown {
		t.Fatal(brokers)
	}
}
func TestFranzLogDirsPartial(t *testing.T) {
	r := &kmsg.DescribeLogDirsResponse{Version: 4, Dirs: []kmsg.DescribeLogDirsResponseDir{{TotalBytes: 4 << 30, UsableBytes: 1 << 30}, {TotalBytes: 8 << 30, ErrorCode: 1}}}
	if d, ok := franzDisk(r); !ok || d.usedGiB != 3 || d.totalGiB != 4 {
		t.Fatal(d)
	}
	r.Dirs[0].UsableBytes = -1
	if _, ok := franzDisk(r); ok {
		t.Fatal("неизвестная ёмкость")
	}
}
