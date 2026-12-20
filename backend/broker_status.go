package main

type brokerStatus string

const (
	brokerUnknown brokerStatus = "unknown"
	brokerOnline  brokerStatus = "online"
	brokerOffline brokerStatus = "offline"
)

type brokerEndpoint struct {
	id      int32
	address string
}

func applyBrokerStatuses(brokers []HealthBrokerInfo, statuses map[brokerEndpoint]brokerStatus) (online, offline int) {
	for i := range brokers {
		broker := &brokers[i]
		status := statuses[brokerEndpoint{broker.ID, broker.Address}]
		if status == "" {
			status = brokerUnknown
		}
		broker.BrokerStatus = status
		broker.Online = status == brokerOnline
		switch status {
		case brokerOnline:
			online++
		case brokerOffline:
			offline++
		}
	}
	return online, offline
}

func brokerProbeStatus(ok bool, err error) brokerStatus {
	if err == nil && ok {
		return brokerOnline
	}
	if classifyKafkaError(err) == kafkaRefused {
		return brokerOffline
	}
	return brokerUnknown
}
