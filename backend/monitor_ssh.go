package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
)

type linuxSnapshot struct {
	HostID  string `json:"host_id"`
	Version int    `json:"version"`
	Metrics map[string]struct {
		Status string          `json:"status"`
		Value  json.RawMessage `json:"value"`
	} `json:"metrics"`
}

type monitorFailure string

func (e monitorFailure) Error() string { return string(e) }

func monitorSSHFailure(ctx context.Context, err error, fallback monitorFailure) monitorFailure {
	var netError net.Error
	if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) ||
		(errors.As(err, &netError) && netError.Timeout()) {
		return "timeout"
	}
	return fallback
}

// Политика передаётся отдельно от Kafka: разрешённый Kafka endpoint сам по себе
// не даёт права открывать SSH-соединение.
func fetchLinuxSnapshot(ctx context.Context, policy *kafkaAddressPolicy, endpoint string, signer ssh.Signer, trusted ssh.PublicKey) (*linuxSnapshot, error) {
	if signer == nil || trusted == nil || policy == nil {
		return nil, monitorFailure("notConfigured")
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	conn, err := policy.DialContext(ctx, "tcp", endpoint)
	if err != nil {
		if errors.Is(err, errKafkaAddress) {
			return nil, monitorFailure("forbidden")
		}
		return nil, monitorSSHFailure(ctx, err, "unavailable")
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return nil, monitorFailure("unavailable")
	}
	// OpenSSH может рекламировать несколько ключей. Запрашиваем алгоритм
	// закреплённого ключа, чтобы сервер предъявил именно его.
	hostAlgorithms := []string{trusted.Type()}
	if trusted.Type() == ssh.KeyAlgoRSA {
		hostAlgorithms = []string{ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256}
	}
	verifyHost := ssh.FixedHostKey(trusted)
	var rejectedHost bool
	config := &ssh.ClientConfig{
		User: "odyssey-monitor",
		Auth: []ssh.AuthMethod{ssh.PublicKeys(signer)},
		HostKeyCallback: func(host string, address net.Addr, key ssh.PublicKey) error {
			err := verifyHost(host, address, key)
			rejectedHost = err != nil
			return err
		},
		HostKeyAlgorithms: hostAlgorithms,
	}
	c, channels, requests, err := ssh.NewClientConn(conn, endpoint, config)
	if err != nil {
		switch {
		case rejectedHost || strings.Contains(err.Error(), "no common algorithm for host key"):
			return nil, monitorFailure("hostKeyMismatch")
		case strings.Contains(err.Error(), "unable to authenticate"):
			return nil, monitorFailure("authenticationFailed")
		default:
			return nil, monitorSSHFailure(ctx, err, "unavailable")
		}
	}
	client := ssh.NewClient(c, channels, requests)
	defer client.Close()
	session, err := client.NewSession()
	if err != nil {
		return nil, monitorSSHFailure(ctx, err, "permissionDenied")
	}
	defer session.Close()
	stdout, err := session.StdoutPipe()
	if err != nil {
		return nil, monitorFailure("handlerError")
	}
	if err = session.Start("metrics.snapshot"); err != nil {
		return nil, monitorSSHFailure(ctx, err, "permissionDenied")
	}
	const limit = 64 << 10
	data, err := io.ReadAll(io.LimitReader(stdout, limit+1))
	if err != nil || len(data) > limit {
		return nil, monitorSSHFailure(ctx, err, "handlerError")
	}
	if err = session.Wait(); err != nil {
		return nil, monitorSSHFailure(ctx, err, "handlerError")
	}
	var sample linuxSnapshot
	if !json.Valid(data) || json.NewDecoder(bytes.NewReader(data)).Decode(&sample) != nil || sample.Version != 1 || len(sample.Metrics) == 0 {
		return nil, monitorFailure("handlerError")
	}
	return &sample, nil
}
