package main

import "context"

type MessagesProvider interface {
	ReadMessages(ctx context.Context, profile, topic string, partition int32, offset int64, limit int32, search string) (MessagesResponse, error)
}
