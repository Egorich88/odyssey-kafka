package main

type GroupReader interface {
	Names() (map[string]string, error)
	Summary(string) (ConsumerGroupSummary, error)
	Details(string) (ConsumerGroupDetailsResponse, error)
	Close()
}
type ConsumerGroupsProvider interface {
	OpenGroups(string) (GroupReader, error)
}

var groupProvider ConsumerGroupsProvider = SaramaProvider{}
