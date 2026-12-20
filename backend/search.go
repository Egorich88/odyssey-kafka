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

package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"strconv"
	"strings"
)

// =============================================================================
// Модели данных для работы с сообщениями
// =============================================================================

// Message представляет одно сообщение из Kafka.
type Message struct {
	Offset    int64  `json:"offset"`
	Key       string `json:"key"`
	Value     string `json:"value"`
	Timestamp string `json:"timestamp"`
	Partition int32  `json:"partition"`
}

// MessagesResponse – ответ API с сообщениями и общим количеством.
type MessagesResponse struct {
	Messages []Message `json:"messages"`
	Total    int       `json:"total"`
}

// PartitionsResponse – ответ API со списком партиций.
type PartitionsResponse struct {
	Partitions []int32 `json:"partitions"`
}

// =============================================================================
// HTTP-обработчики
// =============================================================================

// getMessagesHandler возвращает сообщения из топика с поддержкой поиска по ключу/значению.
// Параметры:
//   - partition: номер партиции или "all"
//   - offset: начальный оффсет
//   - limit: максимальное количество сообщений (не более 1000)
//   - search: поисковая строка (регистронезависимая фильтрация)
func getMessagesHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")

	// Извлекаем имя топика из URL
	pathParts := strings.Split(r.URL.Path, "/")
	if len(pathParts) < 4 {
		sendJSONError(w, "Invalid topic path", http.StatusBadRequest)
		return
	}
	topic := pathParts[3]
	if topic == "" {
		sendJSONError(w, "Topic name required", http.StatusBadRequest)
		return
	}

	// Чтение параметров запроса
	offsetStr := r.URL.Query().Get("offset")
	limitStr := r.URL.Query().Get("limit")
	partitionStr := r.URL.Query().Get("partition")
	searchQuery := r.URL.Query().Get("search")

	log.Printf("[Search] topic=%s partition=%s offset=%s search=%s", topic, partitionStr, offsetStr, searchQuery)

	// Определяем партицию
	var partition int32 = -1
	if partitionStr != "" && partitionStr != "all" {
		if p, err := strconv.Atoi(partitionStr); err == nil {
			partition = int32(p)
		}
	}

	// Начальный оффсет
	offset := int64(0)
	if offsetStr != "" {
		if o, err := strconv.ParseInt(offsetStr, 10, 64); err == nil && o >= 0 {
			offset = o
		}
	}

	// Лимит сообщений (не более 1000)
	limit := int32(10)
	if limitStr != "" {
		if l, err := strconv.Atoi(limitStr); err == nil && l > 0 && l <= 1000 {
			limit = int32(l)
		}
	}

	// Подключение к Kafka
	bootstrap := getProfileKeyFromRequest(r)
	ctx, cancel := context.WithTimeout(r.Context(), kafkaReadTimeout)
	defer cancel()
	result, err := kafkaProviders.messagesProvider.ReadMessages(ctx, bootstrap, topic, partition, offset, limit, searchQuery)
	if err != nil {
		sendJSONError(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}

// getPartitionsHandler возвращает список ID партиций для указанного топика.
func getPartitionsHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")

	path := strings.TrimPrefix(r.URL.Path, "/api/topics/")
	path = strings.TrimSuffix(path, "/partitions")
	topic := strings.TrimSuffix(path, "/")
	if topic == "" {
		sendJSONError(w, "Topic name required", http.StatusBadRequest)
		return
	}

	bootstrap := getProfileKeyFromRequest(r)
	ctx, cancel := context.WithTimeout(r.Context(), kafkaReadTimeout)
	defer cancel()
	client, err := kafkaProviders.topicReaders.OpenTopics(ctx, bootstrap)
	if err != nil {
		sendJSONError(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer client.Close()

	partitions, err := client.Partitions(topic)
	log.Printf("[Search] partitions of %s: %+v", topic, partitions)
	if err != nil {
		sendJSONError(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(PartitionsResponse{Partitions: partitions})
}
