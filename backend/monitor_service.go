package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

type monitorTarget struct {
	BrokerID int32  `json:"brokerId"`
	Endpoint string `json:"endpoint"`
	HostKey  string `json:"hostKey"`
}

type monitorSettings struct {
	PrivateKey string          `json:"privateKey,omitempty"`
	Targets    []monitorTarget `json:"targets"`
}

type monitorFilesystem struct {
	Total     uint64 `json:"total_bytes"`
	Used      uint64 `json:"used_bytes"`
	Available uint64 `json:"available_bytes"`
}

type monitorProcess struct {
	State     string  `json:"state"`
	Uptime    *uint64 `json:"uptime_seconds,omitempty"`
	StartedAt int64   `json:"started_at,omitempty"`
}

type monitorPoint struct {
	historicalFields
	Process          *monitorProcess              `json:"process,omitempty"`
	InstalledVersion string                       `json:"installedVersion,omitempty"`
	Batch            time.Time                    `json:"batch"`
	HostID           string                       `json:"hostId,omitempty"`
	Filesystems      map[string]monitorFilesystem `json:"filesystems,omitempty"`
	At               time.Time                    `json:"at"`
	Status           string                       `json:"status"`
	CPU              *float64                     `json:"cpu,omitempty"`
	Cores            int                          `json:"logicalCpus,omitempty"`
	RAMTotal         uint64                       `json:"ramTotal,omitempty"`
	RAMUsed          *uint64                      `json:"ramUsed,omitempty"`
	RX               *float64                     `json:"rxBytesPerSecond,omitempty"`
	TX               *float64                     `json:"txBytesPerSecond,omitempty"`
}

type monitorCounters struct {
	HostID string
	CPU    struct {
		Total uint64 `json:"total_ticks"`
		Idle  uint64 `json:"idle_ticks"`
		Cores int    `json:"logical_cpus"`
	}
	Network map[string]struct {
		RX uint64 `json:"rx_bytes"`
		TX uint64 `json:"tx_bytes"`
	}
	At time.Time
}

func monitorMeasurement(sample *linuxSnapshot, previous monitorCounters, now time.Time) (monitorPoint, monitorCounters) {
	point := monitorPoint{At: now, Status: "unavailable"}
	if sample == nil {
		return point, monitorCounters{}
	}
	point.Status = "connected"
	point.HostID = sample.HostID
	if metric := sample.Metrics["kafka.status"]; metric.Status == "available" {
		var process monitorProcess
		if json.Unmarshal(metric.Value, &process) == nil && process.State != "" {
			point.Process = &process
		}
	}
	if metric := sample.Metrics["kafka.version"]; metric.Status == "available" {
		var version struct {
			Value string `json:"installed_version"`
		}
		if json.Unmarshal(metric.Value, &version) == nil && len(version.Value) <= 64 {
			point.InstalledVersion = version.Value
		}
	}
	if metric := sample.Metrics["metrics.disk"]; metric.Status == "available" {
		var filesystems map[string]monitorFilesystem
		if json.Unmarshal(metric.Value, &filesystems) == nil {
			for id, filesystem := range filesystems {
				if filesystem.Total == 0 || filesystem.Used > filesystem.Total || filesystem.Available > filesystem.Total-filesystem.Used {
					delete(filesystems, id)
				}
			}
			point.Filesystems = filesystems
		}
	}
	if previous.HostID != sample.HostID {
		previous = monitorCounters{}
	}
	next := monitorCounters{At: now, HostID: sample.HostID}
	if metric := sample.Metrics["metrics.cpu"]; metric.Status == "available" && json.Unmarshal(metric.Value, &next.CPU) == nil && next.CPU.Idle <= next.CPU.Total {
		point.Cores = next.CPU.Cores
		if previous.CPU.Total > 0 && next.CPU.Total > previous.CPU.Total && next.CPU.Idle >= previous.CPU.Idle {
			total, idle := next.CPU.Total-previous.CPU.Total, next.CPU.Idle-previous.CPU.Idle
			if idle <= total {
				value := 100 * float64(total-idle) / float64(total)
				point.CPU = &value
			}
		}
	} else {
		next.CPU = monitorCounters{}.CPU
	}
	var ram struct {
		Total     uint64 `json:"total_bytes"`
		Available uint64 `json:"available_bytes"`
	}
	if metric := sample.Metrics["metrics.memory"]; metric.Status == "available" && json.Unmarshal(metric.Value, &ram) == nil && ram.Total > 0 && ram.Available <= ram.Total {
		used := ram.Total - ram.Available
		point.RAMTotal = ram.Total
		point.RAMUsed = &used
	}
	if metric := sample.Metrics["metrics.network"]; metric.Status == "available" && json.Unmarshal(metric.Value, &next.Network) == nil {
		elapsed := now.Sub(previous.At).Seconds()
		if elapsed > 0 && !previous.At.IsZero() && len(next.Network) > 0 && len(next.Network) == len(previous.Network) {
			var rx, tx float64
			valid := true
			for name, current := range next.Network {
				old, ok := previous.Network[name]
				if !ok || current.RX < old.RX || current.TX < old.TX {
					valid = false
					break
				}
				rx += float64(current.RX - old.RX)
				tx += float64(current.TX - old.TX)
			}
			if valid {
				rx /= elapsed
				tx /= elapsed
				point.RX = &rx
				point.TX = &tx
			}
		}
	} else {
		next.Network = nil
	}
	return point, next
}

type monitorSeries struct {
	cancel   context.CancelFunc
	points   [120]monitorPoint
	count    int
	counters monitorCounters
	nextPoll time.Time
}

func (series *monitorSeries) GetAll() []monitorPoint {
	size := min(series.count, len(series.points))
	result := make([]monitorPoint, 0, size)
	for i := series.count - size; i < series.count; i++ {
		result = append(result, series.points[i%len(series.points)])
	}
	return result
}

type monitorService struct {
	probeRunning bool
	store        *ownerStore
	auth         *ownerAuth
	policy       *kafkaAddressPolicy
	jmxPolicy    *kafkaAddressPolicy
	jmx          jmxRuntime
	mu           sync.Mutex
	profiles     map[string]map[int32]*monitorSeries
}

func (m *monitorService) poll(ctx context.Context) {
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for {
		m.pollProfiles(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (m *monitorService) pollProfiles(ctx context.Context) {
	m.store.mu.Lock()
	profiles := m.store.data.Profiles
	m.store.mu.Unlock()
	m.mu.Lock()
	for key := range m.profiles {
		id, _, _ := strings.Cut(key, ":")
		profile, ok := profiles[id]
		if !ok || profileKey(profile) != key {
			delete(m.profiles, key)
		}
	}
	m.mu.Unlock()
	batch := time.Now().UTC()
	slots := make(chan struct{}, 4)
	var workers sync.WaitGroup
	defer workers.Wait()
	for _, profile := range profiles {
		if profile.Monitor == nil || len(profile.Monitor.Targets) == 0 {
			continue
		}
		signer, err := ssh.ParsePrivateKey([]byte(profile.Monitor.PrivateKey))
		if err != nil {
			continue
		}
		for _, target := range profile.Monitor.Targets {
			select {
			case slots <- struct{}{}:
			case <-ctx.Done():
				return
			}
			workers.Go(func() {
				defer func() { <-slots }()
				m.pollTarget(ctx, profile, target, signer, batch)
			})
		}
	}
}

func (m *monitorService) pollTarget(ctx context.Context, profile storedKafkaProfile, target monitorTarget, signer ssh.Signer, batch time.Time) {
	current, ok := m.store.profile(profile.ID)
	if !ok || current.Revision != profile.Revision || ctx.Err() != nil {
		return
	}
	key := profileKey(profile)
	m.mu.Lock()
	if m.profiles[key] == nil {
		m.profiles[key] = make(map[int32]*monitorSeries)
	}
	series := m.profiles[key][target.BrokerID]
	if series == nil {
		series = &monitorSeries{}
		m.profiles[key][target.BrokerID] = series
	}
	previous, nextPoll := series.counters, series.nextPoll
	m.mu.Unlock()
	if time.Now().Before(nextPoll) {
		return
	}
	trusted, _, _, _, err := ssh.ParseAuthorizedKey([]byte(target.HostKey))
	if err != nil {
		return
	}
	request, cancel := context.WithCancel(ctx)
	defer cancel()
	m.mu.Lock()
	current, ok = m.store.profile(profile.ID)
	if !ok || current.Revision != profile.Revision {
		m.mu.Unlock()
		return
	}
	series.cancel = cancel
	m.mu.Unlock()
	defer func() { m.mu.Lock(); series.cancel = nil; m.mu.Unlock() }()
	sample, failure := fetchLinuxSnapshot(request, m.policy, target.Endpoint, signer, trusted)
	now := time.Now().UTC()
	point, next := monitorMeasurement(sample, previous, now)
	var reason monitorFailure
	if errors.As(failure, &reason) {
		point.Status = string(reason)
	}
	point.Batch = batch
	current, ok = m.store.profile(profile.ID)
	if !ok || current.Revision != profile.Revision || ctx.Err() != nil {
		return
	}
	m.mu.Lock()
	series.counters = next
	series.Add(point)
	if sample == nil {
		series.nextPoll = now.Add(time.Minute)
	}
	m.mu.Unlock()
	persistentMetrics.submitTimed(key, "ssh", strconv.Itoa(int(target.BrokerID)), point.At, point, now.Sub(previous.At).Seconds(), nil)
}

func (m *monitorService) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if r.Method != "GET" && r.Method != "PUT" && r.Method != "POST" {
		ownerError(w, 405)
		return
	}
	if !m.auth.allowed(r, r.Method != "GET") {
		ownerError(w, 401)
		return
	}
	profile, ok := m.store.profile(r.Header.Get("X-Kafka-Profile-ID"))
	if !ok {
		ownerError(w, 404)
		return
	}
	revision, err := strconv.ParseUint(r.Header.Get("X-Kafka-Profile-Revision"), 10, 64)
	if err != nil || revision != profile.Revision {
		ownerError(w, 409)
		return
	}
	if r.Method == "POST" {
		m.probe(w, r, profile)
		return
	}
	if r.Method == "PUT" {
		var request struct {
			Targets []monitorTarget `json:"targets"`
		}
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&request) != nil || decoder.Decode(&struct{}{}) != io.EOF || len(request.Targets) > 64 {
			ownerError(w, 400)
			return
		}
		next := monitorSettings{Targets: request.Targets}
		if profile.Monitor != nil {
			next.PrivateKey = profile.Monitor.PrivateKey
		}
		if len(next.Targets) > 0 {
			if next.PrivateKey == "" {
				_, private, err := ed25519.GenerateKey(rand.Reader)
				if err != nil {
					ownerError(w, 500)
					return
				}
				encoded, err := ssh.MarshalPrivateKey(private, "odyssey-monitor")
				if err != nil {
					ownerError(w, 500)
					return
				}
				next.PrivateKey = string(pem.EncodeToMemory(encoded))
			}
		}
		ids := make(map[int32]bool)
		for _, target := range next.Targets {
			if target.BrokerID < 0 || ids[target.BrokerID] || m.policy.validateEndpoint(target.Endpoint) != nil {
				ownerError(w, 400)
				return
			}
			ids[target.BrokerID] = true
			if _, _, options, rest, err := ssh.ParseAuthorizedKey([]byte(target.HostKey)); err != nil || len(options) != 0 || len(strings.TrimSpace(string(rest))) != 0 {
				ownerError(w, 400)
				return
			}
		}
		updated, err := m.store.setMonitor(profile.ID, profile.Revision, next)
		if err != nil {
			ownerError(w, 409)
			return
		}
		stopOldProfileCollectors(m.store, profile.ID)
		_ = json.NewEncoder(w).Encode(updated.metadata())
		return
	}
	history := make(map[int32][]monitorPoint)
	m.mu.Lock()
	for id, series := range m.profiles[profileKey(profile)] {
		history[id] = series.GetAll()
	}
	m.mu.Unlock()
	if profile.Monitor != nil {
		from, to := metricRange(r)
		if to.IsZero() {
			sendJSONError(w, "Некорректный диапазон истории", http.StatusBadRequest)
			return
		}
		if !r.URL.Query().Has("range") && !r.URL.Query().Has("from") {
			from = to.Add(-time.Hour)
		}
		window := historyWindow{from, to}
		for _, target := range profile.Monitor.Targets {
			if r.Context().Err() != nil {
				return
			}
			id := target.BrokerID
			live := history[id]
			filtered := make([]monitorPoint, 0, len(live))
			for _, p := range live {
				if window.contains(p.At) {
					filtered = append(filtered, p)
				}
			}
			n := len(profile.Monitor.Targets)
			points := mergedLimited(r.Context(), persistentMetrics, profileKey(profile), "ssh", strconv.Itoa(int(id)), window, filtered, 10000/n, metricQueryBytes/n)
			if len(points) > 0 || live != nil {
				history[id] = points
			}
		}
	}
	targets := []monitorTarget{}
	publicKey := ""
	if profile.Monitor != nil {
		targets = profile.Monitor.Targets
		if signer, err := ssh.ParsePrivateKey([]byte(profile.Monitor.PrivateKey)); err == nil {
			publicKey = strings.TrimSpace(string(ssh.MarshalAuthorizedKey(signer.PublicKey())))
		}
	}
	_ = json.NewEncoder(w).Encode(struct {
		Revision  uint64                   `json:"revision"`
		Targets   []monitorTarget          `json:"targets"`
		History   map[int32][]monitorPoint `json:"history"`
		PublicKey string                   `json:"publicKey"`
	}{profile.Revision, targets, history, publicKey})
}

// Проверка разрешена только для сохранённой связки профиля и брокера.
func (m *monitorService) probe(w http.ResponseWriter, r *http.Request, profile storedKafkaProfile) {
	var input struct {
		BrokerID *int32 `json:"brokerId"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || decoder.Decode(&struct{}{}) != io.EOF || input.BrokerID == nil || *input.BrokerID < 0 {
		ownerError(w, http.StatusBadRequest)
		return
	}
	writeStatus := func(status string) {
		_ = json.NewEncoder(w).Encode(map[string]string{"status": status})
	}
	if profile.Monitor == nil {
		writeStatus("notConfigured")
		return
	}
	var target monitorTarget
	for _, candidate := range profile.Monitor.Targets {
		if candidate.BrokerID == *input.BrokerID {
			target = candidate
			break
		}
	}
	if target.Endpoint == "" {
		writeStatus("notConfigured")
		return
	}
	signer, keyErr := ssh.ParsePrivateKey([]byte(profile.Monitor.PrivateKey))
	hostKey, _, _, _, hostErr := ssh.ParseAuthorizedKey([]byte(target.HostKey))
	if keyErr != nil || hostErr != nil {
		writeStatus("notConfigured")
		return
	}
	m.mu.Lock()
	if m.probeRunning {
		m.mu.Unlock()
		ownerError(w, http.StatusTooManyRequests)
		return
	}
	m.probeRunning = true
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		m.probeRunning = false
		m.mu.Unlock()
	}()
	if current, ok := m.store.profile(profile.ID); !ok || current.Revision != profile.Revision {
		ownerError(w, http.StatusConflict)
		return
	}
	sample, err := fetchLinuxSnapshot(r.Context(), m.policy, target.Endpoint, signer, hostKey)
	if current, ok := m.store.profile(profile.ID); !ok || current.Revision != profile.Revision {
		ownerError(w, http.StatusConflict)
		return
	}
	if err != nil {
		var reason monitorFailure
		if errors.As(err, &reason) {
			writeStatus(string(reason))
		} else {
			writeStatus("unavailable")
		}
		return
	}
	for _, name := range []string{"metrics.cpu", "metrics.memory", "metrics.network"} {
		if sample.Metrics[name].Status == "permission_denied" {
			writeStatus("permissionDenied")
			return
		}
		if sample.Metrics[name].Status != "available" {
			writeStatus("handlerError")
			return
		}
	}
	writeStatus("connected")
}

func (s *ownerStore) setMonitor(id string, revision uint64, settings monitorSettings) (storedKafkaProfile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, ok := s.data.Profiles[id]
	if !ok || current.Revision != revision {
		return current, errKafkaAddress
	}
	next := s.data
	next.Profiles = make(map[string]storedKafkaProfile, len(s.data.Profiles))
	for key, value := range s.data.Profiles {
		next.Profiles[key] = value
	}
	current.Revision++
	current.Monitor = nil
	if len(settings.Targets) > 0 {
		current.Monitor = &settings
	}
	next.Profiles[id] = current
	return current, s.saveLocked(next)
}

var activeMonitor *monitorService

func (m *monitorService) stopOld(id string) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	current, exists := m.store.profile(id)
	for key, jobs := range m.jmx.jobs {
		if strings.HasPrefix(key, id+":") && (!exists || key != profileKey(current)) {
			for _, job := range jobs {
				if job.cancel != nil {
					job.cancel()
				}
			}
			delete(m.jmx.jobs, key)
		}
	}
	history := m.jmx.history[:0]
	for _, record := range m.jmx.history {
		if strings.HasPrefix(record.key, id+":") && (!exists || record.key != profileKey(current)) {
			m.jmx.size -= len(record.point.Values)
		} else {
			history = append(history, record)
		}
	}
	clear(m.jmx.history[len(history):])
	m.jmx.history = history
	for key, brokers := range m.profiles {
		if !strings.HasPrefix(key, id+":") || (exists && key == profileKey(current)) {
			continue
		}
		for _, series := range brokers {
			if series.cancel != nil {
				series.cancel()
			}
		}
		delete(m.profiles, key)
	}
}

func (m *monitorService) latest(key string, id int32, now time.Time) *monitorPoint {
	if m == nil {
		return nil
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	series := m.profiles[key][id]
	if series == nil || series.count == 0 {
		return nil
	}
	point := series.points[(series.count-1)%len(series.points)]
	if point.Status != "connected" || now.Sub(point.At) > time.Minute {
		return nil
	}
	return &point
}
