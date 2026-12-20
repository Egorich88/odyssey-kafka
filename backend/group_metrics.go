package main

import "context"

type groupMeasurement struct {
	State   string
	Members int
}
type GroupMetrics interface {
	Close() error
	ListConsumerGroups() (map[string]string, error)
	Offsets(string) (map[string]map[int32]int64, error)
	Measurement(string) (*groupMeasurement, error)
}
type GroupMetricsProvider interface {
	OpenGroupMetrics(context.Context, string) (GroupMetrics, error)
}
