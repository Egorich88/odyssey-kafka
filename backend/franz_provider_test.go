package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/binary"
	"encoding/pem"
	"errors"
	"io"
	"net"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/twmb/franz-go/pkg/kmsg"
)

func TestFranzAuth(t *testing.T) {
	for _, name := range []string{"PLAIN", "SCRAM-SHA-256", "SCRAM-SHA-512"} {
		cfg, m, err := franzAuth(kafkaAuthConfig{AuthType: "SASL", SASLMechanism: name, Username: "test", Password: "fixture"})
		if err != nil || cfg == nil || cfg.InsecureSkipVerify || m.Name() != name {
			t.Fatal(name, err)
		}
	}
	for _, c := range []kafkaAuthConfig{{AuthType: "MTLS"}, {AuthType: "SASL_PLAIN"}, {AuthType: "SASL_GSSAPI"}, {AuthType: "TLS", CA: "invalid"}, {SASLMechanism: "KERBEROS"}} {
		if _, _, err := franzAuth(c); err == nil {
			t.Fatal("ожидался отказ")
		}
	}
}

func franzTestPolicy(t *testing.T) *kafkaAddressPolicy {
	t.Helper()
	p, err := newKafkaAddressPolicy("192.0.2.0/24", "9092")
	if err != nil {
		t.Fatal(err)
	}
	p.lookup = func(_ context.Context, host string) ([]net.IPAddr, error) {
		ip := "192.0.2.1"
		if host == "blocked.test" {
			ip = "198.51.100.1"
		}
		return []net.IPAddr{{IP: net.ParseIP(ip)}}, nil
	}
	return p
}

// Минимальные ответы Kafka для проверки настоящего kgo без внешнего брокера.
func serveFranzFixture(c net.Conn, rejected *atomic.Bool, metadata *kmsg.MetadataResponse) {
	defer c.Close()
	c.SetDeadline(time.Now().Add(4 * time.Second))
	id := "cluster-A"
	for {
		var size uint32
		if binary.Read(c, binary.BigEndian, &size) != nil || size < 8 || size > 1<<20 {
			return
		}
		req := make([]byte, size)
		if _, err := io.ReadFull(c, req); err != nil {
			return
		}
		key := binary.BigEndian.Uint16(req)
		v := int16(binary.BigEndian.Uint16(req[2:]))
		var resp kmsg.Response
		switch key {
		case 18:
			resp = &kmsg.ApiVersionsResponse{ApiKeys: []kmsg.ApiVersionsResponseApiKey{{ApiKey: 18, MaxVersion: 3}, {ApiKey: 3, MaxVersion: 8}, {ApiKey: 17, MaxVersion: 1}, {ApiKey: 36, MaxVersion: 1}}}
		case 3:
			if metadata != nil {
				resp = metadata
				break
			}
			resp = &kmsg.MetadataResponse{ClusterID: &id, Brokers: []kmsg.MetadataResponseBroker{{NodeID: 1, Host: "example.com", Port: 9092}}}
		case 17:
			resp = &kmsg.SASLHandshakeResponse{SupportedMechanisms: []string{"PLAIN"}}
		case 36:
			if !strings.HasSuffix(string(req), "bad-password") {
				return
			}
			rejected.Store(true)
			msg := "bad-password"
			resp = &kmsg.SASLAuthenticateResponse{ErrorCode: 58, ErrorMessage: &msg}
		default:
			return
		}
		resp.SetVersion(v)
		frame := resp.AppendTo(append(make([]byte, 4), req[4:8]...))
		binary.BigEndian.PutUint32(frame, uint32(len(frame)-4))
		if _, err := c.Write(frame); err != nil || key == 3 {
			return
		}
	}
}

func TestFranzConnection(t *testing.T) {
	p := franzTestPolicy(t)
	var calls atomic.Int32
	p.dial = func(_ context.Context, _, addr string) (net.Conn, error) {
		calls.Add(1)
		a, b := net.Pipe()
		go serveFranzFixture(b, nil, nil)
		return a, nil
	}
	var revision atomic.Uint64
	revision.Store(1)
	m := newFranzClientManager(p, func(key string) (kafkaAuthConfig, uint64) {
		rev := revision.Load()
		if key == "p:1" && rev != 1 {
			return kafkaAuthConfig{}, 0
		}
		return kafkaAuthConfig{Bootstrap: "example.com:9092"}, rev
	})
	f := &FranzProvider{m}
	defer f.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	for range 2 {
		if err := f.CheckConnection(ctx, "p:1", nil); err != nil {
			t.Fatal(err)
		}
	}
	if calls.Load() < 2 {
		t.Fatal("нет повторного подключения")
	}
	a, _ := m.acquire("p:1")
	b, _ := m.acquire("p:1")
	if a != b || !errors.Is(m.confirm("p:1", a, "other"), errFranzCluster) {
		t.Fatal("нарушена привязка к кластеру")
	}
	revision.Store(2)
	f.InvalidateProfile("p")
	if !errors.Is(m.confirm("p:1", a, "cluster-A"), errFranzStale) {
		t.Fatal("устаревший ответ принят")
	}
	next, err := m.acquire("p:2")
	if err != nil || next == a {
		t.Fatal("старая сессия")
	}
	f.Close()
	if _, err := m.acquire("p:2"); err == nil {
		t.Fatal("менеджер не закрыт")
	}
}

func TestFranzTLSAndPassword(t *testing.T) {
	server := httptest.NewTLSServer(nil)
	defer server.Close()
	cert := server.Certificate()
	ca := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: cert.Raw}))
	p := franzTestPolicy(t)
	var rejected, sni atomic.Bool
	p.dial = func(_ context.Context, _, addr string) (net.Conn, error) {
		if addr != "192.0.2.1:9092" {
			return nil, errKafkaAddress
		}
		a, b := net.Pipe()
		go func() {
			defer b.Close()
			b.SetDeadline(time.Now().Add(4 * time.Second))
			sc := tls.Server(b, &tls.Config{Certificates: server.TLS.Certificates})
			if sc.Handshake() != nil {
				return
			}
			sni.Store(sc.ConnectionState().ServerName == "example.com")
			serveFranzFixture(sc, &rejected, nil)
		}()
		return a, nil
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	cfg, _ := profileTLSConfig(kafkaAuthConfig{CA: ca}, false)
	for _, addr := range []string{"blocked.test:9092", "example.com:9093", "wrong.test:9092"} {
		if _, err := franzDialer(p, cfg)(ctx, "tcp", addr); err == nil {
			t.Fatal(addr)
		}
	}
	if _, err := franzDialer(p, &tls.Config{RootCAs: x509.NewCertPool()})(ctx, "tcp", "example.com:9092"); err == nil {
		t.Fatal("принят недоверенный CA")
	}
	f := &FranzProvider{newFranzClientManager(p, func(string) (kafkaAuthConfig, uint64) {
		return kafkaAuthConfig{Bootstrap: "example.com:9092", AuthType: "SASL_PLAIN", Username: "test", Password: "bad-password", CA: ca}, 1
	})}
	defer f.Close()
	err := f.CheckConnection(ctx, "p:1", nil)
	if err == nil || strings.Contains(err.Error(), "bad-password") || !rejected.Load() || !sni.Load() {
		t.Fatal("не подтверждены SASL и SNI", err, rejected.Load(), sni.Load())
	}
}

func TestFranzCancellation(t *testing.T) {
	p := franzTestPolicy(t)
	p.dial = func(ctx context.Context, _, _ string) (net.Conn, error) { <-ctx.Done(); return nil, ctx.Err() }
	f := &FranzProvider{newFranzClientManager(p, func(string) (kafkaAuthConfig, uint64) { return kafkaAuthConfig{Bootstrap: "example.com:9092"}, 1 })}
	defer f.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	if err := f.CheckConnection(ctx, "p:1", nil); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	stopped, stop := context.WithCancel(t.Context())
	stop()
	if err := f.CheckConnection(stopped, "p:1", nil); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestFranzMutualTLS(t *testing.T) {
	server := httptest.NewTLSServer(nil)
	defer server.Close()
	pair := server.TLS.Certificates[0]
	key, err := x509.MarshalPKCS8PrivateKey(pair.PrivateKey)
	if err != nil {
		t.Fatal(err)
	}
	cert := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: pair.Certificate[0]}))
	cfg, _, err := franzAuth(kafkaAuthConfig{AuthType: "MTLS", CA: cert, Cert: cert, Key: string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: key}))})
	if err != nil {
		t.Fatal(err)
	}
	p := franzTestPolicy(t)
	verified := make(chan bool, 1)
	p.dial = func(context.Context, string, string) (net.Conn, error) {
		a, b := net.Pipe()
		go func() {
			defer b.Close()
			b.SetDeadline(time.Now().Add(3 * time.Second))
			sc := tls.Server(b, &tls.Config{Certificates: []tls.Certificate{pair}, ClientAuth: tls.RequireAnyClientCert})
			verified <- sc.Handshake() == nil && len(sc.ConnectionState().PeerCertificates) == 1 && sc.ConnectionState().PeerCertificates[0].Equal(server.Certificate())
		}()
		return a, nil
	}
	conn, err := franzDialer(p, cfg)(t.Context(), "tcp", "example.com:9092")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if !<-verified {
		t.Fatal("не получен клиентский сертификат")
	}
}
