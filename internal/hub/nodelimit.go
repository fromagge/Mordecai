package hub

import (
	"context"
	"time"
)

// nodeLimiter applies backpressure to one node's connection: the hub reads
// its frames no faster than a sustained message and byte rate (with bursts
// for catching up after a reconnect), so a flooding or compromised node slows
// itself down instead of the hub and everyone else.
type nodeLimiter struct {
	msgs, bytes float64 // tokens available
	last        time.Time
}

const (
	nodeMsgsPerSec  = 400
	nodeMsgBurst    = 5000
	nodeBytesPerSec = 8 << 20
	nodeByteBurst   = 96 << 20
)

// wait takes one message of size n, sleeping while the node is over its rate.
func (l *nodeLimiter) wait(ctx context.Context, n int) error {
	now := time.Now()
	if l.last.IsZero() {
		l.msgs, l.bytes = nodeMsgBurst, nodeByteBurst
	} else {
		dt := now.Sub(l.last).Seconds()
		l.msgs = min(nodeMsgBurst, l.msgs+dt*nodeMsgsPerSec)
		l.bytes = min(nodeByteBurst, l.bytes+dt*nodeBytesPerSec)
	}
	l.last = now
	l.msgs--
	l.bytes -= float64(n)
	short := max(-l.msgs/nodeMsgsPerSec, -l.bytes/nodeBytesPerSec)
	if short <= 0 {
		return nil
	}
	t := time.NewTimer(time.Duration(short * float64(time.Second)))
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
