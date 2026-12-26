//go:build linux || darwin || freebsd

package main

import "golang.org/x/sys/unix"

func metricFree(path string) (uint64, error) {
	var st unix.Statfs_t
	err := unix.Statfs(path, &st)
	return uint64(st.Bavail) * uint64(st.Bsize), err
}
