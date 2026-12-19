package main

import (
	"fmt"
	"time"

	"github.com/IBM/sarama"
)

type SaramaProvider struct{}

func (SaramaProvider) CheckConnection(bootstrap string, brokers []string) error {
	config := kafkaConfigForProfile(bootstrap)
	config.Version = sarama.V2_8_0_0
	config.Net.DialTimeout = 5 * time.Second
	config.Net.ReadTimeout = 4 * time.Second
	config.Net.WriteTimeout = 4 * time.Second

	client, err := sarama.NewClient(brokers, config)
	if err != nil {
		return err
	}
	defer client.Close()

	// Проверяем реальный ответ Kafka, а не только успешное создание клиента.
	if _, err := client.Topics(); err != nil {
		return fmt.Errorf("Kafka не ответила на запрос списка топиков: %w", err)
	}

	return nil
}
