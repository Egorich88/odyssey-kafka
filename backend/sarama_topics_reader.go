package main

import "github.com/IBM/sarama"

type saramaTopicReader struct{ sarama.Client }

func (r saramaTopicReader) EndOffset(topic string, partition int32) (int64, error) {
	return r.GetOffset(topic, partition, sarama.OffsetNewest)
}
func (SaramaProvider) OpenTopics(profile string) (TopicReader, error) {
	config := kafkaConfigForProfile(profile)
	config.Version = sarama.V2_8_0_0
	client, err := sarama.NewClient(kafkaProfileBrokers(profile), config)
	if err != nil {
		return nil, err
	}
	return saramaTopicReader{client}, nil
}
