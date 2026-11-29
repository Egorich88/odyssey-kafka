package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"github.com/IBM/sarama"
)

const maxBrokerAssignments = 10000

// BrokerPartitionAssignment использует метаданные, уже прочитанные для health.
type BrokerPartitionAssignment struct {
	Topic    string  `json:"topic"`
	ID       int32   `json:"id"`
	Leader   *int32  `json:"leader"`
	Replicas []int32 `json:"replicas"`
	ISR      []int32 `json:"isr"`
}

// Список намеренно ограничен числовыми параметрами без адресов и секретов.
var publicBrokerConfig = []string{
	"num.partitions", "default.replication.factor", "min.insync.replicas",
	"log.retention.ms", "log.retention.hours", "log.retention.bytes",
	"log.segment.bytes", "message.max.bytes", "num.network.threads", "num.io.threads",
}

func brokerReadRevisionMatches(r *http.Request, profile string) bool {
	_, revision, ok := strings.Cut(profile, ":")
	return ok && revision == r.Header.Get("X-Kafka-Profile-Revision")
}

func getBrokerConfigHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		sendJSONError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	profile := getProfileKeyFromRequest(r)
	if profile == "" {
		sendJSONError(w, "Kafka profile required", http.StatusBadRequest)
		return
	}
	if !brokerReadRevisionMatches(r, profile) {
		sendJSONError(w, "Kafka profile changed", http.StatusConflict)
		return
	}
	id, err := strconv.ParseInt(r.URL.Query().Get("id"), 10, 32)
	if err != nil || id < 0 {
		sendJSONError(w, "Invalid broker ID", http.StatusBadRequest)
		return
	}
	admin, err := newTopicsAdminClient(profile)
	if err != nil {
		sendJSONError(w, "Broker configuration unavailable", http.StatusBadGateway)
		return
	}
	defer admin.Close()
	entries, err := admin.DescribeConfig(sarama.ConfigResource{
		Type: sarama.BrokerResource, Name: strconv.FormatInt(id, 10), ConfigNames: publicBrokerConfig,
	})
	if err != nil {
		sendJSONError(w, "Broker configuration unavailable", http.StatusBadGateway)
		return
	}
	values := filterBrokerConfig(entries)
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(values)
}

func filterBrokerConfig(entries []sarama.ConfigEntry) map[string]string {
	values := make(map[string]string)
	for _, entry := range entries {
		if entry.Sensitive {
			continue
		}
		for _, name := range publicBrokerConfig {
			if entry.Name == name {
				if _, err := strconv.ParseInt(entry.Value, 10, 64); err == nil {
					values[name] = entry.Value
				}
				break
			}
		}
	}
	return values
}
