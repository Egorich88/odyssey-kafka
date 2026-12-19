package main

type DashboardProvider interface {
	MessagesTotal(string) (DashboardMessagesTotalResponse, error)
	Overview(string) (DashboardOverviewResponse, error)
	Brokers(string) (DashboardBrokersResponse, error)
	ConsumerGroups(string) (DashboardConsumerGroupsResponse, error)
	Partitions(string) (DashboardPartitionsResponse, error)
}

var dashboardProvider DashboardProvider = SaramaProvider{}
