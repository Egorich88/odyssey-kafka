package main

import (
	"context"
	"crypto/tls"
	"errors"
	"slices"
	"strconv"

	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kerr"
	"github.com/twmb/franz-go/pkg/kmsg"
)

func (f *FranzProvider) ValidateProfile(c kafkaAuthConfig) error {
	_, _, err := franzAuth(c)
	return err
}
func (f *FranzProvider) TLSConfig(key string) *tls.Config {
	c, rev := f.clients.snapshot(key)
	if rev != 0 {
		if cfg, _, err := franzAuth(c); err == nil && cfg != nil {
			return cfg.Clone()
		}
	}
	return &tls.Config{MinVersion: tls.VersionTLS12}
}

type franzTopics struct {
	*franzMetadata
	provider *FranzProvider
	ctx      context.Context
	cancel   context.CancelFunc
	ends     map[string]kadm.ListedOffsets
}

func (f *FranzProvider) openTopics(parent context.Context, key string) (*franzTopics, error) {
	ctx, cancel := context.WithTimeout(parent, kafkaReadTimeout)
	md, _, err := f.OpenMetadata(ctx, key, false)
	if err != nil {
		cancel()
		return nil, err
	}
	return &franzTopics{franzMetadata: md.(*franzMetadata), provider: f, ctx: ctx, cancel: cancel, ends: make(map[string]kadm.ListedOffsets)}, nil
}
func (f *FranzProvider) OpenTopics(ctx context.Context, key string) (TopicReader, error) {
	return f.openTopics(ctx, key)
}
func (f *FranzProvider) OpenTopicAdmin(ctx context.Context, key string) (TopicAdmin, error) {
	return f.openTopics(ctx, key)
}
func (t *franzTopics) Close() error { t.cancel(); return nil }
func (t *franzTopics) RefreshMetadata(_ ...string) error {
	md, _, err := t.provider.OpenMetadata(t.ctx, t.key, false)
	if err != nil {
		return err
	}
	t.franzMetadata = md.(*franzMetadata)
	clear(t.ends)
	return nil
}
func (t *franzTopics) EndOffset(name string, id int32) (int64, error) {
	if err := t.ctx.Err(); err != nil {
		return 0, err
	}
	if _, err := t.partition(name, id); err != nil {
		return 0, err
	}
	offsets, ok := t.ends[name]
	if !ok {
		var err error
		offsets, err = t.entry.admin.ListEndOffsets(t.ctx, name)
		if err != nil && len(offsets) == 0 {
			return 0, err
		}
		t.ends[name] = offsets
	}
	if err := t.valid(); err != nil {
		return 0, err
	}
	p, ok := offsets[name][id]
	if !ok || p.Err != nil || p.Offset < 0 {
		return 0, errKafkaMetadataIncomplete
	}
	return p.Offset, nil
}
func (t *franzTopics) List() ([]TopicMetadata, error) {
	names, err := t.Topics()
	if err != nil {
		return nil, err
	}
	result := make([]TopicMetadata, 0, len(names))
	for _, name := range names {
		parts, err := t.Partitions(name)
		if err != nil || len(parts) == 0 {
			return nil, errKafkaMetadataIncomplete
		}
		replicas, err := t.Replicas(name, parts[0])
		if err != nil {
			return nil, err
		}
		result = append(result, TopicMetadata{Name: name, Partitions: int32(len(parts)), ReplicationFactor: int16(len(replicas))})
	}
	return result, nil
}
func (t *franzTopics) Detail(name string) (*TopicDetailResponse, error) {
	if _, ok := t.topics[name]; !ok {
		return nil, kerr.UnknownTopicOrPartition
	}
	ids, err := t.Partitions(name)
	if err != nil {
		return nil, err
	}
	out := &TopicDetailResponse{Name: name, Configs: map[string]string{}}
	for i, id := range ids {
		p, err := t.partition(name, id)
		if err != nil || len(p.Replicas) == 0 || p.ISR == nil {
			return nil, errKafkaMetadataIncomplete
		}
		if i == 0 {
			out.ReplicationFactor = int16(len(p.Replicas))
		}
		out.Partitions = append(out.Partitions, PartitionInfo{ID: id, Leader: p.Leader, Replicas: p.Replicas, Isr: p.ISR})
	}
	_, cfg, err := t.provider.LoadTopicConfigs(t.ctx, t.key, []string{name})
	if err == nil && cfg[name] != nil {
		out.Configs = cfg[name]
	}
	if err := t.ctx.Err(); err != nil {
		return nil, err
	}
	if err := t.valid(); err != nil {
		return nil, err
	}
	return out, nil
}
func (f *FranzProvider) TopicReplication(ctx context.Context, key string) (map[string]int16, error) {
	t, err := f.openTopics(ctx, key)
	if err != nil {
		return nil, err
	}
	defer t.Close()
	rows, err := t.List()
	if err != nil {
		return nil, err
	}
	out := make(map[string]int16, len(rows))
	for _, row := range rows {
		out[row.Name] = row.ReplicationFactor
	}
	return out, nil
}
func (f *FranzProvider) TopicConfigs(ctx context.Context, key string) (map[string]map[string]string, error) {
	_, rev := f.clients.snapshot(key)
	return topicConfigSnapshots.get(ctx, key, "", rev, nil)
}
func (f *FranzProvider) ControllerAddress(ctx context.Context, key string) string {
	md, _, err := f.OpenMetadata(ctx, key, false)
	if err != nil {
		return "controller"
	}
	defer md.Close()
	cluster, q := md.Quorum(ctx)
	for _, n := range md.Nodes() {
		if q.role(cluster, n.ID) == "active" {
			return n.Address
		}
	}
	return "controller"
}
func (f *FranzProvider) BrokerConfig(ctx context.Context, key string, id int64) (map[string]string, error) {
	t, err := f.openTopics(ctx, key)
	if err != nil {
		return nil, err
	}
	defer t.Close()
	if _, ok := t.nodes[int32(id)]; !ok {
		return nil, errKafkaMetadataIncomplete
	}
	name := strconv.FormatInt(id, 10)
	req := kmsg.NewPtrDescribeConfigsRequest()
	req.Resources = []kmsg.DescribeConfigsRequestResource{{ResourceType: kmsg.ConfigResourceTypeBroker, ResourceName: name, ConfigNames: publicBrokerConfig}}
	resp, err := req.RequestWith(t.ctx, t.entry.client.Broker(int(id)))
	if err != nil {
		return nil, err
	}
	if len(resp.Resources) != 1 {
		return nil, errKafkaMetadataIncomplete
	}
	row := resp.Resources[0]
	if row.ResourceType != kmsg.ConfigResourceTypeBroker || row.ResourceName != name || row.ErrorCode != 0 {
		return nil, errKafkaMetadataIncomplete
	}
	out := map[string]string{}
	for _, v := range row.Configs {
		if v.IsSensitive || v.Value == nil || !slices.Contains(publicBrokerConfig, v.Name) {
			continue
		}
		if _, err := strconv.ParseInt(*v.Value, 10, 64); err == nil {
			out[v.Name] = *v.Value
		}
	}
	if err := t.valid(); err != nil {
		return nil, err
	}
	return out, nil
}

var errFranzWriteUnknown = errors.New("результат операции Kafka неизвестен, проверьте состояние топика")

// В KRaft это адрес пересылки запроса. Для роли контроллера используется DescribeQuorum.
// Broker.Request отправляет запрос однократно, даже при потере ответа.
func (t *franzTopics) write(name string, req kmsg.Request) error {
	if err := t.ctx.Err(); err != nil {
		return err
	}
	if err := t.valid(); err != nil {
		return err
	}
	id, err := t.MetadataControllerID()
	if err != nil {
		return err
	}
	return writeTopicOnce(t.ctx, t.entry.client.Broker(int(id)), name, req)
}
func writeTopicOnce(ctx context.Context, broker kmsg.Requestor, name string, req kmsg.Request) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	resp, err := broker.Request(ctx, req)
	if err != nil {
		return errFranzWriteUnknown
	}
	switch r := resp.(type) {
	case *kmsg.CreateTopicsResponse:
		if req.Key() == r.Key() && len(r.Topics) == 1 && r.Topics[0].Topic == name {
			return kerr.ErrorForCode(r.Topics[0].ErrorCode)
		}
	case *kmsg.DeleteTopicsResponse:
		if req.Key() == r.Key() && len(r.Topics) == 1 && r.Topics[0].Topic != nil && *r.Topics[0].Topic == name {
			return kerr.ErrorForCode(r.Topics[0].ErrorCode)
		}
	case *kmsg.AlterConfigsResponse:
		if req.Key() == r.Key() && len(r.Resources) == 1 && r.Resources[0].ResourceType == kmsg.ConfigResourceTypeTopic && r.Resources[0].ResourceName == name {
			return kerr.ErrorForCode(r.Resources[0].ErrorCode)
		}
	}
	return errFranzWriteUnknown
}
func (t *franzTopics) Create(in CreateTopicRequest) error {
	req := kmsg.NewPtrCreateTopicsRequest()
	topic := kmsg.CreateTopicsRequestTopic{Topic: in.Topic, NumPartitions: in.Partitions, ReplicationFactor: in.Replication}
	for k, v := range in.Configs {
		topic.Configs = append(topic.Configs, kmsg.CreateTopicsRequestTopicConfig{Name: k, Value: &v})
	}
	req.Topics = []kmsg.CreateTopicsRequestTopic{topic}
	return t.write(in.Topic, req)
}
func (t *franzTopics) DeleteTopic(name string) error {
	req := kmsg.NewPtrDeleteTopicsRequest()
	req.TopicNames = []string{name}
	req.Topics = []kmsg.DeleteTopicsRequestTopic{{Topic: &name}}
	return t.write(name, req)
}
func (t *franzTopics) UpdateConfig(name string, configs map[string]*string) error {
	req := kmsg.NewPtrAlterConfigsRequest()
	row := kmsg.AlterConfigsRequestResource{ResourceType: kmsg.ConfigResourceTypeTopic, ResourceName: name}
	for k, v := range configs {
		row.Configs = append(row.Configs, kmsg.AlterConfigsRequestResourceConfig{Name: k, Value: v})
	}
	req.Resources = []kmsg.AlterConfigsRequestResource{row}
	return t.write(name, req)
}
