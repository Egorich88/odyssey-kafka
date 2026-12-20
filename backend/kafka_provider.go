package main

import "context"

// BrokersProvider проверяет доступность Kafka для выбранного профиля.
type BrokersProvider interface {
	CheckConnection(ctx context.Context, profile string, brokers []string) error
}
