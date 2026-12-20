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

/**
 * @file health.go
 * @project Odyssey new 4.2.36
 * @description Проверка доступности Kafka-кластера.
 * @changes Уточнена валидация bootstrap и стабильность серверной проверки.
 */

// =============================================================================
// Файл: health.go
// =============================================================================
// Назначение:
//   Предоставляет HTTP-обработчик для проверки состояния (health check)
//   подключения к Kafka-кластеру.
//
// Используется фронтендом для:
//   - Отображения зелёного/красного/серого индикатора рядом с кластером
//   - Визуальной обратной связи о доступности брокеров
//
// Механизм:
//   Принимает запрос с заголовком X-Kafka-Bootstrap (адрес брокера),
//   пытается подключиться к Kafka и получить список топиков.
//   В зависимости от успеха возвращает статус "connected" или "disconnected".
// =============================================================================

package main

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"strconv"
	"strings"
)

// ClusterHealthResponse представляет ответ API с результатом проверки.
// Поле Status принимает значения: "connected", "disconnected", "error".
// Поле Error опционально, содержит текст ошибки при её возникновении.
type KafkaConnectionHealthResponse struct {
	Status string `json:"status"`          // "connected", "disconnected", "error"
	Error  string `json:"error,omitempty"` // детали ошибки (если есть)
}

// getClusterHealthHandler – HTTP-обработчик для проверки доступности Kafka.
// Маршрут: GET /api/clusters/health
// Заголовок: X-Kafka-Bootstrap: <адрес брокера>
//
// Логика работы:
//  1. Извлекает bootstrap из заголовка запроса.
//  2. Проверяет подключение через провайдер с короткими таймаутами.
//  3. Пытается создать клиент и подключиться к Kafka.
//  4. Запрашивает список топиков (дополнительная проверка).
//  5. Возвращает JSON со статусом "connected" или "disconnected".
func getClusterHealthHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")

	// Получаем адрес брокера из заголовка (единый способ для всех API)
	bootstrap := getProfileKeyFromRequest(r)
	if bootstrap == "" {
		sendJSONError(w, "Bootstrap server not provided", http.StatusBadRequest)
		return
	}

	// Сначала строго проверяем формат каждого адреса. Это позволяет сразу
	// отклонить пустые элементы, отсутствующий порт и буквы вместо номера порта.
	brokers := kafkaProfileBrokers(bootstrap)
	for _, broker := range brokers {
		broker = strings.TrimSpace(broker)
		host, port, splitErr := net.SplitHostPort(broker)
		portNumber, portErr := strconv.Atoi(port)
		if splitErr != nil || strings.TrimSpace(host) == "" || portErr != nil || portNumber < 1 || portNumber > 65535 {
			_ = json.NewEncoder(w).Encode(KafkaConnectionHealthResponse{Status: "disconnected", Error: "Некорректный адрес брокера: " + broker})
			return
		}
	}

	// Health-check должен подтвердить не только TCP-соединение, но и ответ Kafka Admin API.
	ctx, cancel := context.WithTimeout(r.Context(), kafkaConnectTimeout)
	defer cancel()
	if err := kafkaProviders.brokerProvider.CheckConnection(ctx, bootstrap, brokers); err != nil {
		_ = json.NewEncoder(w).Encode(KafkaConnectionHealthResponse{Status: "disconnected", Error: err.Error()})
		return
	}

	// Все проверки пройдены — кластер доступен.
	response := KafkaConnectionHealthResponse{Status: "connected"}
	_ = json.NewEncoder(w).Encode(response)
}
