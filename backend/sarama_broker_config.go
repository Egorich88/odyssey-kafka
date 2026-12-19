package main

import (
	"github.com/IBM/sarama"
	"strconv"
)

func (SaramaProvider) BrokerConfig(profile string, id int64) (map[string]string, error) {
	admin, err := newTopicsAdminClient(profile)
	if err != nil {
		return nil, err
	}
	defer admin.Close()
	entries, err := admin.DescribeConfig(sarama.ConfigResource{
		Type: sarama.BrokerResource, Name: strconv.FormatInt(id, 10), ConfigNames: publicBrokerConfig,
	})
	if err != nil {
		return nil, err
	}
	return filterBrokerConfig(entries), nil
}
func filterBrokerConfig(entries []sarama.ConfigEntry) map[string]string {
	values := make(map[string]string)
	for _, entry := range entries {
		if entry.Sensitive {
			continue
		}
		for _, name := range publicBrokerConfig {
			if entry.Name == name {
				if _, err := strconv.ParseInt(entry.Value, 10, 64); err == nil {
					values[name] = entry.Value
				}
				break
			}
		}
	}
	return values
}
