package main

import (
	"context"
	"maps"
	"slices"
)

func (f *FranzProvider) MessagesTotal(ctx context.Context, key string) (DashboardMessagesTotalResponse, error) {
	var out DashboardMessagesTotalResponse
	t, err := f.openTopics(ctx, key)
	if err != nil {
		return out, err
	}
	defer t.Close()
	names, err := t.Topics()
	if err != nil {
		return out, err
	}
	for _, name := range names {
		parts, err := t.Partitions(name)
		if err != nil {
			return out, err
		}
		for _, id := range parts {
			v, err := t.EndOffset(name, id)
			if err != nil {
				return out, err
			}
			out.Total += v
		}
	}
	return out, nil
}
func (t *franzTopics) partitionCounts() (int, int, error) {
	names, err := t.Topics()
	if err != nil {
		return 0, 0, err
	}
	total, urp := 0, 0
	for _, name := range names {
		ids, err := t.Partitions(name)
		if err != nil {
			return 0, 0, err
		}
		total += len(ids)
		for _, id := range ids {
			replicas, e := t.Replicas(name, id)
			isr, e2 := t.InSyncReplicas(name, id)
			if e != nil || e2 != nil {
				return 0, 0, errKafkaMetadataIncomplete
			}
			if len(isr) < len(replicas) {
				urp++
			}
		}
	}
	return total, urp, nil
}
func (f *FranzProvider) Partitions(ctx context.Context, key string) (DashboardPartitionsResponse, error) {
	t, err := f.openTopics(ctx, key)
	if err != nil {
		return DashboardPartitionsResponse{}, err
	}
	defer t.Close()
	total, _, err := t.partitionCounts()
	return DashboardPartitionsResponse{Total: total}, err
}
func (f *FranzProvider) Overview(ctx context.Context, key string) (DashboardOverviewResponse, error) {
	var out DashboardOverviewResponse
	t, err := f.openTopics(ctx, key)
	if err != nil {
		return out, err
	}
	defer t.Close()
	total, urp, err := t.partitionCounts()
	if err != nil {
		return out, err
	}
	_, q := t.Quorum(t.ctx)
	out.ControllerID = -1
	if q != nil {
		out.ControllerID = q.LeaderID
	}
	groups, groupErr := t.observation(t.ctx).ListConsumerGroups()
	out.Brokers = len(t.nodes)
	out.Topics = len(t.topics)
	out.Partitions = total
	out.UnderReplicated = urp
	out.ConsumerGroups = len(groups)
	out.ConsumerGroupsPartial = groupErr != nil
	if err := t.ctx.Err(); err != nil {
		return out, err
	}
	return out, t.valid()
}
func (f *FranzProvider) Brokers(ctx context.Context, key string) (DashboardBrokersResponse, error) {
	var out DashboardBrokersResponse
	t, err := f.openTopics(ctx, key)
	if err != nil {
		return out, err
	}
	defer t.Close()
	cluster, q := t.Quorum(t.ctx)
	for _, n := range t.Nodes() {
		out.Brokers = append(out.Brokers, DashboardBroker{ID: n.ID, Address: n.Address, Controller: q.role(cluster, n.ID) == "active"})
	}
	if err := t.ctx.Err(); err != nil {
		return out, err
	}
	return out, t.valid()
}
func (f *FranzProvider) ConsumerGroups(ctx context.Context, key string) (DashboardConsumerGroupsResponse, error) {
	out := DashboardConsumerGroupsResponse{Groups: []DashboardConsumerGroup{}}
	t, err := f.openTopics(ctx, key)
	if err != nil {
		return out, err
	}
	defer t.Close()
	groups, err := t.observation(t.ctx).ListConsumerGroups()
	if err != nil && len(groups) == 0 {
		return out, err
	}
	out.Partial = err != nil
	names := slices.Sorted(maps.Keys(groups))
	states := map[string]string{}
	if !out.Partial && len(names) > 0 {
		rows, err := t.entry.admin.DescribeGroups(t.ctx, names...)
		out.Partial = err != nil
		for n, g := range rows {
			if g.Err == nil {
				states[n] = g.State
			}
		}
	}
	for _, n := range names {
		state := states[n]
		if state == "" {
			out.Partial = true
			state = "Unknown"
		}
		out.Groups = append(out.Groups, DashboardConsumerGroup{Name: n, State: state})
	}
	if err := t.ctx.Err(); err != nil {
		return out, err
	}
	return out, t.valid()
}
