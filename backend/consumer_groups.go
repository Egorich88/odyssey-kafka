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

// consumer_groups.go содержит API для страницы Consumer Groups.
// Здесь frontend получает реальные данные Kafka:
// - список групп;
// - состояние и protocol;
// - coordinator;
// - topics и количество partition;
// - участников группы;
// - текущие offsets и lag.
package main

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"strings"
)

// ConsumerGroupSummary — строка основной таблицы Consumer Groups.
type ConsumerGroupSummary struct {
	Name        string   `json:"name"`
	State       string   `json:"state"`
	Lag         int64    `json:"lag"`
	Members     int      `json:"members"`
	Coordinator string   `json:"coordinator"`
	Topics      []string `json:"topics"`
	Partitions  int      `json:"partitions"`
	Protocol    string   `json:"protocol"`
}

// ConsumerGroupMemberResponse — реальный участник consumer group.
type ConsumerGroupMemberResponse struct {
	ID         string   `json:"id"`
	ClientID   string   `json:"clientId"`
	Host       string   `json:"host"`
	Partitions []string `json:"partitions"`
}

// ConsumerGroupOffsetResponse — offset конкретной topic/partition.
type ConsumerGroupOffsetResponse struct {
	Topic         string `json:"topic"`
	Partition     int32  `json:"partition"`
	CurrentOffset int64  `json:"currentOffset"`
	EndOffset     int64  `json:"endOffset"`
	Lag           int64  `json:"lag"`
}

// ConsumerGroupDetailsResponse — подробная информация выбранной группы.
type ConsumerGroupDetailsResponse struct {
	ConsumerGroupSummary
	MembersDetail []ConsumerGroupMemberResponse `json:"membersDetail"`
	Offsets       []ConsumerGroupOffsetResponse `json:"offsets"`
}

func writeConsumerGroupsJSON(w http.ResponseWriter, value interface{}) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}

// getConsumerGroupsHandler возвращает реальные группы для основной таблицы.
func getConsumerGroupsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}

	bootstrap := getProfileKeyFromRequest(r)
	ctx, cancel := context.WithTimeout(r.Context(), kafkaReadTimeout)
	defer cancel()
	groups, err := kafkaProviders.groupProvider.OpenGroups(ctx, bootstrap)
	if err != nil {
		sendJSONError(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer groups.Close()
	groupsMap, err := groups.Names()
	if err != nil {
		sendJSONError(w, "Ошибка получения Consumer Groups: "+err.Error(), http.StatusInternalServerError)
		return
	}

	result := make([]ConsumerGroupSummary, 0, len(groupsMap))
	for groupName := range groupsMap {
		summary, summaryErr := groups.Summary(groupName)
		if summaryErr != nil {
			continue
		}
		result = append(result, summary)
	}

	sort.Slice(result, func(i, j int) bool {
		return strings.ToLower(result[i].Name) < strings.ToLower(result[j].Name)
	})

	writeConsumerGroupsJSON(w, result)
}

// getConsumerGroupDetailsHandler возвращает реальное содержимое Members/Offsets.
func getConsumerGroupDetailsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}

	prefix := "/api/consumer-groups/"
	if !strings.HasPrefix(r.URL.Path, prefix) {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	groupName := strings.TrimPrefix(r.URL.Path, prefix)
	if groupName == "" {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	bootstrap := getProfileKeyFromRequest(r)
	ctx, cancel := context.WithTimeout(r.Context(), kafkaReadTimeout)
	defer cancel()
	groups, err := kafkaProviders.groupProvider.OpenGroups(ctx, bootstrap)
	if err != nil {
		sendJSONError(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer groups.Close()
	details, err := groups.Details(groupName)
	if err != nil {
		sendJSONError(w, "Не удалось получить данные группы: "+err.Error(), http.StatusInternalServerError)
		return
	}

	writeConsumerGroupsJSON(w, details)
}

func normalizeConsumerGroupState(state string) string {
	switch state {
	case "PreparingRebalance", "CompletingRebalance":
		return "Rebalancing"
	case "Stable", "Rebalancing", "Dead", "Empty":
		return state
	default:
		if state == "" {
			return "Empty"
		}
		return state
	}
}

func itoa32(value int32) string {
	return strconv.FormatInt(int64(value), 10)
}

type consumerGroupNotFoundError struct {
	groupName string
}

func (e *consumerGroupNotFoundError) Error() string {
	return "Consumer Group не найдена: " + e.groupName
}
