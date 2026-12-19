package main

type TopicAdmin interface {
	Close() error
	List() ([]TopicMetadata, error)
	Create(CreateTopicRequest) error
	DeleteTopic(string) error
	Detail(string) (*TopicDetailResponse, error)
	UpdateConfig(string, map[string]*string) error
}
type TopicAdminProvider interface {
	OpenTopicAdmin(string) (TopicAdmin, error)
}

var topicAdministration TopicAdminProvider = SaramaProvider{}
