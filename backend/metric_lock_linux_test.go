package main

import "testing"

func TestMetricsDirectoryExclusive(t *testing.T) {
	dir := t.TempDir()
	first, err := lockMetricsDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if second, err := lockMetricsDir(dir); err == nil {
		second.Close()
		first.Close()
		t.Fatal("допущен второй writer")
	}
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}
	next, err := lockMetricsDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	next.Close()
}
