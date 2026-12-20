package main

import "context"

type EventMetadataProvider interface {
	ControllerAddress(context.Context, string) string
	TopicReplication(context.Context, string) (map[string]int16, error)
	TopicConfigs(context.Context, string) (map[string]map[string]string, error)
}
