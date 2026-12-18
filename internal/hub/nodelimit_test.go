package hub

import (
	"context"
	"testing"
	"time"
)

func TestNodeLimiterBurstThenBackpressure(t *testing.T) {
	var l nodeLimiter
	ctx := context.Background()
	start := time.Now()
	for i := 0; i < nodeMsgBurst; i++ {
		if err := l.wait(ctx, 100); err != nil {
			t.Fatal(err)
		}
	}
	if time.Since(start) > 200*time.Millisecond {
		t.Fatal("a reconnect-sized burst was throttled")
	}
	start = time.Now()
	for i := 0; i < 40; i++ {
		l.wait(ctx, 100)
	}
	if d := time.Since(start); d < 50*time.Millisecond {
		t.Fatalf("flood past the burst was not slowed (%v)", d)
	}
	l = nodeLimiter{}
	l.wait(ctx, nodeByteBurst)
	start = time.Now()
	l.wait(ctx, nodeBytesPerSec/10)
	if d := time.Since(start); d < 80*time.Millisecond {
		t.Fatalf("bytes past the burst were not slowed (%v)", d)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if l.wait(cancelled, nodeByteBurst) == nil {
		t.Fatal("a closed connection kept waiting")
	}
}
