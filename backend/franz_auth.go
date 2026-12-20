package main

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"strings"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"
	"github.com/twmb/franz-go/pkg/sasl"
	"github.com/twmb/franz-go/pkg/sasl/plain"
	"github.com/twmb/franz-go/pkg/sasl/scram"
)

func franzAuth(c kafkaAuthConfig) (*tls.Config, sasl.Mechanism, error) {
	if isGSSAPIProfile(c) {
		return nil, nil, errors.New("GSSAPI недоступен")
	}
	kind := strings.ToUpper(strings.TrimSpace(c.AuthType))
	switch kind {
	case "", "PLAINTEXT":
		return nil, nil, nil
	case "TLS", "SSL", "MTLS":
		cfg, err := profileTLSConfig(c, kind == "MTLS")
		return cfg, nil, err
	case "SASL", "SASL_PLAIN", "SASL_SCRAM":
	default:
		return nil, nil, errors.New("неподдерживаемая аутентификация Kafka")
	}
	if c.Username == "" || c.Password == "" {
		return nil, nil, errors.New("не заданы учётные данные SASL")
	}
	cfg, err := profileTLSConfig(c, false)
	if err != nil {
		return nil, nil, err
	}
	mechanism := strings.ReplaceAll(strings.ToUpper(strings.TrimSpace(c.SASLMechanism)), "_", "-")
	if kind == "SASL_PLAIN" || kind == "SASL" && (mechanism == "" || mechanism == "PLAIN") {
		return cfg, plain.Auth{User: c.Username, Pass: c.Password}.AsMechanism(), nil
	}
	auth := scram.Auth{User: c.Username, Pass: c.Password}
	switch mechanism {
	case "SCRAM-SHA-256":
		return cfg, auth.AsSha256Mechanism(), nil
	case "", "SCRAM-SHA-512":
		return cfg, auth.AsSha512Mechanism(), nil
	default:
		return nil, nil, errors.New("неподдерживаемый механизм SASL")
	}
}

// Для каждого адреса, включая обнаруженные брокеры, сначала закрепляем
// разрешённый IP. TLS проверяет исходное имя, а не результат DNS.
func franzDialer(policy *kafkaAddressPolicy, cfg *tls.Config) func(context.Context, string, string) (net.Conn, error) {
	return func(ctx context.Context, network, address string) (net.Conn, error) {
		ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		host, _, err := net.SplitHostPort(address)
		if err != nil || policy == nil {
			return nil, errKafkaAddress
		}
		conn, err := policy.DialContext(ctx, network, address)
		if err != nil || cfg == nil {
			return conn, err
		}
		server := cfg.Clone()
		server.ServerName = host
		server.InsecureSkipVerify = false
		secure := tls.Client(conn, server)
		if err := secure.HandshakeContext(ctx); err != nil {
			conn.Close()
			return nil, err
		}
		return secure, nil
	}
}

func newFranzClient(c kafkaAuthConfig, policy *kafkaAddressPolicy) (*kgo.Client, error) {
	if policy == nil || policy.validateBootstrap(c.Bootstrap) != nil {
		return nil, errKafkaAddress
	}
	cfg, mechanism, err := franzAuth(c)
	if err != nil {
		return nil, err
	}
	opts := []kgo.Opt{kgo.SeedBrokers(parseBootstrapServers(c.Bootstrap)...), kgo.Dialer(franzDialer(policy, cfg)), kgo.RequestRetries(1), kgo.RetryTimeout(kafkaConnectTimeout)}
	if mechanism != nil {
		opts = append(opts, kgo.SASL(mechanism))
	}
	return kgo.NewClient(opts...)
}
