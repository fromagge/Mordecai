package hub

import (
	"sync"
	"testing"
)

func TestInputLocksSerializeAndRelease(t *testing.T) {
	var locks keyedLocks
	count := 0
	var wg sync.WaitGroup
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); unlock := locks.lock("chat"); count++; unlock() }()
	}
	wg.Wait()
	if count != 100 || len(locks.entries) != 0 {
		t.Fatalf("count=%d retained=%d", count, len(locks.entries))
	}
}
