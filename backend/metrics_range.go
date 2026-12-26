/*
 * Copyright 2026 Egor Khomenko (Egorich88)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 */

package main

import (
	"net/http"
	"net/url"
	"time"
)

// Устанавливается при старте до регистрации HTTP-обработчиков.
var activeHistoryWindow = communityHours * time.Hour

// metricRange возвращает границы периода для исторических метрик Overview.
//
// В 4.2.35 фильтрация выполняется на сервере по Timestamp, а не по строке
// вида 15:04:05. Это важно для периодов длиннее одного часа и для перехода
// через полночь.
func metricRange(r *http.Request) (time.Time, time.Time) {
	now := time.Now()
	retention := activeHistoryWindow
	if persistentMetrics != nil {
		retention = persistentMetrics.cfg.retention()
	}
	cutoff := now.Add(-retention)

	// Ошибочный запрос нельзя подменять историей за сутки.
	invalid := func() (time.Time, time.Time) { return time.Time{}, time.Time{} }
	if len(r.URL.RawQuery) > 2048 {
		return invalid()
	}
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(query["range"]) > 1 {
		return invalid()
	}
	if query.Has("from") || query.Has("to") || query.Get("range") == "absolute" {
		if len(query["from"]) != 1 || len(query["to"]) != 1 {
			return invalid()
		}
		from, fe := time.Parse(time.RFC3339Nano, query.Get("from"))
		to, te := time.Parse(time.RFC3339Nano, query.Get("to"))
		if fe != nil || te != nil || !from.Before(to) || to.After(now) {
			return invalid()
		}
		if from.Before(cutoff) {
			from = cutoff
		}
		return from, to
	}

	durations := map[string]time.Duration{
		"5m":  5 * time.Minute,
		"15m": 15 * time.Minute,
		"30m": 30 * time.Minute,
		"1h":  time.Hour,
		"3h":  3 * time.Hour,
		"6h":  6 * time.Hour,
		"12h": 12 * time.Hour,
		"24h": 24 * time.Hour,
		"72h": communityHours * time.Hour,
		"7d":  communityHours * time.Hour,
		"30d": communityHours * time.Hour,
	}

	if duration, ok := durations[query.Get("range")]; ok {
		return now.Add(-min(duration, retention)), now
	}

	if query.Get("range") != "" {
		return invalid()
	}
	return now.Add(-min(24*time.Hour, retention)), now
}
