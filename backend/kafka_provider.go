package main

// BrokersProvider проверяет доступность Kafka для выбранного профиля.
type BrokersProvider interface {
	CheckConnection(profile string, brokers []string) error
}

var brokerProvider BrokersProvider = SaramaProvider{}
