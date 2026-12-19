package main

type MessagesProvider interface {
	ReadMessages(profile, topic string, partition int32, offset int64, limit int32, search string) (MessagesResponse, error)
}

var messagesProvider MessagesProvider = SaramaProvider{}
