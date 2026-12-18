package main

import (
	"testing"
	"time"
)

func TestRetentionAge(t *testing.T) {
	for _, tc := range []struct {
		value string
		want  time.Duration
	}{{"90d", 90 * 24 * time.Hour}, {"1d", 24 * time.Hour}, {"2h", 2 * time.Hour}} {
		got, err := retentionAge(tc.value)
		if err != nil || got != tc.want {
			t.Fatalf("%s: %v %v", tc.value, got, err)
		}
	}
	for _, value := range []string{"0d", "-1d", "99999999999999999d", "garbage", "0s", "-1h"} {
		if _, err := retentionAge(value); err == nil {
			t.Fatalf("accepted %s", value)
		}
	}
}
