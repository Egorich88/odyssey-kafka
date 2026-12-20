package main

import (
	"context"
	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kgo"
	"strings"
	"time"
)

func appendFranzRecord(out *MessagesResponse, r *kgo.Record, query string) {
	if query != "" && !strings.Contains(strings.ToLower(string(r.Key)), query) && !strings.Contains(strings.ToLower(string(r.Value)), query) {
		return
	}
	out.Messages = append(out.Messages, Message{Offset: r.Offset, Partition: r.Partition, Key: string(r.Key), Value: string(r.Value), Timestamp: r.Timestamp.Format(time.RFC3339)})
}

// Назначения принадлежат конкретному поиску. Общий клиент не должен менять позицию
// другого запроса. Прямое чтение партиций без ConsumerGroup и AllowAutoTopicCreation.
func (f *FranzProvider) ReadMessages(ctx context.Context, key, topic string, partition int32, offset int64, limit int32, query string) (MessagesResponse, error) {
	out := MessagesResponse{Messages: []Message{}}
	t, err := f.openTopics(ctx, key)
	if err != nil {
		return out, err
	}
	defer t.Close()
	ids, err := t.Partitions(topic)
	if err != nil {
		return out, err
	}
	if partition != -1 {
		if _, err = t.partition(topic, partition); err != nil {
			return out, err
		}
		ids = []int32{partition}
	}
	starts, err := t.entry.admin.ListStartOffsets(t.ctx, topic)
	if err != nil && len(starts) == 0 {
		return out, errKafkaMetadataIncomplete
	}
	cfg, rev := f.clients.snapshot(key)
	if rev == 0 || rev != t.entry.revision {
		return out, errFranzStale
	}
	var reader *kgo.Client
	query = strings.ToLower(query)
	for _, id := range ids {
		if err := t.ctx.Err(); err != nil {
			return out, err
		}
		start, ok := starts[topic][id]
		end, e := t.EndOffset(topic, id)
		if !ok || start.Err != nil || start.Offset < 0 || e != nil || end < start.Offset {
			if partition != -1 {
				return out, errKafkaMetadataIncomplete
			}
			continue
		}
		from := start.Offset
		budget := time.Second
		if partition != -1 {
			from = max(from, offset)
			out.Total = int(end - start.Offset)
			budget = 3 * time.Second
		}
		if from >= end {
			continue
		}
		if reader == nil {
			reader, err = newFranzClient(cfg, f.clients.policy)
			if err != nil {
				return out, err
			}
			defer reader.Close()
			md, e := kadm.NewClient(reader).BrokerMetadata(kadm.WithAuthorizedOps(t.ctx))
			if e != nil {
				return out, errKafkaMetadataIncomplete
			}
			if md.Cluster != t.cluster {
				return out, errFranzCluster
			}
		}
		if err := t.valid(); err != nil {
			return out, err
		}
		reader.AddConsumePartitions(map[string]map[int32]kgo.Offset{topic: {id: kgo.NewOffset().At(from)}})
		one, cancel := context.WithTimeout(t.ctx, budget)
		scanned := 0
		for one.Err() == nil && from < end && len(out.Messages) < int(limit) {
			remaining := int(limit) - len(out.Messages)
			if partition != -1 {
				remaining = int(limit) - scanned
				if remaining <= 0 {
					break
				}
			}
			batch := reader.PollRecords(one, remaining)
			if len(batch.Errors()) > 0 {
				if partition != -1 && one.Err() == nil {
					cancel()
					return out, errKafkaMetadataIncomplete
				}
				break
			}
			for _, r := range batch.Records() {
				if r.Topic != topic || r.Partition != id || r.Offset < from {
					continue
				}
				from = r.Offset + 1
				if r.Offset >= end {
					break
				}
				scanned++
				appendFranzRecord(&out, r, query)
			}
		}
		cancel()
		reader.RemoveConsumePartitions(map[string][]int32{topic: {id}})
		if len(out.Messages) >= int(limit) {
			break
		}
	}
	if partition == -1 {
		out.Total = len(out.Messages)
	}
	if err := t.ctx.Err(); err != nil {
		return MessagesResponse{}, err
	}
	if err := t.valid(); err != nil {
		return MessagesResponse{}, err
	}
	return out, nil
}
