package main

import (
	"context"
	"errors"
	"github.com/twmb/franz-go/pkg/kerr"
	"github.com/twmb/franz-go/pkg/kmsg"
	"net"
	"slices"
	"sync/atomic"
	"testing"
	"time"
)

func metadataFixture(id int32) *kmsg.MetadataResponse {
	cluster, topic := "cluster-A", "topic"
	return &kmsg.MetadataResponse{ClusterID: &cluster, ControllerID: id, Brokers: []kmsg.MetadataResponseBroker{{NodeID: id, Host: "example.com", Port: 9092}}, Topics: []kmsg.MetadataResponseTopic{{Topic: &topic, Partitions: []kmsg.MetadataResponseTopicPartition{{Partition: 0, Leader: id, Replicas: []int32{id, 3}, ISR: []int32{id}}}}}}
}
func TestFranzPartialMetadata(t *testing.T) {
	r := metadataFixture(1)
	r.ControllerID = -1
	denied := "denied"
	r.Topics = append(r.Topics, kmsg.MetadataResponseTopic{Topic: &denied, ErrorCode: kerr.TopicAuthorizationFailed.Code})
	r.Topics[0].Partitions = append(r.Topics[0].Partitions,
		kmsg.MetadataResponseTopicPartition{Partition: 1, Leader: -1, Replicas: []int32{1}, ISR: []int32{}},
		kmsg.MetadataResponseTopicPartition{Partition: 2, Leader: 9},
		kmsg.MetadataResponseTopicPartition{Partition: 3, ErrorCode: kerr.RequestTimedOut.Code, Leader: -1})
	m, err := decodeFranzMetadata(r)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = m.MetadataControllerID(); !errors.Is(err, errKafkaControllerUnavailable) {
		t.Fatal(err)
	}
	if _, err = m.Partitions(denied); err == nil {
		t.Fatal("нет ошибки доступа")
	}
	if ids, e := m.Partitions("topic"); e != nil || len(ids) != 4 {
		t.Fatal(ids, e)
	}
	if _, err = m.LeaderNode("topic", 1); !errors.Is(err, errKafkaLeaderUnavailable) {
		t.Fatal(err)
	}
	for _, id := range []int32{2, 3, 4} {
		if _, e := m.LeaderNode("topic", id); !errors.Is(e, errKafkaMetadataIncomplete) {
			t.Fatal(id, e)
		}
	}
	if ids, e := m.InSyncReplicas("topic", 1); e != nil || len(ids) != 0 {
		t.Fatal(ids, e)
	}
	if _, e := m.InSyncReplicas("topic", 2); e == nil {
		t.Fatal("отсутствующий ISR принят за пустой")
	}
	ids, _ := m.Replicas("topic", 0)
	ids[0] = 42
	if ids, _ = m.Replicas("topic", 0); !slices.Equal(ids, []int32{1, 3}) {
		t.Fatal(ids)
	}
	r.ClusterID = nil
	if _, e := decodeFranzMetadata(r); e == nil {
		t.Fatal("нет Cluster ID")
	}
}
func TestFranzMetadataTopology(t *testing.T) {
	policy := franzTestPolicy(t)
	var seq atomic.Int32
	policy.dial = func(context.Context, string, string) (net.Conn, error) {
		a, b := net.Pipe()
		go serveFranzFixture(b, nil, metadataFixture(seq.Add(1)))
		return a, nil
	}
	f := &FranzProvider{newFranzClientManager(policy, func(string) (kafkaAuthConfig, uint64) { return kafkaAuthConfig{Bootstrap: "example.com:9092"}, 1 })}
	defer f.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	open := func() BrokerMetadata {
		m, rev, err := f.OpenMetadata(ctx, "p:1", true)
		if err != nil || rev != 1 {
			t.Fatal(rev, err)
		}
		return m
	}
	first := open()
	defer first.Close()
	stopped, stop := context.WithCancel(ctx)
	stop()
	if _, _, err := f.OpenMetadata(stopped, "p:1", false); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	second := open()
	defer second.Close()
	for i, m := range []BrokerMetadata{first, second} {
		id, err := m.MetadataControllerID()
		if err != nil || id != int32(i+1) {
			t.Fatal(id, err)
		}
		if leader, e := m.LeaderNode("topic", 0); e != nil || leader.ID != id {
			t.Fatal(leader, e)
		}
		if cluster, q := m.Quorum(ctx); cluster != "cluster-A" || q != nil {
			t.Fatal(cluster, q)
		}
	}
}

func TestFranzMetadataCancelDuringDial(t *testing.T) {
	policy := franzTestPolicy(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	policy.dial = func(c context.Context, _, _ string) (net.Conn, error) {
		cancel()
		<-c.Done()
		return nil, c.Err()
	}
	f := &FranzProvider{newFranzClientManager(policy, func(string) (kafkaAuthConfig, uint64) { return kafkaAuthConfig{Bootstrap: "example.com:9092"}, 1 })}
	defer f.Close()
	if md, _, err := f.OpenMetadata(ctx, "p:1", true); md != nil || !errors.Is(err, context.Canceled) {
		t.Fatal("отмена во время подключения", err)
	}
}
