package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"sort"
	"sync"
	"time"

	bolt "go.etcd.io/bbolt"
)

const maxMetricValue = 1 << 20
const metricQueryBytes = 8 << 20

// Общий ограниченный индекс недавних точек. Существующие буферы REST
// остаются независимыми. Значения после помещения в индекс неизменяемы.
type metricHot struct {
	mu         sync.RWMutex
	values     map[string][]byte
	bySeries   map[metricSeries]map[string]struct{}
	keys       []string
	head, used int
}

func (h *metricHot) add(r metricRecord) bool {
	q, _, err := parseMetricKey(r.key)
	if err != nil || len(r.value) > maxMetricValue {
		return false
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.values == nil {
		h.values = make(map[string][]byte)
		h.bySeries = make(map[metricSeries]map[string]struct{})
		h.keys = make([]string, 32768)
	}
	key := string(r.key)
	if _, ok := h.values[key]; ok {
		return false
	}
	for len(h.values) == len(h.keys) || h.used+r.size() > 32<<20 {
		old := h.keys[h.head]
		h.used -= len(old) + len(h.values[old])
		delete(h.values, old)
		prev, _, _ := parseMetricKey([]byte(old))
		delete(h.bySeries[prev], old)
		if len(h.bySeries[prev]) == 0 {
			delete(h.bySeries, prev)
		}
		h.keys[h.head] = ""
		h.head = (h.head + 1) % len(h.keys)
	}
	h.keys[(h.head+len(h.values))%len(h.keys)] = key
	h.values[key] = r.value
	if h.bySeries[q] == nil {
		h.bySeries[q] = make(map[string]struct{})
	}
	h.bySeries[q][key] = struct{}{}
	h.used += r.size()
	return true
}

// При ошибке диска возвращаем ограниченный результат из RAM вместе с ошибкой.
// Выбираем последние limit точек и отдаём их в прямом порядке.
func (e *metricEngine) query(ctx context.Context, q metricSeries, w historyWindow, limit int) ([][]byte, error) {
	return e.queryRange(ctx, q, w, limit, false, metricQueryBytes)
}
func (e *metricEngine) queryRange(ctx context.Context, q metricSeries, w historyWindow, limit int, short bool, budget int) ([][]byte, error) {
	prefix, err := q.prefix()
	if err != nil || limit < 1 || limit > 10000 || w.from.UnixNano() < 0 || w.to.Before(w.from) {
		return nil, errMetricIdentity
	}
	if e == nil || e.cluster(q.profileKey()) != q.cluster {
		return nil, errMetricIdentity
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	from := max(w.from.UnixNano(), time.Now().UTC().Add(-e.cfg.retention()).UnixNano())
	if from > w.to.UnixNano() {
		return nil, nil
	}
	hotStart := max(from, time.Now().Add(-min(e.cfg.hotWindow, time.Hour)).UnixNano())
	hotLo := string(binary.BigEndian.AppendUint64(bytes.Clone(prefix), uint64(hotStart)))
	lo := string(binary.BigEndian.AppendUint64(bytes.Clone(prefix), uint64(from)))
	hi := string(binary.BigEndian.AppendUint64(bytes.Clone(prefix), uint64(w.to.UnixNano())+1))
	rows := make(map[string][]byte)
	h := &e.hot
	h.mu.RLock()
	for k := range h.bySeries[q] {
		if k >= hotLo && k < hi {
			rows[k] = h.values[k]
		}
	}
	h.mu.RUnlock()
	e.mu.Lock()
	s, _ := e.store.(*boltMetrics)
	e.mu.Unlock()
	if short {
		err = nil
	} else if s == nil {
		err = errors.New("история на диске недоступна")
	} else {
		err = s.db.View(func(tx *bolt.Tx) error {
			b := tx.Bucket([]byte(metricSchema))
			if b == nil {
				return errMetricsSchema
			}
			c := b.Cursor()
			k, v := c.Seek([]byte(hi))
			if k == nil {
				k, v = c.Last()
			} else {
				k, v = c.Prev()
			}
			used := 0
			for n := 0; k != nil && bytes.Compare(k, []byte(lo)) >= 0 && n < limit; n++ {
				if err := ctx.Err(); err != nil {
					return err
				}
				used += len(k) + len(v)
				if used > budget {
					break
				}
				series, _, parseErr := parseMetricKey(k)
				if parseErr != nil || series != q || !validMetric(q, k, v) {
					return errMetricIdentity
				}
				if _, exists := rows[string(k)]; !exists {
					rows[string(k)] = bytes.Clone(v)
				}
				k, v = c.Prev()
			}
			return nil
		})
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if e.cluster(q.profileKey()) != q.cluster {
		return nil, errMetricIdentity
	}
	keys := make([]string, 0, len(rows))
	for key := range rows {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	var result [][]byte
	used := 0
	for i := len(keys) - 1; i >= 0 && len(result) < limit; i-- {
		v := rows[keys[i]]
		used += len(v)
		if used > budget {
			break
		}
		result = append(result, bytes.Clone(v))
	}
	for i, j := 0, len(result)-1; i < j; i, j = i+1, j-1 {
		result[i], result[j] = result[j], result[i]
	}
	return result, err
}
