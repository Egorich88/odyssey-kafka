package main

import "github.com/IBM/sarama"

type saramaGroupMetrics struct{ sarama.ClusterAdmin }

func (SaramaProvider) OpenGroupMetrics(profile string) (GroupMetrics, error) {
	admin, err := createAdminClient(profile)
	if err != nil {
		return nil, err
	}
	return saramaGroupMetrics{admin}, nil
}
func (admin saramaGroupMetrics) Offsets(group string) (map[string]map[int32]int64, error) {
	response, err := admin.ListConsumerGroupOffsets(group, nil)
	if err != nil || response == nil {
		return nil, err
	}
	result := make(map[string]map[int32]int64, len(response.Blocks))
	for topic, blocks := range response.Blocks {
		offsets := make(map[int32]int64, len(blocks))
		for partition, block := range blocks {
			if block != nil {
				offsets[partition] = block.Offset
			}
		}
		result[topic] = offsets
	}
	return result, nil
}
func (admin saramaGroupMetrics) Measurement(group string) (*groupMeasurement, error) {
	groups, err := admin.DescribeConsumerGroups([]string{group})
	if err != nil || len(groups) == 0 || groups[0] == nil {
		return nil, err
	}
	return &groupMeasurement{groups[0].State, len(groups[0].Members)}, nil
}
