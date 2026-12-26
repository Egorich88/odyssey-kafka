package main

import "time"

// Один экземпляр обслуживает только один профиль и ревизию. Точки после
// добавления неизменяемы. GetAll возвращает собственный срез в порядке источника.
type metricWriter[T any] interface{ Add(T) }
type hotHistory[T any] interface {
	metricWriter[T]
	GetAll() []T
}

// Обе границы включены. Время измерения и время пакета не взаимозаменяемы.
type historyWindow struct {
	from, to time.Time
}

func (w historyWindow) contains(at time.Time) bool {
	return !at.Before(w.from) && !at.After(w.to)
}

// Графики Overview допускают прежние точки без даты, журнал событий их пропускает.
func windowPoints[T any](points []T, w historyWindow, timestamp func(T) int64, keepUndated bool) []T {
	out := make([]T, 0, len(points))
	if w.to.Before(w.from) {
		return out
	}
	for _, p := range points {
		ts := timestamp(p)
		if ts == 0 {
			if !keepUndated {
				continue
			}
		} else if !w.contains(time.UnixMilli(ts)) {
			continue
		}
		out = append(out, p)
	}
	return out
}

// Для SSH и JMX блокировкой владеет monitorService. Снимок и состояние
// опроса изменяются вместе под m.mu. Здесь нет ввода-вывода.
func (series *monitorSeries) Add(p monitorPoint) {
	series.points[series.count%len(series.points)] = p
	series.count++
}

type jmxRAM struct {
	runtime *jmxRuntime
	key     string
}

func (h jmxRAM) Add(p jmxSample) {
	r := h.runtime
	r.history = append(r.history, jmxRecord{h.key, p})
	r.size += len(p.Values)
	for len(r.history) > 2400 || r.size > 64000 {
		r.size -= len(r.history[0].point.Values)
		r.history[0] = jmxRecord{}
		r.history = r.history[1:]
	}
}

func (h jmxRAM) read(w historyWindow) []jmxSample {
	result := make([]jmxSample, 0)
	for _, r := range h.runtime.history {
		if r.key == h.key && w.contains(r.point.At) {
			result = append(result, r.point)
		}
	}
	return result
}
