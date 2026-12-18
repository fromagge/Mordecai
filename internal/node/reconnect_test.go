package node

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/example/switchboard/internal/proto"
)

func TestUnackedReplay(t *testing.T) {
	received := make(chan proto.Message, 4)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer secret" {
			w.WriteHeader(401)
			return
		}
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer c.CloseNow()
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		_, data, err := c.Read(ctx)
		if err != nil {
			return
		}
		var hello proto.Message
		if json.Unmarshal(data, &hello) != nil || hello.Type != "hello" || hello.NodeID != "n" {
			return
		}
		_, data, err = c.Read(ctx)
		if err != nil {
			return
		}
		var event proto.Message
		if json.Unmarshal(data, &event) != nil {
			return
		}
		received <- event
		if r.URL.Query().Get("ack") == "1" {
			c.Write(
				ctx,
				websocket.MessageText,
				proto.Raw(proto.Message{Type: "ack", Stream: event.StreamName(), Seq: event.Seq}),
			)
			for {
				if _, _, err = c.Read(ctx); err != nil {
					return
				}
			}
		}
	}))
	defer server.Close()
	n := New(
		Config{HubURL: "ws" + strings.TrimPrefix(server.URL, "http"), NodeID: "n", Token: "secret"},
	)
	n.emit(
		proto.Message{
			Type:      "session.event",
			SessionID: "s",
			Event:     proto.Raw(map[string]string{"type": "text", "text": "retained"}),
		},
	)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := n.connect(ctx); err == nil {
		t.Fatal("expected disconnected transport")
	}
	first := <-received
	n.Config.HubURL += "?ack=1"
	done := make(chan error, 1)
	go func() { done <- n.connect(ctx) }()
	select {
	case second := <-received:
		if second.Seq != first.Seq || string(second.Event) != string(first.Event) {
			t.Fatal("unacked frame changed on replay")
		}
	case <-ctx.Done():
		t.Fatal("reconnect did not replay")
	}
	deadline := time.Now().Add(3 * time.Second)
	acked := false
	for time.Now().Before(deadline) {
		n.mu.Lock()
		acked = len(n.streams["session:s"]) == 0
		n.mu.Unlock()
		if acked {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if !acked {
		t.Error("acked frame was retained")
	}
	cancel()
	<-done
}

func TestHelloCapabilities(t *testing.T) {
	for _, configured := range []bool{false, true} {
		t.Run(map[bool]string{false: "plain", true: "jira"}[configured], func(t *testing.T) {
			received := make(chan []byte, 1)
			server := httptest.NewServer(
				http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					conn, err := websocket.Accept(w, r, nil)
					if err != nil {
						return
					}
					defer conn.CloseNow()
					_, data, err := conn.Read(r.Context())
					if err == nil {
						received <- data
					}
				}),
			)
			defer server.Close()
			c := Config{
				HubURL: "ws" + strings.TrimPrefix(server.URL, "http"),
				NodeID: "node",
				Token:  "node-auth",
			}
			if configured {
				c.Jira = &JiraConfig{Email: "private-email", TokenFile: "private-path"}
			}
			n := New(c)
			n.Version = "build-test"
			n.versions = []proto.Agent{{Name: "claude", Kind: "claude", Version: "1"}}
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			n.connect(ctx)
			select {
			case data := <-received:
				var hello proto.Hello
				if err := json.Unmarshal(data, &hello); err != nil {
					t.Fatal(err)
				}
				if hello.Version != "build-test" || len(hello.Agents) != 1 {
					t.Fatalf("hello: %+v", hello)
				}
				features := []string{}
				for _, f := range hello.Features {
					if f != "github" {
						features = append(features, f)
					}
				}
				if configured && (len(features) != 1 || features[0] != "jira") {
					t.Fatalf("missing Jira capability: %+v", hello)
				}
				if !configured && len(features) != 0 {
					t.Fatalf("unexpected feature: %+v", hello)
				}
				if strings.Contains(string(data), "private-") {
					t.Fatal("private config in hello")
				}
			case <-ctx.Done():
				t.Fatal("hello not received")
			}
		})
	}
}
