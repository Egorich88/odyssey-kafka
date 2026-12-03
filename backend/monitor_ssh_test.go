package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"fmt"
	"io"
	"net"
	"testing"

	"golang.org/x/crypto/ssh"
)

func TestMonitorRejectsUnconfiguredIdentityAndForbiddenEndpoint(t *testing.T) {
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	policy, err := newKafkaAddressPolicy("192.0.2.0/24", "22")
	if err != nil {
		t.Fatal(err)
	}
	policy.dial = func(context.Context, string, string) (net.Conn, error) {
		t.Fatal("запрещённый адрес не должен вызвать dial")
		return nil, nil
	}
	for _, endpoint := range []string{"192.0.2.1:9092", "127.0.0.1:22", "169.254.169.254:22"} {
		if _, err := fetchLinuxSnapshot(context.Background(), policy, endpoint, signer, signer.PublicKey()); err == nil {
			t.Fatal(endpoint)
		}
	}
	if _, err := fetchLinuxSnapshot(context.Background(), policy, "192.0.2.1:22", signer, nil); err == nil {
		t.Fatal("отсутствует доверенный ключ")
	}
}

func TestMonitorRejectsChangedHostKey(t *testing.T) {
	policy, _ := newKafkaAddressPolicy("127.0.0.1/32", "22")
	signer := func() ssh.Signer {
		_, key, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		s, err := ssh.NewSignerFromKey(key)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	host, expected, identity := signer(), signer(), signer()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	authenticated := make(chan struct{}, 1)
	done := make(chan struct{})
	go func() {
		defer close(done)
		c, err := listener.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		cfg := &ssh.ServerConfig{PublicKeyCallback: func(ssh.ConnMetadata, ssh.PublicKey) (*ssh.Permissions, error) {
			authenticated <- struct{}{}
			return nil, nil
		}}
		cfg.AddHostKey(host)
		ssh.NewServerConn(c, cfg)
	}()
	policy.dial = func(ctx context.Context, network, address string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, listener.Addr().String())
	}
	if _, err := fetchLinuxSnapshot(context.Background(), policy, "127.0.0.1:22", identity, expected.PublicKey()); err == nil {
		t.Fatal("принят чужой ключ узла")
	}
	<-done
	select {
	case <-authenticated:
		t.Fatal("клиент начал аутентификацию до проверки сервера")
	default:
	}
}

func TestMonitorSSHFixedOperation(t *testing.T) {
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	endpoint := listener.Addr().String()
	_, port, err := net.SplitHostPort(endpoint)
	if err != nil {
		t.Fatal(err)
	}
	policy, err := newKafkaAddressPolicy("127.0.0.1/32", port)
	if err != nil {
		t.Fatal(err)
	}

	serverErrors := make(chan error, 1)
	go func() {
		serverErrors <- serveMonitorFixture(listener, signer)
	}()
	sample, err := fetchLinuxSnapshot(context.Background(), policy, endpoint, signer, signer.PublicKey())
	if err != nil {
		t.Fatal(err)
	}
	if err := <-serverErrors; err != nil {
		t.Fatal(err)
	}
	if sample.Version != 1 || sample.Metrics["metrics.memory"].Status != "available" {
		t.Fatalf("неверный снимок: %+v", sample)
	}
}

func serveMonitorFixture(listener net.Listener, signer ssh.Signer) error {
	conn, err := listener.Accept()
	if err != nil {
		return err
	}
	defer conn.Close()
	config := &ssh.ServerConfig{
		PublicKeyCallback: func(metadata ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
			if metadata.User() != "odyssey-monitor" || !bytes.Equal(key.Marshal(), signer.PublicKey().Marshal()) {
				return nil, fmt.Errorf("неожиданная учётная запись или ключ")
			}
			return nil, nil
		},
	}
	alternate, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return err
	}
	alternateSigner, err := ssh.NewSignerFromKey(alternate)
	if err != nil {
		return err
	}
	config.AddHostKey(alternateSigner)
	config.AddHostKey(signer)
	server, channels, requests, err := ssh.NewServerConn(conn, config)
	if err != nil {
		return err
	}
	defer server.Close()
	go ssh.DiscardRequests(requests)
	channel := <-channels
	if channel.ChannelType() != "session" {
		return fmt.Errorf("неожиданный канал: %s", channel.ChannelType())
	}
	session, operations, err := channel.Accept()
	if err != nil {
		return err
	}
	defer session.Close()
	operation := <-operations
	var payload struct{ Command string }
	if err := ssh.Unmarshal(operation.Payload, &payload); err != nil {
		return err
	}
	if operation.Type != "exec" || payload.Command != "metrics.snapshot" {
		return fmt.Errorf("неожиданная операция: %s", payload.Command)
	}
	if err := operation.Reply(true, nil); err != nil {
		return err
	}
	const snapshot = `{"version":1,"metrics":{"metrics.memory":{"status":"available","value":{"total_bytes":300,"available_bytes":250}}}}`
	if _, err := io.WriteString(session, snapshot); err != nil {
		return err
	}
	_, err = session.SendRequest("exit-status", false, ssh.Marshal(struct{ Status uint32 }{}))
	return err
}
