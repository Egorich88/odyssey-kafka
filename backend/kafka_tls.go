package main

import (
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"strings"
)

func profileTLSConfig(cfg kafkaAuthConfig, mutual bool) (*tls.Config, error) {
	tlsConfig := &tls.Config{MinVersion: tls.VersionTLS12}
	if strings.TrimSpace(cfg.CA) != "" {
		roots := x509.NewCertPool()
		if !roots.AppendCertsFromPEM([]byte(cfg.CA)) {
			return nil, fmt.Errorf("CA-сертификат не содержит корректный PEM")
		}
		tlsConfig.RootCAs = roots
	}
	if mutual {
		if strings.TrimSpace(cfg.Cert) == "" || strings.TrimSpace(cfg.Key) == "" || strings.TrimSpace(cfg.CA) == "" {
			return nil, fmt.Errorf("для mTLS требуются CA, клиентский сертификат и приватный ключ")
		}
		cert, err := tls.X509KeyPair([]byte(cfg.Cert), []byte(cfg.Key))
		if err != nil {
			return nil, fmt.Errorf("клиентский сертификат/ключ невалидны: %w", err)
		}
		tlsConfig.Certificates = []tls.Certificate{cert}
	}
	return tlsConfig, nil
}
