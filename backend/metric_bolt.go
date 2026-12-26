package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	bolt "go.etcd.io/bbolt"
)

const metricSchema = "odyssey.metrics.v1"

var (
	errMetricsSchema  = errors.New("неизвестная схема истории метрик")
	errMetricsSize    = errors.New("достигнут порог размера базы метрик")
	errMetricIdentity = errors.New("некорректный ключ метрики")
)

type metricSeries struct {
	profile, cluster string
	revision         uint64
	family, series   string
}

// Префикс с длинами полей исключает коллизии даже для имён с разделителями.
// В пределах серии ключи упорядочены по времени в наносекундах UTC.
func (s metricSeries) prefix() ([]byte, error) {
	if s.revision == 0 {
		return nil, errMetricIdentity
	}
	b := binary.BigEndian.AppendUint64(nil, s.revision)
	for _, field := range []string{s.profile, s.cluster, s.family, s.series} {
		if len(field) == 0 || len(field) > bolt.MaxKeySize-sha256.Size-8-2-len(b) {
			return nil, errMetricIdentity
		}
		b = binary.BigEndian.AppendUint16(b, uint16(len(field)))
		b = append(b, field...)
	}
	return b, nil
}

type metricRecord struct{ key, value []byte }

func (r metricRecord) size() int { return len(r.key) + len(r.value) }

type metricBatchStore interface {
	writeBatch([]metricRecord) error
	Close() error
}

type boltMetrics struct {
	db      *bolt.DB
	limit   int64
	reserve uint64
}

func openBoltMetrics(c metricsConfig) (*boltMetrics, error) {
	if err := c.validate(); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(c.dir, 0700); err != nil {
		return nil, err
	}
	path := filepath.Join(c.dir, "metrics.db")
	info, err := os.Lstat(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if info != nil && (!info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0) {
		return nil, errors.New("для metrics.db требуется приватный обычный файл")
	}
	db, err := bolt.Open(path, 0600, &bolt.Options{Timeout: c.lockTimeout})
	if err != nil {
		return nil, fmt.Errorf("открытие истории метрик: %w", err)
	}
	err = db.Update(func(tx *bolt.Tx) error {
		first, _ := tx.Cursor().First()
		if first != nil && tx.Bucket([]byte(metricSchema)) == nil {
			return errMetricsSchema
		}
		_, err := tx.CreateBucketIfNotExists([]byte(metricSchema))
		return err
	})
	if err != nil {
		return nil, errors.Join(err, db.Close())
	}
	return &boltMetrics{db, c.diskLimit, c.reserve}, nil
}

func (s *boltMetrics) Close() error { return s.db.Close() }

func (s *boltMetrics) writeBatch(batch []metricRecord) error {
	// Порог остановки, не физическая квота. bbolt выделяет страницы с запасом.
	size, free, err := s.budget()
	if err != nil {
		return err
	}
	if size >= s.limit {
		return errMetricsSize
	}
	available := free - s.reserve
	return s.db.Update(func(tx *bolt.Tx) error {
		b := tx.Bucket([]byte(metricSchema))
		if b == nil {
			return errMetricsSchema
		}
		for _, r := range batch {
			if b.Get(r.key) != nil || coveredMetric(b, r.key) {
				continue
			}
			if uint64(r.size()) > available {
				return errMetricSpace
			}
			available -= uint64(r.size())
			size += int64(r.size())
			if size > s.limit {
				return errMetricsSize
			}
			if err := b.Put(r.key, r.value); err != nil {
				return err
			}
		}
		return nil
	})
}

// Внутреннее чтение с ограничением результата. Копии не зависят от mmap после View.
func (s *boltMetrics) read(ctx context.Context, series metricSeries, w historyWindow, limit int) ([][]byte, error) {
	prefix, err := series.prefix()
	if err != nil {
		return nil, err
	}
	if limit < 1 || limit > 10000 || w.to.Before(w.from) || w.from.UnixNano() < 0 {
		return nil, errors.New("некорректный диапазон истории")
	}
	start := binary.BigEndian.AppendUint64(bytes.Clone(prefix), uint64(w.from.UnixNano()))
	keyLen := len(start)
	if series.family == "events" {
		keyLen += sha256.Size
	}
	var result [][]byte
	used := 0
	err = s.db.View(func(tx *bolt.Tx) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		b := tx.Bucket([]byte(metricSchema))
		if b == nil {
			return errMetricsSchema
		}
		c := b.Cursor()
		for k, v := c.Seek(start); bytes.HasPrefix(k, prefix) && len(result) < limit; k, v = c.Next() {
			if err := ctx.Err(); err != nil {
				return err
			}
			if len(k) != keyLen {
				return errMetricIdentity
			}
			if binary.BigEndian.Uint64(k[len(prefix):]) > uint64(w.to.UnixNano()) {
				break
			}
			used += len(k) + len(v)
			if used > metricQueryBytes {
				break
			}
			if !validMetric(series, k, v) {
				return errMetricIdentity
			}
			result = append(result, bytes.Clone(v))
		}
		return nil
	})
	return result, err
}
