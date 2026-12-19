package main

import (
	"go/parser"
	"go/token"
	"os"
	"strings"
	"testing"
)

// Запрещаем импорт транспорта в обработчиках, DTO и сборщиках.
func TestKafkaProviderImportBoundary(t *testing.T) {
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasPrefix(name, "sarama_") {
			continue
		}
		file, err := parser.ParseFile(token.NewFileSet(), name, nil, parser.ImportsOnly)
		if err != nil {
			t.Fatal(err)
		}
		for _, dependency := range file.Imports {
			if strings.Contains(dependency.Path.Value, "github.com/IBM/sarama") {
				t.Errorf("%s: импорт Sarama разрешён только адаптеру", name)
			}
		}
	}
}
