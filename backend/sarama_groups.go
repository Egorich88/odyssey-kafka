package main

import (
	"fmt"
	"github.com/IBM/sarama"
	"sort"
)

// buildConsumerGroupSummary собирает сводные данные одной группы напрямую из Kafka.
func buildConsumerGroupSummary(client sarama.Client, admin sarama.ClusterAdmin, groupName string) (ConsumerGroupSummary, error) {
	descriptions, err := admin.DescribeConsumerGroups([]string{groupName})
	if err != nil {
		return ConsumerGroupSummary{}, err
	}
	if len(descriptions) == 0 || descriptions[0] == nil {
		return ConsumerGroupSummary{}, &consumerGroupNotFoundError{groupName: groupName}
	}

	description := descriptions[0]

	offsets, err := admin.ListConsumerGroupOffsets(groupName, nil)
	if err != nil {
		return ConsumerGroupSummary{}, err
	}

	topicsSet := make(map[string]struct{})
	partitions := 0
	var totalLag int64

	for topic, topicOffsets := range offsets.Blocks {
		topicsSet[topic] = struct{}{}
		partitions += len(topicOffsets)

		for partition, block := range topicOffsets {
			if block == nil || block.Offset < 0 {
				continue
			}
			latest, latestErr := client.GetOffset(topic, partition, sarama.OffsetNewest)
			if latestErr != nil {
				continue
			}
			lag := latest - block.Offset
			if lag > 0 {
				totalLag += lag
			}
		}
	}

	topics := make([]string, 0, len(topicsSet))
	for topic := range topicsSet {
		topics = append(topics, topic)
	}
	sort.Strings(topics)

	coordinator := ""
	if broker, coordinatorErr := client.Coordinator(groupName); coordinatorErr == nil && broker != nil {
		coordinator = broker.Addr()
	}

	return ConsumerGroupSummary{
		Name:        groupName,
		State:       normalizeConsumerGroupState(description.State),
		Lag:         totalLag,
		Members:     len(description.Members),
		Coordinator: coordinator,
		Topics:      topics,
		Partitions:  partitions,
		Protocol:    description.Protocol,
	}, nil
}

// buildConsumerGroupDetails добавляет участников и offsets к сводной информации.
func buildConsumerGroupDetails(client sarama.Client, admin sarama.ClusterAdmin, groupName string) (ConsumerGroupDetailsResponse, error) {
	summary, err := buildConsumerGroupSummary(client, admin, groupName)
	if err != nil {
		return ConsumerGroupDetailsResponse{}, err
	}

	descriptions, err := admin.DescribeConsumerGroups([]string{groupName})
	if err != nil || len(descriptions) == 0 || descriptions[0] == nil {
		if err != nil {
			return ConsumerGroupDetailsResponse{}, err
		}
		return ConsumerGroupDetailsResponse{}, &consumerGroupNotFoundError{groupName: groupName}
	}

	description := descriptions[0]
	members := make([]ConsumerGroupMemberResponse, 0, len(description.Members))

	for memberID, member := range description.Members {
		if member == nil {
			continue
		}

		partitions := make([]string, 0)
		if assignment, assignmentErr := member.GetMemberAssignment(); assignmentErr == nil && assignment != nil {
			for topic, topicPartitions := range assignment.Topics {
				for _, partition := range topicPartitions {
					partitions = append(partitions, topic+"-"+itoa32(partition))
				}
			}
			sort.Strings(partitions)
		}

		members = append(members, ConsumerGroupMemberResponse{
			ID:         memberID,
			ClientID:   member.ClientId,
			Host:       member.ClientHost,
			Partitions: partitions,
		})
	}

	sort.Slice(members, func(i, j int) bool {
		return members[i].ID < members[j].ID
	})

	offsetsResponse := make([]ConsumerGroupOffsetResponse, 0, summary.Partitions)
	offsets, err := admin.ListConsumerGroupOffsets(groupName, nil)
	if err != nil {
		return ConsumerGroupDetailsResponse{}, err
	}

	for topic, topicOffsets := range offsets.Blocks {
		for partition, block := range topicOffsets {
			if block == nil {
				continue
			}

			endOffset := int64(-1)
			if latest, latestErr := client.GetOffset(topic, partition, sarama.OffsetNewest); latestErr == nil {
				endOffset = latest
			}

			lag := int64(0)
			if block.Offset >= 0 && endOffset >= 0 && endOffset > block.Offset {
				lag = endOffset - block.Offset
			}

			offsetsResponse = append(offsetsResponse, ConsumerGroupOffsetResponse{
				Topic:         topic,
				Partition:     partition,
				CurrentOffset: block.Offset,
				EndOffset:     endOffset,
				Lag:           lag,
			})
		}
	}

	sort.Slice(offsetsResponse, func(i, j int) bool {
		if offsetsResponse[i].Topic == offsetsResponse[j].Topic {
			return offsetsResponse[i].Partition < offsetsResponse[j].Partition
		}
		return offsetsResponse[i].Topic < offsetsResponse[j].Topic
	})

	return ConsumerGroupDetailsResponse{
		ConsumerGroupSummary: summary,
		MembersDetail:        members,
		Offsets:              offsetsResponse,
	}, nil
}

func createKafkaClientForConsumerGroups(bootstrap string) (sarama.Client, error) {
	config := kafkaConfigForProfile(bootstrap)
	config.Version = sarama.V2_8_0_0
	return sarama.NewClient(kafkaProfileBrokers(bootstrap), config)
}

type saramaGroups struct {
	client sarama.Client
	admin  sarama.ClusterAdmin
}

func (SaramaProvider) OpenGroups(profile string) (GroupReader, error) {
	client, err := createKafkaClientForConsumerGroups(profile)
	if err != nil {
		return nil, fmt.Errorf("Ошибка подключения к Kafka: %w", err)
	}
	admin, err := createAdminClient(profile)
	if err != nil {
		client.Close()
		return nil, fmt.Errorf("Ошибка подключения к Admin Client: %w", err)
	}
	return saramaGroups{client, admin}, nil
}
func (g saramaGroups) Close()                            { g.admin.Close(); g.client.Close() }
func (g saramaGroups) Names() (map[string]string, error) { return g.admin.ListConsumerGroups() }
func (g saramaGroups) Summary(name string) (ConsumerGroupSummary, error) {
	return buildConsumerGroupSummary(g.client, g.admin, name)
}
func (g saramaGroups) Details(name string) (ConsumerGroupDetailsResponse, error) {
	return buildConsumerGroupDetails(g.client, g.admin, name)
}
