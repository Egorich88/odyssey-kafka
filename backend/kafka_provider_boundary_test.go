package main

import (
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

// Запрещаем импорт транспорта в обработчиках, DTO и сборщиках.
func TestKafkaProviderImportBoundary(t *testing.T) {
	err := filepath.WalkDir(".", func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".go") {
			return nil
		}
		file, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}
		for _, dep := range file.Imports {
			pkg, err := strconv.Unquote(dep.Path.Value)
			if err != nil {
				return err
			}
			const module = "github.com/twmb/franz-go"
			if (pkg == module || strings.HasPrefix(pkg, module+"/")) && !strings.HasPrefix(name, "franz_") {
				t.Errorf("%s: импорт %s вне адаптера", path, pkg)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func init() { kafkaProviders = newFranzRegistry(nil) }

func TestKafkaRegistryComplete(t *testing.T) {
	v := reflect.ValueOf(kafkaProviders)
	for i := 0; i < v.NumField(); i++ {
		f := v.Field(i)
		if f.Kind() != reflect.Interface || f.IsNil() {
			t.Errorf("Отсутствует интерфейс %s", v.Type().Field(i).Name)
		}
	}
}
