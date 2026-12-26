package main

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Метаданные можно возвращать владельцу профиля. Пароль и закрытый ключ
// отделены от этой структуры и сохраняются только внутри зашифрованного store.
type jmxConfig struct {
	Enabled         bool        `json:"enabled"`
	Username        string      `json:"username"`
	CA              string      `json:"ca"`
	ClientCert      string      `json:"clientCert,omitempty"`
	RegistryPort    uint16      `json:"registryPort"`
	ServerPort      uint16      `json:"serverPort"`
	IntervalSeconds int         `json:"intervalSeconds"`
	TimeoutSeconds  int         `json:"timeoutSeconds"`
	Targets         []jmxTarget `json:"targets"`
}

type jmxSettings struct {
	jmxConfig
	Password  string `json:"password,omitempty"`
	ClientKey string `json:"clientKey,omitempty"`
}

func defaultJMXConfig() jmxConfig {
	return jmxConfig{RegistryPort: 9999, ServerPort: 10000, IntervalSeconds: 30, TimeoutSeconds: 8, Targets: []jmxTarget{}}
}

func (cfg jmxConfig) target(t jmxTarget) jmxTarget {
	if t.RegistryPort == 0 {
		t.RegistryPort = cfg.RegistryPort
	}
	if t.ServerPort == 0 {
		t.ServerPort = cfg.ServerPort
	}
	return t
}

func (s *jmxSettings) valid(policy *kafkaAddressPolicy) bool {
	if s.IntervalSeconds < 15 || s.IntervalSeconds > 600 || s.TimeoutSeconds < 1 || s.TimeoutSeconds > 30 ||
		s.TimeoutSeconds >= s.IntervalSeconds || s.RegistryPort == 0 || s.ServerPort == 0 || len(s.Targets) > 64 ||
		len(s.Username) > 128 || len(s.Password) > 4096 || len(s.CA) > 32<<10 || len(s.ClientCert) > 32<<10 || len(s.ClientKey) > 32<<10 {
		return false
	}
	if s.Enabled && (len(s.Targets) == 0 || strings.TrimSpace(s.Username) == "" || s.Password == "" || s.CA == "") {
		return false
	}
	// В открытые поля нельзя поместить закрытый ключ, в том числе следом за сертификатом.
	for _, chain := range []string{s.CA, s.ClientCert} {
		for rest := strings.TrimSpace(chain); rest != ""; {
			if !strings.HasPrefix(rest, "-----BEGIN CERTIFICATE-----") {
				return false
			}
			block, tail := pem.Decode([]byte(rest))
			if block == nil || block.Type != "CERTIFICATE" || len(block.Headers) != 0 {
				return false
			}
			if strings.Count(rest[:len(rest)-len(tail)], "-----BEGIN") != 1 {
				return false
			}
			if _, err := x509.ParseCertificate(block.Bytes); err != nil {
				return false
			}
			rest = strings.TrimSpace(string(tail))
		}
	}
	if s.ClientCert != "" || s.ClientKey != "" {
		if !strings.HasPrefix(strings.TrimSpace(s.ClientKey), "-----BEGIN PRIVATE KEY-----") {
			return false
		}
		if _, err := tls.X509KeyPair([]byte(s.ClientCert), []byte(s.ClientKey)); err != nil {
			return false
		}
	}
	ids := make(map[int32]bool)
	for _, t := range s.Targets {
		t = s.target(t)
		if t.BrokerID < 0 || ids[t.BrokerID] || !validJMXHost(t.Host) {
			return false
		}
		ids[t.BrokerID] = true
		for _, port := range []uint16{t.RegistryPort, t.ServerPort} {
			if policy.validateEndpoint(net.JoinHostPort(t.Host, strconv.Itoa(int(port)))) != nil {
				return false
			}
		}
	}
	return true
}

func validJMXHost(host string) bool {
	if net.ParseIP(host) != nil {
		return true
	}
	if len(host) > 253 {
		return false
	}
	for _, part := range strings.Split(host, ".") {
		if len(part) < 1 || len(part) > 63 || part[0] == '-' || part[len(part)-1] == '-' {
			return false
		}
		for _, ch := range part {
			if !(ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z' || ch >= '0' && ch <= '9' || ch == '-') {
				return false
			}
		}
	}
	return true
}

func (s *ownerStore) setJMX(id string, revision uint64, cfg *jmxSettings) (storedKafkaProfile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	profile, ok := s.data.Profiles[id]
	if !ok || profile.Revision != revision {
		return profile, errKafkaAddress
	}
	next := s.data
	next.Profiles = make(map[string]storedKafkaProfile, len(s.data.Profiles))
	for key, value := range s.data.Profiles {
		next.Profiles[key] = value
	}
	profile.JMX = cfg
	profile.Revision++
	next.Profiles[id] = profile
	return profile, s.saveLocked(next)
}

func (m *monitorService) serveJMX(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if !m.auth.allowed(r, r.Method != http.MethodGet) {
		ownerError(w, 401)
		return
	}
	profile, ok := m.store.profile(r.Header.Get("X-Kafka-Profile-ID"))
	if !ok {
		ownerError(w, 404)
		return
	}
	rev, err := strconv.ParseUint(r.Header.Get("X-Kafka-Profile-Revision"), 10, 64)
	if err != nil || rev != profile.Revision {
		ownerError(w, 409)
		return
	}
	if r.URL.Path == "/api/monitoring/jmx/history" {
		if r.Method != http.MethodGet {
			ownerError(w, 405)
			return
		}
		from, to := metricRange(r)
		if to.IsZero() {
			sendJSONError(w, "Некорректный диапазон истории", http.StatusBadRequest)
			return
		}
		key := profileKey(profile)
		samples := m.jmxHistory(key, from, to)
		_ = json.NewEncoder(w).Encode(mergedHistory(r.Context(), persistentMetrics, key, "jmx", "", historyWindow{from, to}, samples))
		return
	}
	if r.Method == http.MethodPost {
		m.probeJMX(w, r, profile)
		return
	}
	if r.Method == http.MethodGet {
		cfg := defaultJMXConfig()
		stored := profile.JMX
		if stored != nil {
			cfg = stored.jmxConfig
		}
		statuses := make(map[int32]string)
		key := profileKey(profile)
		m.mu.Lock()
		for i := len(m.jmx.history) - 1; i >= 0 && len(statuses) < len(cfg.Targets); i-- {
			record := m.jmx.history[i]
			if record.key != key || statuses[record.point.BrokerID] != "" {
				continue
			}
			status := record.point.Status
			if status == "connected" && time.Since(record.point.At) > 3*time.Duration(cfg.IntervalSeconds)*time.Second {
				status = "stale"
			}
			statuses[record.point.BrokerID] = status
		}
		m.mu.Unlock()
		_ = json.NewEncoder(w).Encode(struct {
			jmxConfig
			Revision     uint64           `json:"revision"`
			Available    bool             `json:"available"`
			HasPassword  bool             `json:"hasPassword"`
			HasClientKey bool             `json:"hasClientKey"`
			Statuses     map[int32]string `json:"statuses"`
		}{cfg, rev, m.jmx.available, stored != nil && stored.Password != "", stored != nil && stored.ClientKey != "", statuses})
		return
	}
	var settings *jmxSettings
	switch r.Method {
	case http.MethodPut:
		var input struct {
			jmxConfig
			Password  *string `json:"password"`
			ClientKey *string `json:"clientKey"`
		}
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10))
		d.DisallowUnknownFields()
		if d.Decode(&input) != nil || d.Decode(&struct{}{}) != io.EOF {
			ownerError(w, 400)
			return
		}
		settings = &jmxSettings{jmxConfig: input.jmxConfig}
		if settings.Enabled && !m.jmx.available {
			ownerError(w, 503)
			return
		}
		if profile.JMX != nil {
			settings.Password, settings.ClientKey = profile.JMX.Password, profile.JMX.ClientKey
		}
		if input.Password != nil {
			settings.Password = *input.Password
		}
		if input.ClientKey != nil {
			settings.ClientKey = *input.ClientKey
		}
		if !settings.valid(m.jmxPolicy) {
			ownerError(w, 400)
			return
		}
	case http.MethodDelete:
	default:
		ownerError(w, 405)
		return
	}
	updated, err := m.store.setJMX(profile.ID, rev, settings)
	if err != nil {
		ownerError(w, 409)
		return
	}
	stopOldProfileCollectors(m.store, profile.ID)
	_ = json.NewEncoder(w).Encode(updated.metadata())
}
