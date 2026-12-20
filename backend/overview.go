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

// Package main предоставляет HTTP-обработчики для мониторинга Kafka-кластера.
// Эти эндпоинты используются страницей Dashboard (Обзор кластера).
package main

import (
	"context"
	"encoding/json"
	"net/http"
)

// =============================================================================
// Модели ответов API
// =============================================================================

// DashboardOverviewResponse содержит сводную информацию о состоянии кластера.
type DashboardOverviewResponse struct {
	Brokers               int   `json:"brokers"`        // количество брокеров
	Topics                int   `json:"topics"`         // количество топиков
	Partitions            int   `json:"partitions"`     // общее количество партиций
	ConsumerGroups        int   `json:"consumerGroups"` // количество полученных групп потребителей
	ConsumerGroupsPartial bool  `json:"consumerGroupsPartial,omitempty"`
	ControllerID          int32 `json:"controllerId"`    // ID текущего брокера-контроллера
	UnderReplicated       int   `json:"underReplicated"` // количество недореплицированных партиций
}

// DashboardBroker описывает один брокер Kafka.
type DashboardBroker struct {
	ID         int32  `json:"id"`         // идентификатор брокера
	Address    string `json:"address"`    // сетевой адрес (host:port)
	Controller bool   `json:"controller"` // является ли контроллером кластера
}

// DashboardBrokersResponse возвращает список брокеров.
type DashboardBrokersResponse struct {
	Brokers []DashboardBroker `json:"brokers"`
}

// DashboardConsumerGroup описывает группу потребителей.
type DashboardConsumerGroup struct {
	Name  string `json:"name"`  // название группы
	State string `json:"state"` // состояние (например, "Stable")
}

// DashboardConsumerGroupsResponse возвращает список групп потребителей.
type DashboardConsumerGroupsResponse struct {
	Groups  []DashboardConsumerGroup `json:"groups"`
	Partial bool                     `json:"partial,omitempty"`
}

// DashboardPartitionsResponse содержит общее количество партиций.
type DashboardPartitionsResponse struct {
	Total int `json:"total"`
}

// DashboardMessagesTotalResponse содержит общее количество сообщений во всём кластере.
type DashboardMessagesTotalResponse struct {
	Total int64 `json:"total"`
}

// =============================================================================
// HTTP-обработчики
// =============================================================================

// getDashboardMessagesTotalHandler возвращает общее количество сообщений во всех топиках.
// Оно вычисляется как сумма максимальных смещений (latest offset) по всем партициям.
func getDashboardMessagesTotalHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")

	ctx, cancel := context.WithTimeout(r.Context(), kafkaReadTimeout)
	defer cancel()
	result, err := kafkaProviders.dashboardProvider.MessagesTotal(ctx, getProfileKeyFromRequest(r))
	if err != nil {
		sendJSONError(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}

// getDashboardOverviewHandler возвращает агрегированную информацию о кластере:
// количество брокеров, топиков, партиций, consumer-групп, ID контроллера,
// а также число недореплицированных партиций.
func getDashboardOverviewHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")

	ctx, cancel := context.WithTimeout(r.Context(), kafkaReadTimeout)
	defer cancel()
	result, err := kafkaProviders.dashboardProvider.Overview(ctx, getProfileKeyFromRequest(r))
	if err != nil {
		sendJSONError(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}

// getDashboardBrokersHandler возвращает список всех брокеров кластера с указанием,
// является ли брокер контроллером.
func getDashboardBrokersHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")

	ctx, cancel := context.WithTimeout(r.Context(), kafkaReadTimeout)
	defer cancel()
	result, err := kafkaProviders.dashboardProvider.Brokers(ctx, getProfileKeyFromRequest(r))
	if err != nil {
		sendJSONError(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}

// getDashboardConsumerGroupsHandler возвращает список всех consumer-групп
// с их текущим состоянием.
func getDashboardConsumerGroupsHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")

	ctx, cancel := context.WithTimeout(r.Context(), kafkaReadTimeout)
	defer cancel()
	result, err := kafkaProviders.dashboardProvider.ConsumerGroups(ctx, getProfileKeyFromRequest(r))
	if err != nil {
		sendJSONError(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}

// getDashboardPartitionsHandler возвращает общее количество партиций во всех топиках.
func getDashboardPartitionsHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")

	ctx, cancel := context.WithTimeout(r.Context(), kafkaReadTimeout)
	defer cancel()
	result, err := kafkaProviders.dashboardProvider.Partitions(ctx, getProfileKeyFromRequest(r))
	if err != nil {
		sendJSONError(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}

// Примечание: в данном файле используются вспомогательные функции:
// - getProfileKeyFromRequest(r *http.Request) string

// - sendJSONError(w http.ResponseWriter, message string, code int)
// Они должны быть определены в другом месте пакета main.
