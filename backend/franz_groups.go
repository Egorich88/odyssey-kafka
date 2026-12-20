package main

import (
	"context"
	"errors"
	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kerr"
	"net"
	"sort"
	"strconv"
)

func (f *FranzProvider) OpenGroupMetrics(ctx context.Context, key string) (GroupMetrics, error) {
	o, _, err := f.OpenObservation(ctx, key, false)
	return o, err
}

type franzGroups struct{ t *franzTopics }

func (f *FranzProvider) OpenGroups(ctx context.Context, key string) (GroupReader, error) {
	t, err := f.openTopics(ctx, key)
	if err != nil {
		return nil, err
	}
	return franzGroups{t}, nil
}
func (g franzGroups) Close() { g.t.Close() }
func (g franzGroups) Names() (map[string]string, error) {
	return g.t.observation(g.t.ctx).ListConsumerGroups()
}
func (g franzGroups) Summary(name string) (ConsumerGroupSummary, error) {
	d, err := g.Details(name)
	return d.ConsumerGroupSummary, err
}
func (g franzGroups) Details(name string) (ConsumerGroupDetailsResponse, error) {
	var empty ConsumerGroupDetailsResponse
	t := g.t
	groups, err := t.entry.admin.DescribeGroups(t.ctx, name)
	if err != nil {
		return empty, err
	}
	d, ok := groups[name]
	if !ok || errors.Is(d.Err, kerr.GroupIDNotFound) {
		return empty, &consumerGroupNotFoundError{groupName: name}
	}
	if d.Err != nil {
		return empty, d.Err
	}
	offsets, err := t.observation(t.ctx).Offsets(name)
	if err != nil {
		return empty, err
	}
	out := franzGroupDetails(d, offsets, t.EndOffset)
	if err := t.ctx.Err(); err != nil {
		return empty, err
	}
	if err := t.valid(); err != nil {
		return empty, err
	}
	return out, nil
}
func franzGroupDetails(d kadm.DescribedGroup, offsets map[string]map[int32]int64, end func(string, int32) (int64, error)) ConsumerGroupDetailsResponse {
	out := ConsumerGroupDetailsResponse{ConsumerGroupSummary: ConsumerGroupSummary{Name: d.Group, State: normalizeConsumerGroupState(d.State), Protocol: d.Protocol, Members: len(d.Members), Topics: []string{}}, MembersDetail: []ConsumerGroupMemberResponse{}, Offsets: []ConsumerGroupOffsetResponse{}}
	if d.Coordinator.Host != "" {
		out.Coordinator = net.JoinHostPort(d.Coordinator.Host, strconv.Itoa(int(d.Coordinator.Port)))
	}
	for _, m := range d.Members {
		row := ConsumerGroupMemberResponse{ID: m.MemberID, ClientID: m.ClientID, Host: m.ClientHost, Partitions: []string{}}
		if a, ok := m.Assigned.AsConsumer(); ok && a != nil {
			for _, topic := range a.Topics {
				for _, id := range topic.Partitions {
					row.Partitions = append(row.Partitions, topic.Topic+"-"+itoa32(id))
				}
			}
			sort.Strings(row.Partitions)
		}
		out.MembersDetail = append(out.MembersDetail, row)
	}
	sort.Slice(out.MembersDetail, func(i, j int) bool { return out.MembersDetail[i].ID < out.MembersDetail[j].ID })
	for topic, parts := range offsets {
		out.Topics = append(out.Topics, topic)
		for id, current := range parts {
			latest, err := end(topic, id)
			if err != nil {
				latest = -1
			}
			var lag int64
			if current >= 0 && latest > current {
				lag = latest - current
			}
			out.Lag += lag
			out.Offsets = append(out.Offsets, ConsumerGroupOffsetResponse{Topic: topic, Partition: id, CurrentOffset: current, EndOffset: latest, Lag: lag})
		}
	}
	out.Partitions = len(out.Offsets)
	sort.Strings(out.Topics)
	sort.Slice(out.Offsets, func(i, j int) bool {
		a, b := out.Offsets[i], out.Offsets[j]
		if a.Topic == b.Topic {
			return a.Partition < b.Partition
		}
		return a.Topic < b.Topic
	})
	return out
}
