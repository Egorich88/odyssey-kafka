package main

import (
	"errors"
	"github.com/IBM/sarama"
)

func (SaramaProvider) MessagesTotal(bootstrap string) (DashboardMessagesTotalResponse, error) {
	config := kafkaConfigForProfile(bootstrap)
	config.Version = sarama.V2_8_0_0

	client, err := sarama.NewClient(kafkaProfileBrokers(bootstrap), config)
	if err != nil {
		return DashboardMessagesTotalResponse{}, err
	}
	defer client.Close()

	topics, err := client.Topics()
	if err != nil {
		return DashboardMessagesTotalResponse{}, err
	}

	var total int64
	for _, topic := range topics {
		partitions, err := client.Partitions(topic)
		if err != nil {
			continue
		}
		for _, p := range partitions {
			latest, err := client.GetOffset(topic, p, sarama.OffsetNewest)
			if err != nil {
				continue
			}
			total += latest
		}
	}

	return DashboardMessagesTotalResponse{Total: total}, nil
}
func (SaramaProvider) Overview(bootstrap string) (DashboardOverviewResponse, error) {
	config := kafkaConfigForProfile(bootstrap)
	config.Version = sarama.V2_8_0_0

	client, err := sarama.NewClient(kafkaProfileBrokers(bootstrap), config)
	if err != nil {
		return DashboardOverviewResponse{}, errors.New("Ошибка подключения к Kafka: " + err.Error())
	}
	defer client.Close()

	// Брокеры
	brokers := client.Brokers()

	// Контроллер
	controller, err := client.Controller()
	if err != nil {
		return DashboardOverviewResponse{}, errors.New("Не удалось получить контроллер кластера")
	}

	// Топики и партиции
	topics, err := client.Topics()
	if err != nil {
		return DashboardOverviewResponse{}, errors.New("Не удалось получить список топиков")
	}

	totalPartitions := 0
	underReplicated := 0

	for _, topic := range topics {
		partitions, err := client.Partitions(topic)
		if err != nil {
			continue
		}
		totalPartitions += len(partitions)

		for _, partitionID := range partitions {
			replicas, err := client.Replicas(topic, partitionID)
			if err != nil {
				continue
			}
			isr, err := client.InSyncReplicas(topic, partitionID)
			if err != nil {
				continue
			}
			// Если размер ISR меньше количества реплик, партиция недореплицирована
			if len(isr) < len(replicas) {
				underReplicated++
			}
		}
	}

	// Consumer-группы
	groupCount := 0
	admin, groupErr := sarama.NewClusterAdminFromClient(client)
	if groupErr == nil {
		var groups map[string]string
		groups, groupErr = admin.ListConsumerGroups()
		groupCount = len(groups)
	}

	response := DashboardOverviewResponse{
		Brokers:               len(brokers),
		Topics:                len(topics),
		Partitions:            totalPartitions,
		ConsumerGroups:        groupCount,
		ConsumerGroupsPartial: groupErr != nil,
		ControllerID:          controller.ID(),
		UnderReplicated:       underReplicated,
	}

	return response, nil
}
func (SaramaProvider) Brokers(bootstrap string) (DashboardBrokersResponse, error) {
	config := kafkaConfigForProfile(bootstrap)
	config.Version = sarama.V2_8_0_0

	client, err := sarama.NewClient(kafkaProfileBrokers(bootstrap), config)
	if err != nil {
		return DashboardBrokersResponse{}, errors.New("Ошибка подключения к Kafka: " + err.Error())
	}
	defer client.Close()

	controller, err := client.Controller()
	if err != nil {
		return DashboardBrokersResponse{}, errors.New("Не удалось определить контроллер кластера")
	}

	result := make([]DashboardBroker, 0, len(client.Brokers()))
	for _, broker := range client.Brokers() {
		result = append(result, DashboardBroker{
			ID:         broker.ID(),
			Address:    broker.Addr(),
			Controller: broker.ID() == controller.ID(),
		})
	}

	return DashboardBrokersResponse{Brokers: result}, nil
}
func (SaramaProvider) ConsumerGroups(bootstrap string) (DashboardConsumerGroupsResponse, error) {
	admin, err := createAdminClient(bootstrap)
	if err != nil {
		return DashboardConsumerGroupsResponse{}, errors.New("Ошибка подключения к Kafka: " + err.Error())
	}
	defer admin.Close()

	result, err := listDashboardConsumerGroups(admin)
	if err != nil {
		return DashboardConsumerGroupsResponse{}, errors.New("Не удалось получить список групп потребителей Kafka")
	}
	return result, nil
}
func (SaramaProvider) Partitions(bootstrap string) (DashboardPartitionsResponse, error) {
	config := kafkaConfigForProfile(bootstrap)
	config.Version = sarama.V2_8_0_0

	client, err := sarama.NewClient(kafkaProfileBrokers(bootstrap), config)
	if err != nil {
		return DashboardPartitionsResponse{}, errors.New("Ошибка подключения к Kafka: " + err.Error())
	}
	defer client.Close()

	topics, err := client.Topics()
	if err != nil {
		return DashboardPartitionsResponse{}, errors.New("Не удалось получить список топиков")
	}

	totalPartitions := 0
	for _, topic := range topics {
		partitions, err := client.Partitions(topic)
		if err != nil {
			continue
		}
		totalPartitions += len(partitions)
	}

	return DashboardPartitionsResponse{Total: totalPartitions}, nil
}

type dashboardGroupLister interface {
	ListConsumerGroups() (map[string]string, error)
	DescribeConsumerGroups([]string) ([]*sarama.GroupDescription, error)
}

func listDashboardConsumerGroups(admin dashboardGroupLister) (DashboardConsumerGroupsResponse, error) {
	groupsMap, err := admin.ListConsumerGroups()
	if err != nil && len(groupsMap) == 0 {
		return DashboardConsumerGroupsResponse{}, err
	}
	groupNames := make([]string, 0, len(groupsMap))
	for name := range groupsMap {
		groupNames = append(groupNames, name)
	}
	result := DashboardConsumerGroupsResponse{
		Groups:  make([]DashboardConsumerGroup, 0, len(groupNames)),
		Partial: err != nil,
	}
	states := make(map[string]string, len(groupNames))
	// При частичном списке возвращаем известные группы без новых запросов к координаторам.
	if !result.Partial && len(groupNames) > 0 {
		descriptions, describeErr := admin.DescribeConsumerGroups(groupNames)
		result.Partial = describeErr != nil
		for _, group := range descriptions {
			if group != nil && group.Err == sarama.ErrNoError && group.State != "" {
				states[group.GroupId] = group.State
			}
		}
	}
	for _, name := range groupNames {
		state := states[name]
		if state == "" {
			state = "Unknown"
			result.Partial = true
		}
		result.Groups = append(result.Groups, DashboardConsumerGroup{Name: name, State: state})
	}
	return result, nil
}
