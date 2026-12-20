package main

import "context"

type DashboardProvider interface {
	MessagesTotal(context.Context, string) (DashboardMessagesTotalResponse, error)
	Overview(context.Context, string) (DashboardOverviewResponse, error)
	Brokers(context.Context, string) (DashboardBrokersResponse, error)
	ConsumerGroups(context.Context, string) (DashboardConsumerGroupsResponse, error)
	Partitions(context.Context, string) (DashboardPartitionsResponse, error)
}
