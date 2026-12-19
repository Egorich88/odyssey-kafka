package main

type EventMetadataProvider interface {
	ControllerAddress(string) string
	TopicReplication(string) (map[string]int16, error)
	TopicConfigs(string) (map[string]map[string]string, error)
}

var eventMetadata EventMetadataProvider = SaramaProvider{}
