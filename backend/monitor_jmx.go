package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"math"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

const jmxClassPath = "/opt/odyssey/jmx"
const jmxJava = "/opt/java/openjdk/bin/java"

type jmxSample struct {
	historicalFields
	BrokerID  int32              `json:"brokerId"`
	At        time.Time          `json:"at"`
	Batch     time.Time          `json:"batch"`
	Status    string             `json:"status"`
	Values    map[string]float64 `json:"values,omitempty"`
	VMVersion string             `json:"vmVersion,omitempty"`
}
type jmxRecord struct {
	key   string
	point jmxSample
}
type jmxJob struct {
	cancel   context.CancelFunc
	next     time.Time
	last     jmxCounters
	failures int
}
type jmxRuntime struct {
	available bool
	slots     chan struct{}
	jobs      map[string]map[int32]*jmxJob
	history   []jmxRecord
	size      int
}

func newJMXRuntime() jmxRuntime {
	_, javaErr := os.Stat(jmxJava)
	_, classErr := os.Stat(jmxClassPath + "/OdysseyJmx.class")
	return jmxRuntime{available: javaErr == nil && classErr == nil, slots: make(chan struct{}, 3), jobs: make(map[string]map[int32]*jmxJob)}
}

// Ограничиваем объём вывода до его размещения в памяти.
type jmxOutput struct{ data bytes.Buffer }

func (w *jmxOutput) Write(p []byte) (int, error) {
	if w.data.Len()+len(p) > 128<<10 {
		return 0, errors.New("превышен предел ответа JMX")
	}
	return w.data.Write(p)
}
func fetchJMX(ctx context.Context, policy *kafkaAddressPolicy, cfg *jmxSettings, target jmxTarget) (jmxSample, jmxCounters) {
	point := jmxSample{BrokerID: target.BrokerID, Status: "unavailable"}
	var counters jmxCounters
	peer, err := cfg.target(target).resolve(ctx, policy)
	if err != nil {
		if errors.Is(err, errKafkaAddress) {
			point.Status = "forbidden"
		}
		return point, counters
	}
	var input strings.Builder
	for _, s := range []string{peer.host, peer.ip.String(), strconv.Itoa(int(peer.registry)), strconv.Itoa(int(peer.server)), strconv.Itoa(cfg.TimeoutSeconds * 1000), cfg.Username, cfg.Password, cfg.CA, cfg.ClientCert, cfg.ClientKey} {
		input.WriteString(base64.StdEncoding.EncodeToString([]byte(s)))
		input.WriteByte('\n')
	}
	cmd := exec.CommandContext(ctx, jmxJava, "-Xmx48m", "-Xss512k", "-XX:MaxMetaspaceSize=40m", "-XX:ActiveProcessorCount=1", "-XX:+UseSerialGC", "-XX:-UsePerfData", "-XX:+DisableAttachMechanism", "-Djava.rmi.server.useCodebaseOnly=true", "-cp", jmxClassPath, "OdysseyJmx")
	cmd.Env = []string{"LANG=C.UTF-8"}
	var output jmxOutput
	cmd.Stdin = strings.NewReader(input.String())
	cmd.Stdout = &output
	cmd.WaitDelay = time.Second
	if err = cmd.Run(); err != nil {
		var failure *exec.ExitError
		if ctx.Err() != nil {
			point.Status = "timeout"
		} else if errors.As(err, &failure) {
			switch failure.ExitCode() {
			case 2:
				point.Status = "authenticationFailed"
			case 3:
				point.Status = "tlsFailed"
			case 4:
				point.Status = "forbidden"
			}
		}
		return point, counters
	}
	counters = jmxCounters{at: time.Now().UTC(), counts: make(map[string]uint64)}
	point.Values = make(map[string]float64)
	scanner := bufio.NewScanner(bytes.NewReader(output.data.Bytes()))
	for scanner.Scan() {
		fields := strings.Split(scanner.Text(), "\t")
		if len(fields) != 3 || len(point.Values)+len(counters.counts) >= 512 {
			return jmxSample{BrokerID: target.BrokerID, Status: "invalidSample"}, jmxCounters{}
		}
		key, kerr := base64.StdEncoding.DecodeString(fields[1])
		raw, verr := base64.StdEncoding.DecodeString(fields[2])
		if kerr != nil || verr != nil || len(key) > 512 {
			continue
		}
		name := string(key)
		switch fields[0] {
		case "s":
			if name == "jvm.VmVersion" {
				point.VMVersion = string(raw)
			}
		case "c":
			if n, e := strconv.ParseUint(string(raw), 10, 64); e == nil {
				counters.counts[name] = n
			}
		case "g":
			if n, e := strconv.ParseFloat(string(raw), 64); e == nil && n >= 0 && !math.IsNaN(n) && !math.IsInf(n, 0) {
				point.Values[name] = n
				if name == "jvm.StartTime" {
					counters.startMillis = int64(n)
				}
			}
		}
	}
	if scanner.Err() == nil && len(point.Values) > 0 {
		point.Status = "connected"
	}
	return point, counters
}

func (m *monitorService) startJMX(ctx context.Context, p storedKafkaProfile, t jmxTarget, batch time.Time, manual bool) (<-chan string, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	key := profileKey(p)
	current, ok := m.store.profile(p.ID)
	if !ok || current.Revision != p.Revision || !m.jmx.available || !p.JMX.Enabled {
		return nil, false
	}
	jobs := m.jmx.jobs[key]
	if jobs == nil {
		jobs = make(map[int32]*jmxJob)
		m.jmx.jobs[key] = jobs
	}
	job := jobs[t.BrokerID]
	if job == nil {
		job = &jmxJob{}
		jobs[t.BrokerID] = job
	}
	if job.cancel != nil || (!manual && time.Now().Before(job.next)) {
		return nil, false
	}
	select {
	case m.jmx.slots <- struct{}{}:
	default:
		return nil, false
	}
	poll, cancel := context.WithTimeout(ctx, time.Duration(p.JMX.TimeoutSeconds)*time.Second)
	job.cancel = cancel
	done := make(chan string, 1)
	go func() {
		defer cancel()
		defer func() { <-m.jmx.slots }()
		point, counts := fetchJMX(poll, m.jmxPolicy, p.JMX, t)
		now := time.Now().UTC()
		point.At, point.Batch = now, batch
		m.mu.Lock()
		job.cancel = nil
		current, ok := m.store.profile(p.ID)
		if !ok || current.Revision != p.Revision || m.jmx.jobs[key][t.BrokerID] != job {
			m.mu.Unlock()
			done <- "revisionChanged"
			return
		}
		interval := time.Duration(p.JMX.IntervalSeconds) * time.Second
		var rateKeys []string
		elapsed := counts.at.Sub(job.last.at).Seconds()
		if point.Status == "connected" {
			for name, rate := range counts.rates(job.last, 3*interval) {
				point.Values[name] = rate
				rateKeys = append(rateKeys, name)
			}
			job.failures = 0
		} else {
			job.failures = min(4, job.failures+1)
		}
		job.last = counts
		job.next = now.Add(interval * time.Duration(1<<job.failures))
		jmxRAM{&m.jmx, key}.Add(point)
		m.mu.Unlock()
		persistentMetrics.submitTimed(key, "jmx", strconv.Itoa(int(t.BrokerID)), point.At, point, elapsed, rateKeys)
		done <- point.Status
	}()
	return done, true
}

func (m *monitorService) pollJMX(ctx context.Context) {
	if !m.jmx.available {
		return
	}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case batch := <-ticker.C:
			m.store.mu.Lock()
			profiles := m.store.data.Profiles
			m.store.mu.Unlock()
			for _, p := range profiles {
				if p.JMX == nil || !p.JMX.Enabled {
					continue
				}
				for _, t := range p.JMX.Targets {
					m.startJMX(ctx, p, t, batch.UTC(), false)
				}
			}
		}
	}
}

func (m *monitorService) jmxHistory(key string, from, to time.Time) []jmxSample {
	m.mu.Lock()
	samples := jmxRAM{&m.jmx, key}.read(historyWindow{from, to})
	m.mu.Unlock()
	// Опубликованные измерения неизменяемы. Копируем карты для ответа вне общей блокировки.
	for i := range samples {
		samples[i].Values = maps.Clone(samples[i].Values)
	}
	return samples
}

func (m *monitorService) probeJMX(w http.ResponseWriter, r *http.Request, p storedKafkaProfile) {
	var input struct {
		ID *int32 `json:"brokerId"`
	}
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	d.DisallowUnknownFields()
	if d.Decode(&input) != nil || input.ID == nil || d.Decode(&struct{}{}) != io.EOF {
		ownerError(w, 400)
		return
	}
	if !m.jmx.available || p.JMX == nil || !p.JMX.Enabled {
		ownerError(w, 503)
		return
	}
	for _, t := range p.JMX.Targets {
		if t.BrokerID != *input.ID {
			continue
		}
		done, ok := m.startJMX(r.Context(), p, t, time.Now().UTC(), true)
		if !ok {
			ownerError(w, 429)
			return
		}
		select {
		case <-r.Context().Done():
			return
		case status := <-done:
			if status == "revisionChanged" {
				ownerError(w, 409)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"status": status})
		}
		return
	}
	ownerError(w, 404)
}
