package main

type TopicReader interface {
	Close() error
	RefreshMetadata(...string) error
	Topics() ([]string, error)
	Partitions(string) ([]int32, error)
	EndOffset(string, int32) (int64, error)
}
type TopicReaderProvider interface {
	OpenTopics(string) (TopicReader, error)
}

var topicReaders TopicReaderProvider = SaramaProvider{}
