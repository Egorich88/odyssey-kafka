package main

import (
	"context"
	"net"
	"strconv"
	"strings"
)

// Registry и RMI-сервер брокера объявляются администратором заранее.
// Одна DNS-выборка закрепляет IP для обеих фаз одного опроса.
type jmxTarget struct {
	BrokerID     int32  `json:"brokerId"`
	Host         string `json:"host"`
	RegistryPort uint16 `json:"registryPort"`
	ServerPort   uint16 `json:"serverPort"`
}

type jmxPeer struct {
	host             string
	ip               net.IP
	registry, server uint16
}

func (t jmxTarget) resolve(ctx context.Context, policy *kafkaAddressPolicy) (jmxPeer, error) {
	if t.BrokerID < 0 || t.RegistryPort == 0 || t.ServerPort == 0 || len(t.Host) > 253 || strings.TrimSpace(t.Host) != t.Host {
		return jmxPeer{}, errKafkaAddress
	}
	for _, port := range []uint16{t.RegistryPort, t.ServerPort} {
		if policy.validateEndpoint(net.JoinHostPort(t.Host, strconv.Itoa(int(port)))) != nil {
			return jmxPeer{}, errKafkaAddress
		}
	}
	ip := net.ParseIP(t.Host)
	if ip == nil {
		addresses, err := policy.lookup(ctx, t.Host)
		if err != nil || len(addresses) == 0 {
			return jmxPeer{}, errKafkaResolution
		}
		if len(addresses) > 32 {
			return jmxPeer{}, errKafkaAddress
		}
		for _, addr := range addresses {
			if addr.Zone != "" || !policy.allowsIP(addr.IP) {
				return jmxPeer{}, errKafkaAddress
			}
		}
		ip = addresses[0].IP
	}
	return jmxPeer{host: t.Host, ip: ip, registry: t.RegistryPort, server: t.ServerPort}, nil
}

// Учитываем адрес из RMI-ссылки только как утверждение для проверки.
// Соединение открывается с закреплённым IP, имя для TLS берётся из профиля.
func (p jmxPeer) destination(host string, port uint16, registry bool) (string, error) {
	expected := p.server
	if registry {
		expected = p.registry
	}
	if len(p.ip) == 0 || port == 0 || port != expected || (!strings.EqualFold(host, p.host) && !p.ip.Equal(net.ParseIP(host))) {
		return "", errKafkaAddress
	}
	return net.JoinHostPort(p.ip.String(), strconv.Itoa(int(expected))), nil
}
