/*
 * Copyright 2026 Egor Khomenko (Egorich88)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// =============================================================================
// Файл: consumer_lag_panel.go
// =============================================================================
// Назначение:
//   REST API и фоновый сборщик данных для панели Consumer Lag на странице
//   Overview. График хранит историю lag, а таблица дополнительно показывает
//   связку Consumer Group + Topic, текущее состояние группы, изменение lag
//   и время последней активности.
//
// Важно:
//   Kafka предоставляет состояние Consumer Group на уровне группы, а не
//   отдельного топика. Поэтому статус в строке Group + Topic отражает
//   фактическое состояние всей Consumer Group.
// =============================================================================

package main

import (
	"context"
	"encoding/json"
	"log"
	"maps"
	"net/http"
	"sort"
	"sync"
	"time"
)

// =============================================================================
// Модели данных
// =============================================================================

// LagPoint — точка графика одной Consumer Group с разбивкой lag по топикам.
type LagPoint struct {
	historicalFields
	Time      string           `json:"time"`
	Timestamp int64            `json:"timestamp"`
	Group     string           `json:"group"`
	Value     int64            `json:"value"`
	Topics    map[string]int64 `json:"topics"`
}

// ConsumerLagRow — текущая строка таблицы Group + Topic.
type ConsumerLagRow struct {
	Group        string `json:"group"`
	Topic        string `json:"topic"`
	Status       string `json:"status"`
	Lag          int64  `json:"lag"`
	Change       int64  `json:"change"`
	LastActivity string `json:"lastActivity,omitempty"`
	Members      int    `json:"members"`
}

// LagResponse — ответ API графика и таблицы.
type LagResponse struct {
	Points []LagPoint       `json:"points"`
	Rows   []ConsumerLagRow `json:"rows"`
}

// =============================================================================
// Кольцевой буфер истории
// =============================================================================

type lagRingBuffer struct {
	points []LagPoint
	idx    int
	full   bool
	mu     sync.RWMutex
}

type lagMetricsStorage struct {
	mu   sync.RWMutex
	data map[string]*lagRingBuffer
	size int
}

func newLagMetricsStorage(bufferSize int) *lagMetricsStorage {
	return &lagMetricsStorage{
		data: make(map[string]*lagRingBuffer),
		size: bufferSize,
	}
}

func (s *lagMetricsStorage) getOrCreateBuffer(group string) *lagRingBuffer {
	s.mu.RLock()
	buf, exists := s.data[group]
	s.mu.RUnlock()
	if exists {
		return buf
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if buf, exists = s.data[group]; exists {
		return buf
	}

	buf = &lagRingBuffer{
		points: make([]LagPoint, s.size),
	}
	s.data[group] = buf
	return buf
}

func (s *lagMetricsStorage) Add(point LagPoint) {
	point.Topics = maps.Clone(point.Topics)
	buf := s.getOrCreateBuffer(point.Group)
	buf.mu.Lock()
	defer buf.mu.Unlock()

	buf.points[buf.idx] = point
	buf.idx = (buf.idx + 1) % s.size
	if buf.idx == 0 {
		buf.full = true
	}
}

func (s *lagMetricsStorage) GetAll() []LagPoint {
	s.mu.RLock()
	defer s.mu.RUnlock()

	result := make([]LagPoint, 0)

	for group, buf := range s.data {
		buf.mu.RLock()

		n := s.size
		if !buf.full {
			n = buf.idx
		}

		start := buf.idx - n
		if start < 0 {
			start += s.size
		}

		for i := 0; i < n; i++ {
			point := buf.points[(start+i)%s.size]
			if point.Time != "" {
				if point.Group == "" {
					point.Group = group
				}
				result = append(result, point)
			}
		}

		buf.mu.RUnlock()
	}

	return result
}

// =============================================================================
// Сборщик истории lag
// =============================================================================

type LagCollector struct {
	storage   hotHistory[LagPoint]
	bootstrap string
	mu        sync.Mutex
	stopChan  chan struct{}
	interval  time.Duration
}

func NewLagCollector(bootstrap string, bufferSize int, interval time.Duration) *LagCollector {
	return &LagCollector{
		storage:   newLagMetricsStorage(bufferSize),
		bootstrap: bootstrap,
		stopChan:  make(chan struct{}),
		interval:  interval,
	}
}

func (lc *LagCollector) Start() {
	go func() {
		ticker := time.NewTicker(lc.interval)
		defer ticker.Stop()

		for {
			select {
			case <-ticker.C:
				lc.collect()
			case <-lc.stopChan:
				log.Printf("[LagCollector] остановлен для bootstrap %s", lc.bootstrap)
				return
			}
		}
	}()
}

func (lc *LagCollector) Stop() {
	close(lc.stopChan)
}

func (lc *LagCollector) collect() {
	lc.mu.Lock()
	defer lc.mu.Unlock()

	lagMap, topicsMap, err := lc.fetchConsumerLagsWithTopics()
	if err != nil {
		log.Printf("[LagCollector] ошибка получения lag: %v", err)
		return
	}

	now := time.Now()

	for group, totalLag := range lagMap {
		if totalLag < 0 {
			continue
		}

		point := LagPoint{
			Time:      now.Format("15:04:05"),
			Timestamp: now.UnixMilli(),
			Group:     group,
			Value:     totalLag,
			Topics:    topicsMap[group],
		}
		lc.storage.Add(point)
		persistentMetrics.submit(lc.bootstrap, "lag", group, time.UnixMilli(point.Timestamp), point)
	}
}

// Нулевой lag достоверен только при известных смещениях всех партиций топика.
func measuredTopicLag(client TopicReader, topic string, partitions map[int32]int64) (int64, bool) {
	var lag int64
	for partition, committed := range partitions {
		if committed < 0 {
			return 0, false
		}
		end, err := client.EndOffset(topic, partition)
		if err != nil || end < 0 {
			return 0, false
		}
		lag += max(0, end-committed)
	}
	return lag, len(partitions) > 0
}

func (lc *LagCollector) fetchConsumerLagsWithTopics() (
	map[string]int64,
	map[string]map[string]int64,
	error,
) {
	ctx, cancel := context.WithTimeout(context.Background(), kafkaReadTimeout)
	defer cancel()
	admin, err := kafkaProviders.groupMetricsProvider.OpenGroupMetrics(ctx, lc.bootstrap)
	if err != nil {
		return nil, nil, err
	}
	defer admin.Close()

	client, err := kafkaProviders.topicReaders.OpenTopics(ctx, lc.bootstrap)
	if err != nil {
		return nil, nil, err
	}
	defer client.Close()

	groupsMap, err := admin.ListConsumerGroups()
	if err != nil {
		return nil, nil, err
	}

	result := make(map[string]int64)
	topicsResult := make(map[string]map[string]int64)

	for groupName := range groupsMap {
		offsets, err := admin.Offsets(groupName)
		if err != nil {
			continue
		}

		var totalLag int64
		groupTopics := make(map[string]int64)
		for topic, partitions := range offsets {
			n, valid := measuredTopicLag(client, topic, partitions)
			if !valid {
				break
			}
			groupTopics[topic] = n
			totalLag += n
		}
		if len(groupTopics) == 0 || len(groupTopics) != len(offsets) {
			continue
		}
		result[groupName] = totalLag
		topicsResult[groupName] = groupTopics
	}

	return result, topicsResult, nil
}

// =============================================================================
// Текущие строки таблицы Group + Topic
// =============================================================================

type consumerLagSnapshot struct {
	Lag          int64
	Status       string
	LastActiveAt time.Time
	ObservedAt   time.Time
}

var (
	consumerLagStateMu sync.Mutex
	consumerLagState   = make(map[string]map[string]consumerLagSnapshot)
)

func getConsumerLagState(bootstrap string) map[string]consumerLagSnapshot {
	if _, revision := kafkaAuthProfileSnapshot(bootstrap); revision == 0 {
		return make(map[string]consumerLagSnapshot)
	}
	state, ok := consumerLagState[bootstrap]
	if !ok {
		state = make(map[string]consumerLagSnapshot)
		consumerLagState[bootstrap] = state
	}
	return state
}

// collectConsumerLagRows получает актуальные state, lag и метаданные
// Consumer Groups одним проходом по Admin API.
func collectConsumerLagRows(parent context.Context, bootstrap string) ([]ConsumerLagRow, error) {
	observed := time.Now()
	ctx, cancel := context.WithTimeout(parent, kafkaReadTimeout)
	defer cancel()
	admin, err := kafkaProviders.groupMetricsProvider.OpenGroupMetrics(ctx, bootstrap)
	if err != nil {
		return nil, err
	}
	defer admin.Close()

	client, err := kafkaProviders.topicReaders.OpenTopics(ctx, bootstrap)
	if err != nil {
		return nil, err
	}
	defer client.Close()

	groupsMap, err := admin.ListConsumerGroups()
	if err != nil {
		return nil, err
	}

	rows := make([]ConsumerLagRow, 0)

	for groupName := range groupsMap {
		description, err := admin.Measurement(groupName)
		if err != nil || description == nil {
			continue
		}

		status := normalizeConsumerGroupState(description.State)
		members := description.Members

		offsets, err := admin.Offsets(groupName)
		if err != nil {
			continue
		}

		for topic, partitions := range offsets {
			lag, valid := measuredTopicLag(client, topic, partitions)
			if !valid {
				continue
			}
			rows = append(rows, ConsumerLagRow{Group: groupName, Topic: topic, Status: status, Lag: lag, Members: members})
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	applyLagSnapshot(bootstrap, observed, rows)
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Group == rows[j].Group {
			return rows[i].Topic < rows[j].Topic
		}
		return rows[i].Group < rows[j].Group
	})

	return rows, nil
}

// Сетевой обход завершён до блокировки. Повторно проверяем ревизию
// внутри getConsumerLagState, чтобы не восстановить удалённую историю.
func applyLagSnapshot(key string, observed time.Time, rows []ConsumerLagRow) {
	consumerLagStateMu.Lock()
	defer consumerLagStateMu.Unlock()
	cache := getConsumerLagState(key)
	for i := range rows {
		row := &rows[i]
		id := row.Group + "\x00" + row.Topic
		prev, exists := cache[id]
		if exists && !observed.Before(prev.ObservedAt) {
			row.Change = row.Lag - prev.Lag
		}
		active := prev.LastActiveAt
		if !observed.Before(prev.ObservedAt) {
			if row.Members > 0 && row.Status == "Stable" {
				active = observed
			}
			cache[id] = consumerLagSnapshot{Lag: row.Lag, Status: row.Status, LastActiveAt: active, ObservedAt: observed}
		}
		if !active.IsZero() {
			row.LastActivity = active.Format("15:04:05")
		}
	}
}

// Глобальный сборщик истории lag.
// Независимый сборщик для каждого Kafka bootstrap.
// Сборщики хранятся отдельно для каждого bootstrap: переключение не удаляет историю.
var (
	lagCollectorByBootstrap = make(map[string]*LagCollector)
	lagCollectorMu          sync.RWMutex
)

// ensureLagCollectorForBootstrap запускает сборщик один раз для каждого кластера.
func ensureLagCollectorForBootstrap(bootstrap string) {
	lagCollectorMu.Lock()
	defer lagCollectorMu.Unlock()
	if _, revision := kafkaAuthProfileSnapshot(bootstrap); revision == 0 {
		return
	}
	if lagCollectorByBootstrap[bootstrap] != nil {
		return
	}
	// Каждый кластер продолжает собирать данные даже после ухода с его страницы.
	log.Printf("[LagCollector] запускаем независимый сборщик для bootstrap: %s", bootstrap)
	c := NewLagCollector(bootstrap, 8640, 10*time.Second)
	lagCollectorByBootstrap[bootstrap] = c
	c.Start()
}

// =============================================================================
// HTTP API
// =============================================================================

// GetConsumerLagHandler — график lag + текущая таблица Group + Topic.
//
// Маршрут:
//
//	GET /api/overview/consumer-lag?range=15m|1h|6h|24h
//
// Ответ содержит:
//
//	points — исторические данные для графика;
//	rows   — текущие данные для таблицы.
func GetConsumerLagHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")

	bootstrap := getProfileKeyFromRequest(r)
	if bootstrap == "" {
		sendJSONError(w, "Bootstrap server not provided", http.StatusBadRequest)
		return
	}

	from, to := metricRange(r)
	if to.IsZero() {
		sendJSONError(w, "Некорректный диапазон истории", http.StatusBadRequest)
		return
	}
	ensureLagCollectorForBootstrap(bootstrap)

	lagCollectorMu.RLock()
	collector := lagCollectorByBootstrap[bootstrap]
	lagCollectorMu.RUnlock()

	if collector == nil {
		sendJSONError(w, "Сборщик lag не инициализирован", http.StatusInternalServerError)
		return
	}

	points := windowPoints(collector.storage.GetAll(), historyWindow{from, to}, func(p LagPoint) int64 { return p.Timestamp }, true)
	points = mergedHistory(r.Context(), persistentMetrics, bootstrap, "lag", "", historyWindow{from, to}, points)
	rows, rowsErr := collectConsumerLagRows(r.Context(), bootstrap)
	if rowsErr != nil {
		log.Printf("[GetConsumerLagHandler] ошибка получения таблицы: %v", rowsErr)
		rows = []ConsumerLagRow{}
	}

	_ = json.NewEncoder(w).Encode(LagResponse{
		Points: points,
		Rows:   rows,
	})
}
