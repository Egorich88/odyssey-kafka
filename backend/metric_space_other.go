//go:build !linux && !darwin && !freebsd && !windows

package main

import "errors"

func metricFree(string) (uint64, error) {
	return 0, errors.New("нет проверки свободного места для этой ОС")
}
