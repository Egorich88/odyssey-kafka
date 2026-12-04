package main

import "time"

// Один замер одного брокера. Целые счётчики храним без потери точности,
// в том числе при значениях выше 2^53. Время старта идентифицирует JVM.
type jmxCounters struct {
	at          time.Time
	startMillis int64
	counts      map[string]uint64
}

// При смене JVM, пропуске замера или сбросе счётчика нужна новая база.
// Нулевой прирост для пары корректных замеров является измеренным нулём.
func (next jmxCounters) rates(previous jmxCounters, maxGap time.Duration) map[string]float64 {
	rates := make(map[string]float64)
	elapsed := next.at.Sub(previous.at)
	if previous.at.IsZero() || next.startMillis <= 0 || next.startMillis != previous.startMillis || elapsed <= 0 || elapsed > maxGap {
		return rates
	}
	for key, value := range next.counts {
		old, ok := previous.counts[key]
		if ok && value >= old {
			rates[key] = float64(value-old) / elapsed.Seconds()
		}
	}
	return rates
}
