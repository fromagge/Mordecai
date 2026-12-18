package node

import (
	"context"
	"fmt"
	"log/slog"
	"os/exec"
	"time"
)

type idlePolicy struct {
	after, grace time.Duration
	daily        int
	location     *time.Location
	dryRun       bool
}

func (c *IdleShutdownConfig) policy() (*idlePolicy, error) {
	if c == nil {
		return nil, nil
	}
	p := &idlePolicy{daily: -1, grace: 10 * time.Minute, location: time.UTC, dryRun: c.DryRun}
	for _, item := range []struct {
		name, value string
		dest        *time.Duration
	}{
		{"after", c.After, &p.after}, {"daily_grace", c.DailyGrace, &p.grace},
	} {
		if item.value == "" {
			continue
		}
		d, err := time.ParseDuration(item.value)
		if err != nil || d <= 0 {
			return nil, fmt.Errorf("idle_shutdown.%s must be a positive duration", item.name)
		}
		*item.dest = d
	}
	if c.DailyAfter != "" {
		t, err := time.Parse("15:04", c.DailyAfter)
		if err != nil || t.Format("15:04") != c.DailyAfter {
			return nil, fmt.Errorf("idle_shutdown.daily_after must be HH:MM (00:00–23:59)")
		}
		p.daily = t.Hour()*60 + t.Minute()
	}
	if c.Timezone != "" {
		loc, err := time.LoadLocation(c.Timezone)
		if err != nil {
			return nil, fmt.Errorf("idle_shutdown.timezone: %w", err)
		}
		p.location = loc
	}
	if p.after == 0 && p.daily < 0 {
		return nil, fmt.Errorf("idle_shutdown requires after or daily_after")
	}
	return p, nil
}

type idleTracker struct{ boot, since time.Time }

func (i idleTracker) reason(now time.Time, busy bool, p *idlePolicy) string {
	if p == nil || busy || i.since.IsZero() {
		return ""
	}
	if p.after > 0 && now.Sub(i.since) >= p.after {
		return "idle for " + p.after.String()
	}
	local := now.In(p.location)
	if p.daily >= 0 && local.Hour()*60+local.Minute() >= p.daily &&
		now.Sub(i.boot) >= p.grace+30*time.Minute && now.Sub(i.since) >= p.grace {
		return fmt.Sprintf(
			"daily cutoff %02d:%02d %s, idle for %s",
			p.daily/60,
			p.daily%60,
			p.location,
			p.grace,
		)
	}
	return ""
}

// All fields below are protected by n.mu. RPC reservations include queued work.
// Routine runs use the same sessions/runners as interactive chats. A live agent
// remains busy even after result; its normal idle reaper must finish it first.
func (n *Node) idleBusyLocked() bool {
	return n.updateBusyLocked() || len(n.runners) != 0 || n.activeWork != 0 ||
		n.passiveWork != 0 || len(n.hubPending) != 0
}
func (n *Node) clockNow() time.Time {
	if n.now != nil {
		return n.now()
	}
	return time.Now()
}

func (n *Node) activityLocked() { n.idle.since = n.clockNow() }
func (n *Node) beginWork(passive bool) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.draining {
		return false
	}
	if passive {
		n.passiveWork++
	} else {
		n.activeWork++
		n.activityLocked()
	}
	return true
}
func (n *Node) endWork(passive bool) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if passive {
		n.passiveWork--
	} else {
		n.activeWork--
		n.activityLocked()
	}
}

func (n *Node) idleShutdownLoop(ctx context.Context) {
	p, err := n.Config.IdleShutdown.policy()
	if err != nil || p == nil {
		return
	}
	slog.Info(
		"idle shutdown enabled",
		"after",
		p.after,
		"daily_after",
		n.Config.IdleShutdown.DailyAfter,
		"timezone",
		p.location,
		"daily_grace",
		p.grace,
		"dry_run",
		p.dryRun,
	)
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := n.checkIdleShutdown(ctx, p); err != nil {
				slog.Warn("idle shutdown deferred", "error", err)
			}
		}
	}
}

func (n *Node) checkIdleShutdown(ctx context.Context, p *idlePolicy) error {
	n.mu.Lock()
	reason := n.idle.reason(n.clockNow(), n.idleBusyLocked(), p)
	if reason == "" || n.draining {
		n.mu.Unlock()
		return nil
	}
	if p.dryRun {
		since := n.idle.since
		n.mu.Unlock()
		slog.Info("would shut down", "reason", reason, "idle_since", since)
		return nil
	}
	// Reserve shutdown atomically against new commands. Require a connection so
	// replay/history cannot be lost during a hub outage.
	if !n.connected {
		n.mu.Unlock()
		return fmt.Errorf("hub disconnected")
	}
	n.draining = true
	n.mu.Unlock()
	completed := false
	defer func() { n.mu.Lock(); n.draining = completed; n.mu.Unlock() }()
	slog.Info("idle shutdown draining", "reason", reason)
	deadline, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	for {
		n.mu.Lock()
		drained := len(n.streams) == 0 && len(n.replies) == 0 && !n.writing && !n.idleBusyLocked()
		connected, closeHub, flushHub := n.connected, n.closeHub, n.flushHub
		n.mu.Unlock()
		if !connected {
			return fmt.Errorf("hub disconnected while draining")
		}
		if drained {
			// A WebSocket close handshake tells the hub this node is going offline.
			if flushHub == nil {
				return fmt.Errorf("hub flush unavailable")
			}
			if err := flushHub(deadline); err != nil {
				return err
			}
			n.mu.Lock()
			flushed := len(n.streams) == 0 && len(n.replies) == 0 && !n.writing
			n.mu.Unlock()
			if !flushed {
				continue
			}
			if closeHub == nil {
				return fmt.Errorf("hub close unavailable")
			}
			if err := closeHub("idle shutdown"); err != nil {
				return err
			}
			slog.Info("shutting down", "reason", reason)
			command := n.shutdownCommand
			if command == nil {
				command = func(ctx context.Context) error {
					return exec.CommandContext(ctx, "sudo", "-n", "systemctl", "poweroff").Run()
				}
			}
			err := command(deadline)
			completed = err == nil
			return err
		}
		select {
		case <-deadline.Done():
			return fmt.Errorf("waiting for hub acknowledgements: %w", deadline.Err())
		case <-ticker.C:
		}
	}
}
