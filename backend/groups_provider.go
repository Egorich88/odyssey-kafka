package main

import "context"

type GroupReader interface {
	Names() (map[string]string, error)
	Summary(string) (ConsumerGroupSummary, error)
	Details(string) (ConsumerGroupDetailsResponse, error)
	Close()
}
type ConsumerGroupsProvider interface {
	OpenGroups(context.Context, string) (GroupReader, error)
}
