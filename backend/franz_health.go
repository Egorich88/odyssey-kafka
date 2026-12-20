package main

import (
	"context"
	"github.com/twmb/franz-go/pkg/kmsg"
	"slices"
	"sync"
	"time"
)

func (m *franzMetadata) valid() error { return m.manager.confirm(m.key, m.entry, m.cluster) }

func (m *franzMetadata) readQuorum(parent context.Context) *controllerQuorumSnapshot {
	if m.entry == nil || m.valid() != nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	q := overviewControllerQuorum.get(ctx, "franz\x00"+m.key+"\x00"+m.cluster, func() (*controllerQuorumSnapshot, error) {
		req := kmsg.NewPtrDescribeQuorumRequest()
		req.Topics = []kmsg.DescribeQuorumRequestTopic{{Topic: "__cluster_metadata", Partitions: []kmsg.DescribeQuorumRequestTopicPartition{{Partition: 0}}}}
		for _, n := range m.Nodes() {
			if ctx.Err() != nil {
				break
			}
			probe, stop := context.WithTimeout(ctx, 1500*time.Millisecond)
			resp, err := req.RequestWith(probe, m.entry.client.Broker(int(n.ID)))
			stop()
			if err == nil {
				if q := decodeFranzQuorum(m.cluster, resp); q != nil {
					return q, nil
				}
			}
		}
		return nil, errControllerQuorum
	})
	if ctx.Err() != nil || m.valid() != nil {
		return nil
	}
	return q
}

func decodeFranzQuorum(cluster string, r *kmsg.DescribeQuorumResponse) *controllerQuorumSnapshot {
	if r == nil || r.ErrorCode != 0 || len(r.Topics) != 1 {
		return nil
	}
	t := r.Topics[0]
	if t.Topic != "__cluster_metadata" || len(t.Partitions) != 1 {
		return nil
	}
	p := t.Partitions[0]
	if p.Partition != 0 || p.ErrorCode != 0 {
		return nil
	}
	q := &controllerQuorumSnapshot{ClusterID: cluster, LeaderID: p.LeaderID, Epoch: p.LeaderEpoch, Source: "describe_quorum"}
	for _, v := range p.CurrentVoters {
		q.VoterIDs = append(q.VoterIDs, v.ReplicaID)
	}
	if q.role(cluster, p.LeaderID) != "active" {
		return nil
	}
	for _, o := range p.Observers {
		if o.ReplicaID < 0 || slices.Contains(q.VoterIDs, o.ReplicaID) || slices.Contains(q.ObserverIDs, o.ReplicaID) {
			return nil
		}
		q.ObserverIDs = append(q.ObserverIDs, o.ReplicaID)
	}
	return q
}

type franzObservation struct {
	*franzMetadata
	ctx context.Context
}

func (m *franzMetadata) observation(ctx context.Context) BrokerObservation {
	return &franzObservation{m, ctx}
}

func (f *FranzProvider) OpenObservation(ctx context.Context, key string, health bool) (BrokerObservation, uint64, error) {
	md, rev, err := f.OpenMetadata(ctx, key, health)
	if err != nil {
		return nil, rev, err
	}
	return md.(*franzMetadata).observation(ctx), rev, nil
}

var franzProbeSlots = make(chan struct{}, brokerDiskParallelism)

func probeFranzNodes(ctx context.Context, nodes []BrokerNode, probe func(context.Context, brokerEndpoint)) {
	var wg sync.WaitGroup
	defer wg.Wait()
	for _, n := range nodes {
		if ctx.Err() != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case franzProbeSlots <- struct{}{}:
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-franzProbeSlots }()
			one, stop := context.WithTimeout(ctx, 2*time.Second)
			defer stop()
			probe(one, brokerEndpoint{n.ID, n.Address})
		}()
	}
}
func (o *franzObservation) Groups() (map[string]string, map[brokerEndpoint]brokerStatus, error) {
	ctx, cancel := context.WithTimeout(o.ctx, kafkaConnectTimeout)
	defer cancel()
	statuses := map[brokerEndpoint]brokerStatus{}
	groups := map[string]string{}
	nodes := o.Nodes()
	for _, n := range nodes {
		statuses[brokerEndpoint{n.ID, n.Address}] = brokerUnknown
	}
	var mu sync.Mutex
	probeFranzNodes(ctx, nodes, func(one context.Context, n brokerEndpoint) {
		resp, err := kmsg.NewPtrListGroupsRequest().RequestWith(one, o.entry.client.Broker(int(n.id)))
		mu.Lock()
		defer mu.Unlock()
		status := brokerProbeStatus(resp != nil && resp.ErrorCode == 0, err)
		statuses[n] = status
		if status == brokerOnline {
			for _, g := range resp.Groups {
				groups[g.Group] = g.ProtocolType
			}
		}
	})
	if err := o.valid(); err != nil {
		return nil, nil, err
	}
	if err := ctx.Err(); err != nil {
		return groups, statuses, err
	}
	for _, s := range statuses {
		if s != brokerOnline {
			return groups, statuses, errKafkaMetadataIncomplete
		}
	}
	return groups, statuses, nil
}
func (o *franzObservation) ListConsumerGroups() (map[string]string, error) {
	g, _, e := o.Groups()
	return g, e
}
func (o *franzObservation) Measurement(name string) (*groupMeasurement, error) {
	ctx, cancel := context.WithTimeout(o.ctx, kafkaConnectTimeout)
	defer cancel()
	groups, err := o.entry.admin.DescribeGroups(ctx, name)
	if err != nil {
		return nil, err
	}
	g, ok := groups[name]
	if !ok || g.Err != nil {
		return nil, errKafkaMetadataIncomplete
	}
	if err := o.valid(); err != nil {
		return nil, err
	}
	return &groupMeasurement{State: g.State, Members: len(g.Members)}, nil
}
func (o *franzObservation) Offsets(name string) (map[string]map[int32]int64, error) {
	ctx, cancel := context.WithTimeout(o.ctx, kafkaConnectTimeout)
	defer cancel()
	offsets, err := o.entry.admin.FetchOffsets(ctx, name)
	if err != nil {
		return nil, err
	}
	result := map[string]map[int32]int64{}
	for topic, parts := range offsets {
		result[topic] = map[int32]int64{}
		for id, p := range parts {
			if p.Err != nil {
				return nil, errKafkaMetadataIncomplete
			}
			result[topic][id] = p.At
		}
	}
	if err := o.valid(); err != nil {
		return nil, err
	}
	return result, nil
}

func franzDisk(resp *kmsg.DescribeLogDirsResponse) (brokerDiskUsage, bool) {
	if resp == nil || resp.Version < 4 || resp.ErrorCode != 0 {
		return brokerDiskUsage{}, false
	}
	var dirs []kafkaLogDir
	for _, d := range resp.Dirs {
		dirs = append(dirs, kafkaLogDir{d.TotalBytes, d.UsableBytes, d.ErrorCode != 0})
	}
	return mostUsedLogDir(dirs)
}
func (o *franzObservation) RefreshDisk(profile brokerDiskProfile, statuses map[brokerEndpoint]brokerStatus) <-chan struct{} {
	if profile.bootstrap != o.key || profile.revision != o.entry.revision || o.ctx.Err() != nil || o.valid() != nil {
		return nil
	}
	var nodes []BrokerNode
	for _, n := range o.Nodes() {
		if statuses[brokerEndpoint{n.ID, n.Address}] == brokerOnline {
			nodes = append(nodes, n)
		}
	}
	if len(nodes) == 0 {
		return nil
	}
	return overviewBrokerDisks.startRefresh(profile, func() map[brokerEndpoint]brokerDiskUsage {
		// Снимком владеет кэш, завершение HTTP-запроса не прерывает общий опрос.
		ctx, cancel := context.WithTimeout(context.Background(), kafkaConnectTimeout)
		defer cancel()
		result := map[brokerEndpoint]brokerDiskUsage{}
		var mu sync.Mutex
		probeFranzNodes(ctx, nodes, func(one context.Context, n brokerEndpoint) {
			req := kmsg.NewPtrDescribeLogDirsRequest()
			req.Topics = []kmsg.DescribeLogDirsRequestTopic{{Partitions: []int32{}}}
			resp, err := req.RequestWith(one, o.entry.client.Broker(int(n.id)))
			if err != nil {
				return
			}
			if disk, ok := franzDisk(resp); ok {
				mu.Lock()
				result[n] = disk
				mu.Unlock()
			}
		})
		if o.valid() != nil {
			return nil
		}
		return result
	})
}

func (f *FranzProvider) LoadTopicConfigs(parent context.Context, key string, names []string) ([]string, map[string]map[string]string, error) {
	ctx, cancel := context.WithTimeout(parent, kafkaReadTimeout)
	defer cancel()
	if ctx.Err() != nil {
		return nil, nil, ctx.Err()
	}
	e, err := f.clients.acquire(key)
	if err != nil {
		return nil, nil, err
	}
	f.clients.mu.Lock()
	id := e.cluster
	f.clients.mu.Unlock()
	if names == nil || id == "" {
		md, _, err := f.OpenMetadata(ctx, key, false)
		if err != nil {
			return nil, nil, err
		}
		id = md.(*franzMetadata).cluster
		if names == nil {
			names, err = md.Topics()
			if err != nil {
				return nil, nil, err
			}
		}
	}
	result := map[string]map[string]string{}
	for batch := range slices.Chunk(names, 100) {
		rows, err := e.admin.DescribeTopicConfigs(ctx, batch...)
		if err != nil {
			return names, result, err
		}
		for _, row := range rows {
			if row.Err != nil {
				continue
			}
			values := map[string]string{}
			for _, v := range row.Configs {
				if !v.Sensitive && v.Value != nil {
					values[v.Key] = *v.Value
				}
			}
			result[row.Name] = values
		}
	}
	if err := f.clients.confirm(key, e, id); err != nil {
		return nil, nil, err
	}
	return names, result, ctx.Err()
}
