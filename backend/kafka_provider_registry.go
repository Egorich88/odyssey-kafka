package main

// Реестр создаётся один раз до запуска HTTP и фоновых сборщиков.
// Каждый потребитель использует только свой узкий интерфейс.
// Успешный Open передаёт вызывающему владение сессией до Close.
// Исключение — RefreshDisk с непустым каналом передаёт сессию фоновой задаче.
type kafkaProviderRegistry struct {
	brokerConfigProvider      BrokerConfigProvider
	brokerMetadataProvider    BrokerMetadataProvider
	brokerObservationProvider BrokerObservationProvider
	brokerProvider            BrokersProvider
	dashboardProvider         DashboardProvider
	eventMetadata             EventMetadataProvider
	groupMetricsProvider      GroupMetricsProvider
	groupProvider             ConsumerGroupsProvider
	kafkaProfileValidator     KafkaProfileValidator
	messagesProvider          MessagesProvider
	profileTLS                ProfileTLSProvider
	topicAdministration       TopicAdminProvider
	topicConfigLoader         TopicConfigLoader
	topicReaders              TopicReaderProvider
}

var kafkaProviders kafkaProviderRegistry
