package main

import (
	"crypto/tls"
	"github.com/IBM/sarama"
)

func kafkaConfigForProfile(key string) *sarama.Config {
	cfg, _ := kafkaConfigAndRevision(key)
	return cfg
}

func kafkaConfigAndRevision(key string) (*sarama.Config, uint64) {
	cfg, revision := kafkaAuthProfileSnapshot(key)
	var config *sarama.Config
	if revision != 0 {
		config, _ = buildKafkaConfig(cfg)
	}
	if config == nil {
		revision = 0
		config = sarama.NewConfig()
		config.Net.TLS.Enable = true
		config.Net.TLS.Config = &tls.Config{MinVersion: tls.VersionTLS12}
		config.Net.SASL.Enable = true
	}
	config.Net.Proxy.Enable = true
	if revision == 0 {
		config.Net.Proxy.Dialer = (*kafkaAddressPolicy)(nil)
	} else {
		config.Net.Proxy.Dialer = activeKafkaPolicy
	}
	return config, revision
}

func (SaramaProvider) TLSConfig(bootstrap string) *tls.Config {
	tlsConfig := &tls.Config{MinVersion: tls.VersionTLS12}
	// Используем CA и клиентский сертификат выбранного профиля без обхода mTLS.
	if kafkaConfig := kafkaConfigForProfile(bootstrap); kafkaConfig.Net.TLS.Enable && kafkaConfig.Net.TLS.Config != nil {
		tlsConfig = kafkaConfig.Net.TLS.Config.Clone()
		tlsConfig.MinVersion = tls.VersionTLS12
		tlsConfig.InsecureSkipVerify = false
	}
	return tlsConfig
}
