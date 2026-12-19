package main

import (
	"fmt"
	"github.com/IBM/sarama"
	"log"
	"strings"
	"time"
)

func (SaramaProvider) ReadMessages(bootstrap, topic string, partition int32, offset int64, limit int32, searchQuery string) (MessagesResponse, error) {
	config := kafkaConfigForProfile(bootstrap)
	config.Version = sarama.V2_8_0_0
	config.Consumer.Return.Errors = true

	client, err := sarama.NewClient(kafkaProfileBrokers(bootstrap), config)
	if err != nil {
		log.Printf("Client error: %v", err)
		return MessagesResponse{}, fmt.Errorf("Failed to create client: "+"%w", err)
	}
	defer client.Close()

	consumer, err := sarama.NewConsumerFromClient(client)
	if err != nil {
		log.Printf("Consumer error: %v", err)
		return MessagesResponse{}, fmt.Errorf("Failed to create consumer: "+"%w", err)
	}
	defer consumer.Close()

	// Если выбрана конкретная партиция – получаем диапазоны оффсетов
	var earliestOffset, latestOffset int64
	if partition != -1 {
		earliestOffset, err = client.GetOffset(topic, partition, sarama.OffsetOldest)
		if err != nil {
			return MessagesResponse{}, fmt.Errorf("Failed to get earliest offset: "+"%w", err)
		}
		latestOffset, err = client.GetOffset(topic, partition, sarama.OffsetNewest)
		if err != nil {
			return MessagesResponse{}, fmt.Errorf("Failed to get latest offset: "+"%w", err)
		}
	}
	if offset < earliestOffset {
		offset = earliestOffset
	}

	messages := make([]Message, 0)

	// Если начальный оффсет достиг конца – возвращаем пустой результат
	if partition != -1 && offset >= latestOffset {
		total := int(latestOffset - earliestOffset)
		return MessagesResponse{Messages: messages, Total: total}, nil
	}

	// Получаем список партиций топика
	partitions, err := client.Partitions(topic)
	log.Printf("[Search] partitions of %s: %+v", topic, partitions)
	if err != nil {
		return MessagesResponse{}, fmt.Errorf("Failed to get partitions: "+"%w", err)
	}

	// Функция проверки, подходит ли сообщение под поиск (регистронезависимо)
	matchesSearch := func(msg *sarama.ConsumerMessage) bool {
		if searchQuery == "" {
			return true
		}
		query := strings.ToLower(searchQuery)
		keyMatch := strings.Contains(strings.ToLower(string(msg.Key)), query)
		valMatch := strings.Contains(strings.ToLower(string(msg.Value)), query)
		return keyMatch || valMatch
	}

	if partition == -1 {
		// Чтение из ВСЕХ партиций (последовательно)
		for _, p := range partitions {
			log.Printf("[Search] reading topic=%s partition=%d offset=%d", topic, p, offset)
			pc, err := consumer.ConsumePartition(topic, p, sarama.OffsetOldest)
			if err != nil {
				log.Printf("Partition %d error: %v", p, err)
				continue
			}
			timeout := time.After(1 * time.Second)
			done := false
			for !done {
				select {
				case msg := <-pc.Messages():
					log.Printf("[Search] msg partition=%d offset=%d", p, msg.Offset)
					if matchesSearch(msg) {
						messages = append(messages, Message{
							Offset:    msg.Offset,
							Key:       string(msg.Key),
							Value:     string(msg.Value),
							Timestamp: msg.Timestamp.Format(time.RFC3339),
							Partition: p,
						})
					}
					if len(messages) >= int(limit) {
						done = true
					}
				case <-timeout:
					done = true
				}
			}
			pc.Close()
			if len(messages) >= int(limit) {
				break
			}
		}
	} else {
		// Чтение из одной конкретной партиции, начиная с offset
		pc, err := consumer.ConsumePartition(topic, partition, offset)
		if err != nil {
			return MessagesResponse{}, fmt.Errorf("Failed to consume partition: "+"%w", err)
		}
		defer pc.Close()
		timeout := time.After(3 * time.Second)
		done := false
		for i := int32(0); i < limit && !done; i++ {
			select {
			case msg := <-pc.Messages():
				log.Printf("[Search] msg partition=%d offset=%d", partition, msg.Offset)
				if matchesSearch(msg) {
					messages = append(messages, Message{
						Offset:    msg.Offset,
						Key:       string(msg.Key),
						Value:     string(msg.Value),
						Timestamp: msg.Timestamp.Format(time.RFC3339),
						Partition: partition,
					})
				}
			case <-timeout:
				done = true
			}
		}
	}

	// Общее количество сообщений (для пагинации)
	total := len(messages)
	if partition != -1 {
		total = int(latestOffset - earliestOffset)
	}
	return MessagesResponse{Messages: messages, Total: total}, nil
}
