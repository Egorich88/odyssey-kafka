//go:build !linux

package main

import (
	"errors"
	"os"
)

func lockMetricsDir(string) (*os.File, error) {
	return nil, errors.New("эксклюзивный режим каталога метрик требует Linux")
}
