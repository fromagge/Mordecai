package hub

import (
	"context"
	"fmt"
	"log/slog"
	"os/exec"
	"strings"
	"time"
)

// Only explicit work wakes a node. Stats, history browsing and other background
// RPCs must not wake a container immediately after its idle shutdown.
func wakeableMessage(kind string) bool {
	return kind == "session.start" || kind == "session.input" ||
		kind == "files.save" || kind == "term.open"
}

func (n NodeConfig) wakeTimeout() (time.Duration, error) {
	if n.WakeTimeout == "" {
		return 2 * time.Minute, nil
	}
	d, err := time.ParseDuration(n.WakeTimeout)
	if err != nil || d <= 0 {
		return 0, fmt.Errorf("node %s: wake_timeout must be a positive duration", n.ID)
	}
	return d, nil
}
func validateWakeConfig(nodes []NodeConfig) error {
	for _, n := range nodes {
		if _, err := n.wakeTimeout(); err != nil {
			return err
		}
		for _, arg := range n.WakeCmd {
			if strings.TrimSpace(arg) == "" {
				return fmt.Errorf("node %s: wake_cmd arguments must not be empty", n.ID)
			}
		}
	}
	return nil
}

type nodeWake struct {
	done   chan struct{}
	cancel context.CancelFunc
	err    error
}

func (h *Hub) ensureNode(ctx context.Context, id string) error {
	h.mu.Lock()
	online, closed := h.nodes[id] != nil, h.closed
	h.mu.Unlock()
	if closed {
		return fmt.Errorf("hub closed")
	}
	if online {
		return nil
	}
	var config *NodeConfig
	for i := range h.Config.Nodes {
		if h.Config.Nodes[i].ID == id {
			config = &h.Config.Nodes[i]
			break
		}
	}
	if config == nil || len(config.WakeCmd) == 0 {
		return fmt.Errorf("node offline")
	}
	timeout, err := config.wakeTimeout()
	if err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	h.wakeMu.Lock()
	if h.wakes == nil {
		h.wakes = map[string]*nodeWake{}
	}
	wake := h.wakes[id]
	if wake == nil {
		// A browser disconnect only cancels its wait, not another user's shared wake.
		wakeCtx, cancel := context.WithTimeout(context.Background(), timeout)
		wake = &nodeWake{done: make(chan struct{}), cancel: cancel}
		h.wakes[id] = wake
		go func(config NodeConfig) {
			defer cancel()
			wake.err = h.wakeAndWait(wakeCtx, config)
			h.wakeMu.Lock()
			delete(h.wakes, id)
			close(wake.done)
			h.wakeMu.Unlock()
		}(*config)
	}
	h.wakeMu.Unlock()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-wake.done:
		return wake.err
	}
}

func (h *Hub) wakeAndWait(ctx context.Context, config NodeConfig) error {
	args := make([]string, len(config.WakeCmd))
	for i, arg := range config.WakeCmd {
		args[i] = strings.ReplaceAll(arg, "{node}", config.ID)
	}
	slog.Info("waking node", "node", config.ID)
	// Config is argv, never shell text; node IDs cannot introduce shell syntax.
	if err := exec.CommandContext(ctx, args[0], args[1:]...).Run(); err != nil {
		slog.Warn("node wake command failed", "node", config.ID, "error", err)
		return fmt.Errorf("wake node %s: %w", config.ID, err)
	}
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		h.mu.Lock()
		online, closed := h.nodes[config.ID] != nil, h.closed
		h.mu.Unlock()
		if closed {
			return fmt.Errorf("hub closed")
		}
		if online {
			slog.Info("node reconnected after wake", "node", config.ID)
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("waiting for node %s to reconnect: %w", config.ID, ctx.Err())
		case <-ticker.C:
		}
	}
}

func (h *Hub) cancelWakes() {
	h.wakeMu.Lock()
	defer h.wakeMu.Unlock()
	for _, wake := range h.wakes {
		wake.cancel()
	}
}
