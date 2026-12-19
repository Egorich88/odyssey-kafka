package main

import "strconv"

// effectiveMinISR принимает только подтверждённое Kafka значение конфигурации топика.
// DescribeConfigs уже учитывает наследование от конфигурации брокера.
func effectiveMinISR(configs map[string]string) (int, bool) {
	value, ok := configs["min.insync.replicas"]
	if !ok {
		return 0, false
	}
	minimum, err := strconv.Atoi(value)
	return minimum, err == nil && minimum > 0
}

func underMinISR(isrCount int, configs map[string]string) (bool, bool) {
	minimum, known := effectiveMinISR(configs)
	if !known {
		return false, false
	}
	return isrCount < minimum, true
}
