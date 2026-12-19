package main

import (
	"fmt"
	"github.com/IBM/sarama"
	"log"
	"slices"
)

// createAdminClient создаёт административный клиент Sarama для управления кластером.
func createAdminClient(bootstrap string) (sarama.ClusterAdmin, error) {
	config := kafkaConfigForProfile(bootstrap)
	return sarama.NewClusterAdmin(kafkaProfileBrokers(bootstrap), config)
}

var newTopicsAdminClient = createAdminClient

type saramaTopicAdmin struct{ sarama.ClusterAdmin }

func (SaramaProvider) OpenTopicAdmin(profile string) (TopicAdmin, error) {
	admin, err := newTopicsAdminClient(profile)
	if err != nil {
		return nil, err
	}
	return saramaTopicAdmin{admin}, nil
}
func (admin saramaTopicAdmin) List() ([]TopicMetadata, error) {
	topicsMap, err := admin.ListTopics()
	if err != nil {
		return nil, err
	}
	result := make([]TopicMetadata, 0, len(topicsMap))
	for name, metadata := range topicsMap {
		result = append(result, TopicMetadata{
			Name:              name,
			Partitions:        metadata.NumPartitions,
			ReplicationFactor: metadata.ReplicationFactor,
		})
	}
	return result, nil
}
func (admin saramaTopicAdmin) Create(req CreateTopicRequest) error {
	topicDetail := &sarama.TopicDetail{
		NumPartitions:     req.Partitions,
		ReplicationFactor: req.Replication,
	}
	if len(req.Configs) > 0 {
		configMap := make(map[string]*string)
		for key, value := range req.Configs {
			v := value
			configMap[key] = &v
		}
		topicDetail.ConfigEntries = configMap
	}

	return admin.CreateTopic(req.Topic, topicDetail, false)
}
func (admin saramaTopicAdmin) Detail(topic string) (*TopicDetailResponse, error) {
	metadata, err := admin.DescribeTopics([]string{topic})
	if err != nil {
		log.Printf("[getTopicDetailHandler] DescribeTopics error: %v", err)
		return nil, fmt.Errorf("Failed to describe topic: %w", err)
	}
	if len(metadata) == 0 {
		return nil, nil
	}

	topicMeta := metadata[0]
	if topicMeta.Err != sarama.ErrNoError {
		return nil, topicMeta.Err
	}

	partitions := make([]PartitionInfo, 0, len(topicMeta.Partitions))
	for _, p := range topicMeta.Partitions {
		partitions = append(partitions, PartitionInfo{
			ID:       p.ID,
			Leader:   p.Leader,
			Replicas: p.Replicas,
			Isr:      p.Isr,
		})
	}

	replicationFactor := int16(1)
	if len(topicMeta.Partitions) > 0 {
		replicationFactor = int16(len(topicMeta.Partitions[0].Replicas))
	}

	configs := make(map[string]string)
	cfgResource := sarama.ConfigResource{Type: sarama.TopicResource, Name: topic}
	resp, err := admin.DescribeConfig(cfgResource)
	if err != nil {
		log.Printf("[getTopicDetailHandler] DescribeConfig error for topic %s: %v", topic, err)
	} else {
		for _, entry := range resp {
			configs[entry.Name] = entry.Value
		}
		log.Printf("[getTopicDetailHandler] Loaded %d config entries for topic %s", len(configs), topic)
	}

	response := TopicDetailResponse{
		Name:              topic,
		Partitions:        partitions,
		ReplicationFactor: replicationFactor,
		Configs:           configs,
	}
	return &response, nil
}
func (admin saramaTopicAdmin) UpdateConfig(topic string, configs map[string]*string) error {
	return admin.AlterConfig(sarama.TopicResource, topic, configs, false)
}

func (SaramaProvider) TopicReplication(profile string) (map[string]int16, error) {
	admin, err := createAdminClient(profile)
	if err != nil {
		return nil, err
	}
	defer admin.Close()

	topicsMap, err := admin.ListTopics()
	if err != nil {
		return nil, err
	}
	result := make(map[string]int16)
	for name, metadata := range topicsMap {
		result[name] = metadata.ReplicationFactor
	}
	return result, nil
}
func (SaramaProvider) TopicConfigs(profile string) (map[string]map[string]string, error) {
	_, revision := kafkaAuthProfileSnapshot(profile)
	return topicConfigSnapshots.get(profile, "", revision, nil)
}

func (SaramaProvider) LoadTopicConfigs(profile string, names []string) ([]string, map[string]map[string]string, error) {
	admin, err := createAdminClient(profile)
	if err != nil {
		return nil, nil, err
	}
	defer admin.Close()

	if names == nil {
		topics, listErr := admin.ListTopics()
		if listErr != nil {
			return nil, nil, listErr
		}
		for topic := range topics {
			names = append(names, topic)
		}
	}
	slices.Sort(names)
	result := make(map[string]map[string]string)
	for start := 0; start < len(names); start += 100 {
		end := min(start+100, len(names))
		resources := make([]*sarama.ConfigResource, 0, end-start)
		for _, topic := range names[start:end] {
			resources = append(resources, &sarama.ConfigResource{Type: sarama.TopicResource, Name: topic})
		}
		responses, describeErr := admin.DescribeConfigs(resources, sarama.DescribeConfigsOptions{})
		if describeErr != nil {
			return names, result, describeErr
		}
		for _, response := range responses {
			if response == nil || response.ErrorCode != 0 {
				continue
			}
			cfgMap := make(map[string]string)
			for _, entry := range response.Configs {
				if !entry.Sensitive {
					cfgMap[entry.Name] = entry.Value
				}
			}
			if len(cfgMap) > 0 {
				result[response.Name] = cfgMap
			}
		}
	}
	return names, result, nil
}
