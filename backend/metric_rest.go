package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"sort"
	"strconv"
	"strings"
	"time"

	bolt "go.etcd.io/bbolt"
)

type historicalStat struct {
	Min   float64 `json:"min"`
	Max   float64 `json:"max"`
	Avg   float64 `json:"avg"`
	Last  float64 `json:"last"`
	Count uint64  `json:"count"`
}
type historicalFields struct {
	Statistics map[string]historicalStat `json:"statistics,omitempty"`
	Resolution int64                     `json:"resolution,omitempty"`
}

func (h *historicalFields) attach(f metricFrame) {
	h.Resolution = f.Width / int64(time.Second)
	for k, v := range f.Stats {
		if v.Weight <= 0 || v.Count == 0 {
			continue
		}
		if h.Statistics == nil {
			h.Statistics = make(map[string]historicalStat)
		}
		h.Statistics[k] = historicalStat{v.Min, v.Max, v.average(), v.Last, v.Count}
	}
}

type historyID struct {
	series string
	at     int64
	event  [32]byte
}

func pointID(p any) historyID {
	var id historyID
	switch v := p.(type) {
	case DashboardThroughputPoint:
		id.series = "cluster"
		id.at = time.UnixMilli(v.Timestamp).UnixNano()
	case TopicsPanelPoint:
		id.series = v.Topic
		id.at = time.UnixMilli(v.Timestamp).UnixNano()
	case LagPoint:
		id.series = v.Group
		id.at = time.UnixMilli(v.Timestamp).UnixNano()
	case DashboardEvent:
		id.series = "cluster"
		id.at = time.UnixMilli(v.Timestamp).UnixNano()
		raw, _ := json.Marshal(storedEvent(v))
		id.event = sha256.Sum256(raw)
	case monitorPoint:
		id.at = v.At.UnixNano()
	case jmxSample:
		id.at = v.At.UnixNano()
		id.series = strconv.Itoa(int(v.BrokerID))
	}
	return id
}

// На диске остаются и ряды, которых после перезапуска ещё нет в RAM.
// Переходим к следующему префиксу одним Seek без обхода всех измерений.
func (e *metricEngine) discover(ctx context.Context, q metricSeries, short bool) []string {
	if q.series != "" {
		return []string{q.series}
	}
	q.series = "x"
	p, err := q.prefix()
	if err != nil {
		return nil
	}
	prefix := p[:len(p)-3]
	names := map[string]bool{}
	const maxSeries = 512
	e.hot.mu.RLock()
	for series := range e.hot.bySeries {
		if series.profile == q.profile && series.cluster == q.cluster && series.revision == q.revision && series.family == q.family {
			names[series.series] = true
			if len(names) >= maxSeries {
				break
			}
		}
	}
	e.hot.mu.RUnlock()
	e.mu.Lock()
	s, _ := e.store.(*boltMetrics)
	e.mu.Unlock()
	if !short && s != nil {
		_ = s.db.View(func(tx *bolt.Tx) error {
			b := tx.Bucket([]byte(metricSchema))
			if b == nil {
				return errMetricsSchema
			}
			c := b.Cursor()
			for k, _ := c.Seek(prefix); bytes.HasPrefix(k, prefix) && len(names) < maxSeries; {
				if err := ctx.Err(); err != nil {
					return err
				}
				series, _, err := parseMetricKey(k)
				if err != nil {
					return err
				}
				names[series.series] = true
				next, err := series.prefix()
				if err != nil {
					return err
				}
				k, _ = c.Seek(append(next, 0xff))
			}
			return nil
		})
	}
	out := make([]string, 0, len(names))
	for k := range names {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

type coveredWindow struct{ first, last int64 }

// Сборщики уже отдали снимок без удержания своих mutex. На коротком
// диапазоне используем этот снимок и восстановленный горячий индекс.
func mergedHistory[T any](ctx context.Context, e *metricEngine, key, family, series string, w historyWindow, live []T) []T {
	return mergedLimited(ctx, e, key, family, series, w, live, 10000, metricQueryBytes)
}
func mergedLimited[T any](ctx context.Context, e *metricEngine, key, family, series string, w historyWindow, live []T, limit, budget int) []T {
	if e == nil {
		return live
	}
	profile, rev, _ := strings.Cut(key, ":")
	revision, err := strconv.ParseUint(rev, 10, 64)
	cluster := e.cluster(key)
	if err != nil || cluster == "" || ctx.Err() != nil {
		return live
	}
	q := metricSeries{profile, cluster, revision, family, series}
	now := time.Now()
	short := w.to.Sub(w.from) <= min(time.Hour, e.cfg.hotWindow) && now.Sub(w.to) < time.Second
	names := e.discover(ctx, q, short)
	if len(names) == 0 {
		return live
	}
	points := make(map[historyID]T)
	covered := make(map[string][]coveredWindow)
	perSeries := limit / len(names)
	for pos, name := range names {
		if ctx.Err() != nil || budget <= 0 {
			break
		}
		q.series = name
		rows, _ := e.queryRange(ctx, q, w, perSeries, short, budget/(len(names)-pos))
		for _, v := range rows {
			if ctx.Err() != nil {
				return live
			}
			budget -= len(v)
			frame := decodeFrame(v)
			var p T
			if json.Unmarshal(frame.Sample, &p) != nil {
				continue
			}
			id := pointID(p)
			if family == "ssh" {
				id.series = series
			}
			if id.series != name || !w.contains(time.Unix(0, id.at)) {
				continue
			}
			if frame.Width > 0 {
				if point, ok := any(&p).(interface{ attach(metricFrame) }); ok {
					point.attach(frame)
				}
				covered[name] = append(covered[name], coveredWindow{frame.First, id.at})
			}
			points[id] = p
		}
	}
	if ctx.Err() != nil || cluster != e.cluster(key) {
		return live
	}
	if len(live) > limit {
		sort.SliceStable(live, func(i, j int) bool { return pointID(live[i]).at < pointID(live[j]).at })
		live = live[len(live)-limit:]
	}
	for _, p := range live {
		id := pointID(p)
		if family == "ssh" {
			id.series = series
		}
		windows := covered[id.series]
		i := sort.Search(len(windows), func(i int) bool { return windows[i].last >= id.at })
		if i < len(windows) && windows[i].first <= id.at {
			continue
		}
		points[id] = p
	}
	ids := make([]historyID, 0, len(points))
	for id := range points {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool {
		a, b := ids[i], ids[j]
		if a.at != b.at {
			return a.at < b.at
		}
		if a.series != b.series {
			return a.series < b.series
		}
		return bytes.Compare(a.event[:], b.event[:]) < 0
	})
	if len(ids) > limit {
		ids = ids[len(ids)-limit:]
	}
	out := make([]T, 0, len(ids))
	for _, id := range ids {
		out = append(out, points[id])
	}
	// Контракт журнала — новые события сверху.
	if family == "events" {
		for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
			out[i], out[j] = out[j], out[i]
		}
	}
	return out
}
