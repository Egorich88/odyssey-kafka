package main

import (
	"bytes"
	"encoding/json"
	"time"

	bolt "go.etcd.io/bbolt"
)

// Среднее вычисляется из суммы и веса. Для скорости вес — длительность
// реального замера в секундах, для gauge и lag — число наблюдений.
type metricSummary struct {
	Min, Max, Last, Sum, Weight float64
	Count                       uint64
	Rate                        bool
}

func (s metricSummary) average() float64 { return s.Sum / s.Weight }
func (s metricSummary) merge(t metricSummary) metricSummary {
	if s.Count == 0 {
		return t
	}
	s.Min = min(s.Min, t.Min)
	s.Max = max(s.Max, t.Max)
	s.Last = t.Last
	s.Sum += t.Sum
	s.Weight += t.Weight
	s.Count += t.Count
	return s
}

type stateChange struct {
	At              int64
	Status, Process string
}

// Служебные поля остаются в БД. Sample всегда имеет форму исходного DTO.
type metricFrame struct {
	Sample  json.RawMessage          `json:"sample"`
	Seconds float64                  `json:"seconds,omitempty"`
	Rates   []string                 `json:"rates,omitempty"`
	Width   int64                    `json:"width,omitempty"`
	First   int64                    `json:"first,omitempty"`
	Stats   map[string]metricSummary `json:"stats,omitempty"`
	Changes []stateChange            `json:"changes,omitempty"`
}

func (e *metricEngine) submitTimed(key, family, series string, at time.Time, p any, seconds float64, rates []string) {
	if e != nil {
		e.submit(key, family, series, at, timedMetric(p, seconds, rates))
	}
}

func timedMetric(p any, seconds float64, rates []string) any {
	raw, err := json.Marshal(p)
	if err != nil {
		return p
	}
	return metricFrame{Sample: raw, Seconds: seconds, Rates: rates}
}

func decodeFrame(v []byte) metricFrame {
	var f metricFrame
	if !bytes.HasPrefix(v, []byte(`{"sample":`)) || json.Unmarshal(v, &f) != nil || len(f.Sample) == 0 {
		return metricFrame{Sample: v}
	}
	return f
}

func (f *metricFrame) transition(t stateChange) {
	if n := len(f.Changes); n > 0 {
		prev := f.Changes[n-1]
		if prev.Status == t.Status && prev.Process == t.Process {
			return
		}
	}
	f.Changes = append(f.Changes, t)
}

// Имена дисков, топиков и JMX-атрибутов не разбираются по разделителям.
func (f *metricFrame) measure(family string, at int64) bool {
	if f.Width != 0 {
		if f.Stats == nil {
			f.Stats = make(map[string]metricSummary)
		}
		return f.First > 0 && f.First <= at
	}
	f.First = at
	f.Stats = make(map[string]metricSummary)
	add := func(key string, value float64, rate bool) {
		w := 1.0
		if rate {
			w = f.Seconds
		}
		f.Stats[key] = metricSummary{value, value, value, value * w, w, 1, rate}
	}
	switch family {
	case "throughput":
		var p struct{ Incoming, Outgoing *float64 }
		if json.Unmarshal(f.Sample, &p) != nil || p.Incoming == nil || p.Outgoing == nil || f.Seconds <= 0 {
			return false
		}
		add("incoming", *p.Incoming, true)
		add("outgoing", *p.Outgoing, true)
	case "topic":
		var p struct{ Value *float64 }
		if json.Unmarshal(f.Sample, &p) != nil || p.Value == nil || f.Seconds <= 0 {
			return false
		}
		add("value", *p.Value, true)
	case "lag":
		var p struct {
			Value  *int64
			Topics map[string]int64
		}
		if json.Unmarshal(f.Sample, &p) != nil || p.Value == nil || *p.Value < 0 {
			return false
		}
		add("value", float64(*p.Value), false)
		for name, n := range p.Topics {
			if n >= 0 {
				add("topic:"+name, float64(n), false)
			}
		}
	case "ssh":
		var p monitorPoint
		if json.Unmarshal(f.Sample, &p) != nil || p.Status == "" {
			return false
		}
		state := stateChange{At: at, Status: p.Status}
		if p.Process != nil {
			state.Process = p.Process.State
			if p.Process.Uptime != nil {
				add("uptime", float64(*p.Process.Uptime), false)
			}
		}
		f.transition(state)
		if p.CPU != nil {
			add("cpu", *p.CPU, false)
		}
		if p.Cores > 0 {
			add("cores", float64(p.Cores), false)
		}
		if p.RAMUsed != nil {
			add("ramUsed", float64(*p.RAMUsed), false)
		}
		if p.RAMTotal > 0 {
			add("ramTotal", float64(p.RAMTotal), false)
		}
		if p.RAMUsed != nil && p.RAMTotal > 0 {
			add("memory", 100*float64(*p.RAMUsed)/float64(p.RAMTotal), false)
		}
		var used, total float64
		for path, d := range p.Filesystems {
			used += float64(d.Used)
			total += float64(d.Total)
			add("used:"+path, float64(d.Used), false)
			add("total:"+path, float64(d.Total), false)
			add("available:"+path, float64(d.Available), false)
		}
		if total > 0 {
			add("disk", 100*used/total, false)
		}
		if (p.RX != nil || p.TX != nil) && f.Seconds <= 0 {
			return false
		}
		if p.RX != nil {
			add("rx", *p.RX, true)
		}
		if p.TX != nil {
			add("tx", *p.TX, true)
		}
	case "jmx":
		var p jmxSample
		if json.Unmarshal(f.Sample, &p) != nil || p.Status == "" {
			return false
		}
		f.transition(stateChange{At: at, Status: p.Status})
		for key, v := range p.Values {
			add(key, v, false)
		}
		for _, key := range f.Rates {
			if v, ok := p.Values[key]; ok {
				if f.Seconds <= 0 {
					return false
				}
				add(key, v, true)
			}
		}
	default:
		return false
	}
	return true
}

func (f *metricFrame) combine(t metricFrame) bool {
	for key, v := range t.Stats {
		old := f.Stats[key]
		if old.Count != 0 && old.Rate != v.Rate {
			return false
		}
		f.Stats[key] = old.merge(v)
	}
	for _, c := range t.Changes {
		f.transition(c)
	}
	f.Sample = t.Sample
	return true
}

// Для существующих графиков возвращаем последнее состояние и значения.
// Для скоростей подставляем взвешенную интенсивность только в имеющиеся поля.
func (f *metricFrame) project(family string) error {
	var point any
	switch family {
	case "throughput":
		var p DashboardThroughputPoint
		if err := json.Unmarshal(f.Sample, &p); err != nil {
			return err
		}
		p.Incoming = f.Stats["incoming"].average()
		p.Outgoing = f.Stats["outgoing"].average()
		point = p
	case "topic":
		var p TopicsPanelPoint
		if err := json.Unmarshal(f.Sample, &p); err != nil {
			return err
		}
		p.Value = f.Stats["value"].average()
		point = p
	case "ssh":
		var p monitorPoint
		if err := json.Unmarshal(f.Sample, &p); err != nil {
			return err
		}
		if p.RX != nil {
			*p.RX = f.Stats["rx"].average()
		}
		if p.TX != nil {
			*p.TX = f.Stats["tx"].average()
		}
		point = p
	case "jmx":
		var p jmxSample
		if err := json.Unmarshal(f.Sample, &p); err != nil {
			return err
		}
		for k := range p.Values {
			if v := f.Stats[k]; v.Rate {
				p.Values[k] = v.average()
			}
		}
		point = p
	default:
		return nil
	}
	raw, err := json.Marshal(point)
	f.Sample = raw
	return err
}

// Переходим на следующий уровень только для полностью закрытого окна UTC.
func metricWidth(now time.Time, at int64) int64 {
	for _, tier := range []struct{ age, width time.Duration }{{24 * time.Hour, 5 * time.Minute}, {time.Hour, time.Minute}} {
		w := int64(tier.width)
		if at/w < now.Add(-tier.age).UnixNano()/w {
			return w
		}
	}
	return 0
}

type metricReplacement struct {
	old   []metricRecord
	value []byte
}

func rollMetrics(rows []metricRecord, now time.Time) []metricReplacement {
	var changes []metricReplacement
	for len(rows) > 0 {
		first := rows[0]
		rows = rows[1:]
		q, at, err := parseMetricKey(first.key)
		width := metricWidth(now, at)
		if err != nil || width == 0 || q.family == "events" {
			continue
		}
		f := decodeFrame(first.value)
		if f.Width > width || !f.measure(q.family, at) {
			continue
		}
		group := []metricRecord{first}
		ok := true
		for len(rows) > 0 {
			next, ts, err := parseMetricKey(rows[0].key)
			if err != nil || next != q || ts/width != at/width {
				break
			}
			t := decodeFrame(rows[0].value)
			if !t.measure(q.family, ts) || t.First/width != at/width || t.Width > width {
				break
			}
			if !f.combine(t) {
				ok = false
				break
			}
			group = append(group, rows[0])
			rows = rows[1:]
		}
		if !ok || len(group) == 1 && f.Width == width {
			continue
		}
		f.Width = width
		f.Seconds = 0
		f.Rates = nil
		if f.project(q.family) != nil {
			continue
		}
		v, err := json.Marshal(f)
		if err == nil && len(v) <= maxMetricValue {
			changes = append(changes, metricReplacement{group, v})
		}
	}
	return changes
}

// Замена и удаление исходных точек атомарны. Между View и Update нет
// второго писателя. При прерывании до фиксации сохраняются исходные точки.
func applyRollups(b *bolt.Bucket, changes []metricReplacement) error {
	for _, change := range changes {
		last := len(change.old) - 1
		for _, r := range change.old[:last] {
			if err := b.Delete(r.key); err != nil {
				return err
			}
		}
		if err := b.Put(change.old[last].key, change.value); err != nil {
			return err
		}
	}
	return nil
}

// Повторно поступившая точка уже свёрнутого интервала не меняет статистику.
func coveredMetric(b *bolt.Bucket, key []byte) bool {
	q, at, err := parseMetricKey(key)
	if err != nil || q.family == "events" {
		return false
	}
	k, v := b.Cursor().Seek(key)
	if k == nil || !bytes.HasPrefix(k, key[:len(key)-8]) {
		return false
	}
	f := decodeFrame(v)
	return f.Width > 0 && f.First <= at
}
