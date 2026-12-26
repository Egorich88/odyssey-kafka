package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
)

type storageOptions struct {
	Enabled bool  `json:"enabled"`
	Hours   int   `json:"retentionHours"`
	Budget  int64 `json:"diskBytes"`
}

func (p *storageOptions) UnmarshalJSON(data []byte) error {
	var fields struct {
		Enabled *bool `json:"enabled"`
		Hours   *int  `json:"retentionHours"`
		Days    *int  `json:"retentionDays"`
		Budget  int64 `json:"diskBytes"`
	}
	if !strictMetricJSON(bytes.NewReader(data), &fields) || fields.Enabled == nil || (fields.Hours == nil) == (fields.Days == nil) {
		return errors.New("неполные настройки")
	}
	value := fields.Hours
	if value == nil {
		value = fields.Days
	}
	if *value < 1 || (fields.Days != nil && *value != 1 && *value != 7 && *value != 30) {
		return errors.New("неверный срок хранения")
	}
	*p = storageOptions{*fields.Enabled, retentionHours(*value, fields.Days != nil), fields.Budget}
	return nil
}

type storageControl struct {
	mu            sync.Mutex
	cfg           metricsConfig
	active, saved storageOptions
	engine        *metricEngine
}

func (s *storageControl) path() string { return filepath.Join(s.cfg.dir, "settings.json") }
func (p storageOptions) valid() bool {
	return validRetention(p.Hours) && p.Budget >= 64<<20 && p.Budget <= 1<<50
}
func strictMetricJSON(r io.Reader, dst any) bool {
	d := json.NewDecoder(r)
	d.DisallowUnknownFields()
	return d.Decode(dst) == nil && d.Decode(new(any)) == io.EOF
}

// Переменные среды задают начальные значения до первого сохранения.
// Файл настроек читается один раз, до открытия базы и запуска сборщиков.
func loadStorageControl(cluster func(string) string) (*storageControl, error) {
	c, err := metricsConfigFromEnv()
	if err != nil {
		return nil, err
	}
	p := storageOptions{os.Getenv("ODYSSEY_METRICS_ENABLED") == "true", c.hours, c.diskLimit}
	s := &storageControl{cfg: c}
	legacy := os.Getenv("ODYSSEY_METRICS_RETENTION_HOURS") == "" && os.Getenv("ODYSSEY_METRICS_RETENTION_DAYS") != "" && c.hours == 72
	if _, err := os.Lstat(s.path()); err == nil {
		data, err := readPrivateFile(s.path(), 4096)
		if err != nil {
			return nil, err
		}
		var stored storageOptions
		if !strictMetricJSON(bytes.NewReader(data), &stored) || !stored.valid() {
			return nil, errors.New("неверная конфигурация хранения метрик")
		}
		var previous struct{ RetentionDays, RetentionHours int }
		if err := json.Unmarshal(data, &previous); err != nil {
			return nil, err
		}
		legacy = previous.RetentionDays > 3 || previous.RetentionHours > communityHours
		p = stored
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	// Не открываем прежнюю базу для очистки без явного согласия владельца.
	if legacy && os.Getenv("ODYSSEY_METRICS_CONFIRM_72H") != "true" {
		if _, err := os.Lstat(filepath.Join(s.cfg.dir, "metrics.db")); !errors.Is(err, os.ErrNotExist) {
			return nil, errors.New("история старше 72 ч будет удалена: сначала сделайте резервную копию и подтвердите переход ODYSSEY_METRICS_CONFIRM_72H=true")
		}
	}
	s.cfg.hours = p.Hours
	s.cfg.diskLimit = p.Budget
	s.active = p
	s.saved = p
	if p.Enabled {
		s.engine = newMetricEngine(s.cfg, nil, cluster)
	}
	return s, nil
}

func (s *storageControl) save(p storageOptions) error {
	if err := os.MkdirAll(s.cfg.dir, 0700); err != nil {
		return err
	}
	d, err := os.Lstat(s.cfg.dir)
	if err != nil || !d.IsDir() {
		return errors.New("недоступен каталог метрик")
	}
	f, err := os.CreateTemp(s.cfg.dir, ".settings-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(p)
	if err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	if err = os.Rename(f.Name(), s.path()); err != nil {
		return err
	}
	s.saved = p
	return nil
}

func (s *storageControl) status() map[string]any {
	d := s.engine.diagnostics()
	state := "disabled"
	if s.active.Enabled {
		switch d.State {
		case "ready":
			state = "healthy"
		case "degraded", "opening":
			state = "degraded"
		default:
			state = "error"
		}
	}
	result := map[string]any{"state": state, "active": s.active, "queueLimit": s.cfg.queueCount, "queueByteLimit": s.cfg.queueBytes, "reserveBytes": s.cfg.reserve}
	if s.engine != nil {
		result["recovery"] = d.Recovery
		result["pending"] = d.Pending
		result["queueBytes"] = d.Bytes
		result["dropped"] = d.Dropped
		result["unknownCluster"] = d.UnknownCluster
		result["writeErrors"] = d.WriteErrors
		result["deleted"] = d.Deleted
		result["aggregated"] = d.Aggregated
		result["cleanupErrors"] = d.CleanupErrors
		result["recoveryErrors"] = d.RecoveryErrors
		if !d.Cleaned.IsZero() {
			result["lastCleanup"] = d.Cleaned
		}
	}
	if info, err := os.Lstat(filepath.Join(s.cfg.dir, "metrics.db")); err == nil && info.Mode().IsRegular() {
		result["fileBytes"] = info.Size()
		if info.Size() >= s.active.Budget {
			result["lowSpace"] = true
		}
	}
	if free, err := metricFree(s.cfg.dir); err == nil {
		result["freeBytes"] = free
		if free <= s.cfg.reserve {
			result["lowSpace"] = true
		}
	}
	return result
}

const storagePath = "/api/metrics/storage"

func (s *storageControl) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if s == nil {
		w.WriteHeader(503)
		return
	}
	var input struct {
		Settings *storageOptions `json:"settings"`
		Expected *storageOptions `json:"expected"`
		Confirm  bool            `json:"confirmReduction"`
	}
	if r.Method == http.MethodPut && r.URL.Path == storagePath {
		if !strictMetricJSON(http.MaxBytesReader(w, r.Body, 4096), &input) || input.Settings == nil || !input.Settings.valid() || input.Expected == nil {
			w.WriteHeader(400)
			return
		}
	} else if r.Method != http.MethodGet {
		w.WriteHeader(405)
		return
	}
	if r.URL.Path == storagePath+"/status" {
		_ = json.NewEncoder(w).Encode(s.status())
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if r.Method == http.MethodPut {
		if *input.Expected != s.saved {
			w.WriteHeader(409)
			return
		}
		if input.Settings.Hours < s.saved.Hours && !input.Confirm {
			w.WriteHeader(412)
			return
		}
		if err := s.save(*input.Settings); err != nil {
			w.WriteHeader(503)
			return
		}
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"settings": s.saved, "restartRequired": s.active != s.saved, "canEdit": true, "resolutionSeconds": []int{0, 60, 300}})
}
