package node

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func withPrBoard(t *testing.T, h http.HandlerFunc) {
	t.Helper()
	srv := httptest.NewServer(h)
	old := prBoardURL
	prBoardURL = srv.URL
	t.Cleanup(func() { prBoardURL = old; srv.Close() })
}

func TestPrBoardStatusPassthrough(t *testing.T) {
	withPrBoard(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/status" {
			t.Errorf("got %s %s", r.Method, r.URL.Path)
		}
		w.Write([]byte(`{"schema_version":1,"nodes":[]}`))
	})
	got, err := prBoardRPC(context.Background(), "prboard.status")
	if err != nil {
		t.Fatal(err)
	}
	if string(got.(json.RawMessage)) != `{"schema_version":1,"nodes":[]}` {
		t.Fatalf("got %s", got)
	}
}

func TestPrBoardRefreshUsesPost(t *testing.T) {
	withPrBoard(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/refresh" {
			t.Errorf("got %s %s", r.Method, r.URL.Path)
		}
		w.Write([]byte(`{"refreshing":false}`))
	})
	if _, err := prBoardRPC(context.Background(), "prboard.refresh"); err != nil {
		t.Fatal(err)
	}
}

func TestPrBoardOffline(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close()
	old := prBoardURL
	prBoardURL = url
	t.Cleanup(func() { prBoardURL = old })
	_, err := prBoardRPC(context.Background(), "prboard.status")
	if err == nil || !strings.Contains(err.Error(), "board service offline") {
		t.Fatalf("got %v", err)
	}
}

func TestPrBoardRejectsBadReplies(t *testing.T) {
	withPrBoard(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`<html>nope</html>`))
	})
	if _, err := prBoardRPC(context.Background(), "prboard.status"); err == nil {
		t.Fatal("non-JSON accepted")
	}
	withPrBoard(t, func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "boom", http.StatusInternalServerError)
	})
	_, err := prBoardRPC(context.Background(), "prboard.status")
	if err == nil || !strings.Contains(err.Error(), "500") {
		t.Fatalf("got %v", err)
	}
	if _, err := prBoardRPC(context.Background(), "prboard.other"); err == nil {
		t.Fatal("unknown method accepted")
	}
}
