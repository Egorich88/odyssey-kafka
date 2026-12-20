package main

import (
	"context"
	"errors"
	"net"
	"runtime"
	"syscall"
	"time"
)

const (
	kafkaConnectTimeout = 8 * time.Second
	kafkaReadTimeout    = 30 * time.Second
)

var errKafkaConnectionRefused = errors.New("Kafka connection refused")

type kafkaErrorKind string

const (
	kafkaCanceled kafkaErrorKind = "canceled"
	kafkaTimeout  kafkaErrorKind = "timeout"
	kafkaDenied   kafkaErrorKind = "address_denied"
	kafkaRefused  kafkaErrorKind = "refused"
	kafkaUnknown  kafkaErrorKind = "unknown"
)

func classifyKafkaError(err error) kafkaErrorKind {
	var network net.Error
	var op *net.OpError
	const wsaConnectionRefused = syscall.Errno(10061)
	switch {
	case errors.Is(err, context.Canceled):
		return kafkaCanceled
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &network) && network.Timeout():
		return kafkaTimeout
	case errors.Is(err, errKafkaAddress):
		return kafkaDenied
	case errors.Is(err, errKafkaConnectionRefused):
		return kafkaRefused
	case errors.As(err, &op) && op.Op == "dial" && (errors.Is(op.Err, syscall.ECONNREFUSED) || runtime.GOOS == "windows" && errors.Is(op.Err, wsaConnectionRefused)):
		return kafkaRefused
	default:
		return kafkaUnknown
	}
}
