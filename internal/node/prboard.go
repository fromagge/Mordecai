package node

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"
)

// prBoardURL is the PR board service on this machine. The address is fixed: nothing from the
// browser or the hub can point it elsewhere.
var prBoardURL = "http://127.0.0.1:8787"

const prBoardMaxBody = 4 << 20

// prBoardInstalled reports whether the board service has been set up on this machine.
func prBoardInstalled() bool {
	st, err := os.Stat(Expand("~/.delta-pr-board"))
	return err == nil && st.IsDir()
}

func prBoardRPC(ctx context.Context, method string) (any, error) {
	var verb, path string
	var timeout time.Duration
	switch method {
	case "prboard.status":
		verb, path, timeout = http.MethodGet, "/status", 5*time.Second
	case "prboard.refresh":
		verb, path, timeout = http.MethodPost, "/refresh", 100*time.Second
	default:
		return nil, fmt.Errorf("unknown RPC method %q", method)
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, verb, prBoardURL+path, nil)
	if err != nil {
		return nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, fmt.Errorf("board service timed out")
		}
		return nil, fmt.Errorf("board service offline")
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, prBoardMaxBody+1))
	if err != nil {
		return nil, fmt.Errorf("board service offline: %v", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return nil, fmt.Errorf("board service returned %s", resp.Status)
	}
	if len(body) > prBoardMaxBody {
		return nil, fmt.Errorf("board service reply too large")
	}
	if !json.Valid(bytes.TrimSpace(body)) {
		return nil, fmt.Errorf("board service returned invalid JSON")
	}
	return json.RawMessage(bytes.TrimSpace(body)), nil
}
