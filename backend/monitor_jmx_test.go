package main

import (
	"context"
	"net"
	"testing"
	"time"
)

func TestJMXDestinationsUseSingleResolutionAndSeparatePorts(t *testing.T) {
	policy, err := newKafkaAddressPolicy("192.0.2.0/24", "9999,10000")
	if err != nil {
		t.Fatal(err)
	}
	lookups := 0
	policy.lookup = func(context.Context, string) ([]net.IPAddr, error) {
		lookups++
		return []net.IPAddr{{IP: net.ParseIP("192.0.2.15")}}, nil
	}
	target := jmxTarget{BrokerID: 3, Host: "kafka.example", RegistryPort: 9999, ServerPort: 10000}
	peer, err := target.resolve(context.Background(), policy)
	if err != nil {
		t.Fatal(err)
	}
	for _, check := range []struct {
		host              string
		port              uint16
		registry, allowed bool
	}{
		{"kafka.example", 9999, true, true}, {"192.0.2.15", 10000, false, true},
		{"kafka.example", 9999, false, false}, {"192.0.2.16", 10000, false, false},
		{"localhost", 10000, false, false}, {"kafka.example", 22, false, false},
	} {
		dest, err := peer.destination(check.host, check.port, check.registry)
		if (err == nil) != check.allowed {
			t.Fatalf("неожиданный результат для %+v", check)
		}
		if err == nil {
			host, _, err := net.SplitHostPort(dest)
			if err != nil || host != "192.0.2.15" {
				t.Fatal("адрес не закреплён")
			}
		}
	}
	if lookups != 1 {
		t.Fatal("повторный DNS-запрос")
	}
	target.ServerPort = 22
	if _, err := target.resolve(context.Background(), policy); err == nil {
		t.Fatal("неразрешённый порт принят")
	}
	target.ServerPort = 10000
	policy.lookup = func(context.Context, string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("192.0.2.15")}, {IP: net.ParseIP("127.0.0.1")}}, nil
	}
	if _, err := target.resolve(context.Background(), policy); err == nil {
		t.Fatal("принят смешанный DNS-ответ")
	}
}

func TestJMXRatesRespectJVMAndMissingCounters(t *testing.T) {
	const base uint64 = 1 << 54
	start := time.Now()
	first := jmxCounters{start, 1234, map[string]uint64{"in": base, "out": 20, "reset": 8}}
	next := jmxCounters{start.Add(2500 * time.Millisecond), 1234, map[string]uint64{"in": base + 5, "out": 20, "reset": 4, "new": 5}}
	rates := next.rates(first, time.Minute)
	if len(rates) != 2 || rates["in"] != 2 {
		t.Fatalf("неверные скорости: %v", rates)
	}
	if zero, ok := rates["out"]; !ok || zero != 0 {
		t.Fatal("утрачен измеренный ноль")
	}
	if len(next.rates(first, time.Second)) != 0 {
		t.Fatal("устаревшая база")
	}
	next.startMillis++
	if len(next.rates(first, time.Minute)) != 0 {
		t.Fatal("смешаны две JVM")
	}
}
