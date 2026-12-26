package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"time"

	bolt "go.etcd.io/bbolt"
)

var errMetricSpace = errors.New("недостаточно свободного места для истории")

func (s *boltMetrics) budget() (int64, uint64, error) {
	path := s.db.Path()
	info, err := os.Stat(path)
	if err != nil {
		return 0, 0, err
	}
	free, err := metricFree(filepath.Dir(path))
	if err == nil && free < s.reserve {
		err = errMetricSpace
	}
	return info.Size(), free, err
}

func (s metricSeries) profileKey() string {
	return s.profile + ":" + strconv.FormatUint(s.revision, 10)
}

func parseMetricKey(k []byte) (metricSeries, int64, error) {
	var s metricSeries
	if len(k) < 8 {
		return s, 0, errMetricIdentity
	}
	s.revision = binary.BigEndian.Uint64(k)
	k = k[8:]
	for _, p := range []*string{&s.profile, &s.cluster, &s.family, &s.series} {
		if len(k) < 2 {
			return s, 0, errMetricIdentity
		}
		n := int(binary.BigEndian.Uint16(k))
		if n == 0 || len(k) < 2+n {
			return s, 0, errMetricIdentity
		}
		*p = string(k[2 : 2+n])
		k = k[2+n:]
	}
	size := 8
	if s.family == "events" {
		size += sha256.Size
	}
	if s.revision == 0 || len(k) != size {
		return s, 0, errMetricIdentity
	}
	at := int64(binary.BigEndian.Uint64(k))
	if at <= 0 {
		return s, 0, errMetricIdentity
	}
	return s, at, nil
}

type metricSweep struct {
	next     []byte
	now      time.Time
	rollOnly bool
	recovery bool
}

// Ключи упорядочены внутри серии. Обслуживание пропускает горячий хвост,
// восстановление сразу переходит к началу горячего окна.
func (e *metricEngine) step(s *boltMetrics, p *metricSweep) (bool, error) {
	size, free, err := s.budget()
	e.mu.Lock()
	e.stats.FileBytes = size
	e.stats.FreeBytes = free
	e.mu.Unlock()
	if err != nil && !p.recovery {
		return true, err
	}
	cutoff := p.now.Add(-e.cfg.retention()).UnixNano()
	hot := max(cutoff, p.now.Add(-e.cfg.hotWindow).UnixNano())
	var candidates []metricRecord
	var expired [][]byte
	var rows []metricRecord
	var invalid uint64
	err = s.db.View(func(tx *bolt.Tx) error {
		b := tx.Bucket([]byte(metricSchema))
		if b == nil {
			return errMetricsSchema
		}
		c := b.Cursor()
		k, v := c.Seek(p.next)
		firstKey := k
		used := 0
		for n := 0; k != nil && n < max(2, e.cfg.batchSize) && used < 1<<20; n++ {
			q, at, err := parseMetricKey(k)
			if err != nil || v == nil {
				invalid++
				k, v = c.Next()
				continue
			}
			used += len(k)
			if p.rollOnly && at < cutoff {
				prefix, err := q.prefix()
				if err != nil {
					return err
				}
				k, v = c.Seek(binary.BigEndian.AppendUint64(prefix, uint64(cutoff)))
				continue
			}
			if !p.recovery && at < cutoff {
				used += len(v)
				if !validMetric(q, k, v) {
					invalid++
					k, v = c.Next()
					continue
				}
				expired = append(expired, bytes.Clone(k))
				k, v = c.Next()
				continue
			}
			if !p.recovery && q.family != "events" && metricWidth(p.now, at) > 0 && size < s.limit {
				used += len(v)
				if validMetric(q, k, v) {
					candidates = append(candidates, metricRecord{bytes.Clone(k), bytes.Clone(v)})
				} else {
					invalid++
				}
				k, v = c.Next()
				continue
			}
			if p.recovery && e.cluster(q.profileKey()) == q.cluster && at <= p.now.UnixNano() {
				if at < hot {
					prefix, err := q.prefix()
					if err != nil {
						return err
					}
					k, v = c.Seek(binary.BigEndian.AppendUint64(prefix, uint64(hot)))
					continue
				}
				used += len(v)
				if validMetric(q, k, v) {
					rows = append(rows, metricRecord{bytes.Clone(k), bytes.Clone(v)})
				} else {
					invalid++
				}
				k, v = c.Next()
				continue
			}
			prefix, err := q.prefix()
			if err != nil {
				return err
			}
			// Верхняя граница положительных int64 временных меток.
			k, v = c.Seek(append(prefix, 0xff))
		}
		p.next = bytes.Clone(k)
		// При разрыве окна между пакетами повторно читаем его последнюю точку.
		if k != nil && len(candidates) > 0 {
			last := candidates[len(candidates)-1].key
			q, at, _ := parseMetricKey(last)
			next, ts, _ := parseMetricKey(k)
			width := metricWidth(p.now, at)
			if !bytes.Equal(firstKey, last) && next == q && at/width == ts/width {
				p.next = last
			}
		}
		return nil
	})
	var changes []metricReplacement
	if err == nil && len(candidates) > 0 {
		changes = rollMetrics(candidates, p.now)
		var total int64
		for _, c := range changes {
			total += int64(len(c.value))
		}
		if total > s.limit-size || uint64(total) > free-s.reserve {
			changes = nil
		}
	}
	if err == nil && (len(expired) > 0 || len(changes) > 0) {
		err = s.db.Update(func(tx *bolt.Tx) error {
			b := tx.Bucket([]byte(metricSchema))
			if b == nil {
				return errMetricsSchema
			}
			for _, key := range expired {
				if err := b.Delete(key); err != nil {
					return err
				}
			}
			return applyRollups(b, changes)
		})
	}
	e.mu.Lock()
	e.stats.Invalid += invalid
	if err == nil {
		for _, change := range changes {
			e.stats.Aggregated += uint64(len(change.old))
		}
		e.stats.Rollups += uint64(len(changes))
		e.stats.Deleted += uint64(len(expired))
	}
	e.mu.Unlock()
	for _, r := range rows {
		q, _, _ := parseMetricKey(r.key)
		if e.cluster(q.profileKey()) == q.cluster && e.hot.add(r) {
			e.mu.Lock()
			e.stats.Recovered++
			e.mu.Unlock()
		}
	}
	return p.next == nil || err != nil, err
}

func validMetric(q metricSeries, k, v []byte) bool {
	if len(v) > maxMetricValue || !json.Valid(v) {
		return false
	}
	if q.family == "events" {
		sum := sha256.Sum256(v)
		return bytes.HasSuffix(k, sum[:])
	}
	return true
}

func (e *metricEngine) requestRecovery() {
	select {
	case e.wake <- struct{}{}:
	default:
	}
}
