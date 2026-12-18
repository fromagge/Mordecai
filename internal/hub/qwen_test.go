package hub

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// fakeQwen answers every chat completion with content and records the last request body.
func fakeQwen(t *testing.T, status int, content string, body *string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Errorf("path %q", r.URL.Path)
		}
		raw, _ := io.ReadAll(r.Body)
		if body != nil {
			*body = string(raw)
		}
		w.WriteHeader(status)
		reply, _ := json.Marshal(map[string]any{"choices": []map[string]any{
			{"message": map[string]string{"content": content}},
		}})
		_, _ = w.Write(reply)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func qwenInput() personalRouteInput {
	return personalRouteInput{
		Prompt: "fix the settings page", WantRole: true, WantWorkstream: true,
		Roles: []Role{
			{ID: "g", Name: generalistName, Enabled: true},
			{ID: "e", Name: "Mordecai Engineer", Description: "Builds Mordecai.", Enabled: true},
			{ID: "x", Name: "Disabled Role", Enabled: false},
		},
		Workstreams: []Workstream{{ID: "w", Name: "Mordecai", Description: "The hub."}},
	}
}

func TestQwenRouteMapsAnswer(t *testing.T) {
	var body string
	srv := fakeQwen(
		t,
		200,
		`{"role":"Mordecai Engineer","workstream":"Mordecai","tier":"opus"}`,
		&body,
	)
	q := NewQwenRouter(QwenConfig{URL: srv.URL})
	got, err := q.Route(context.Background(), qwenInput())
	if err != nil {
		t.Fatal(err)
	}
	if got.RoleID != "e" || got.WorkstreamID != "w" || got.ModelTier != "opus" {
		t.Fatalf("got %+v", got)
	}
	for _, want := range []string{"Mordecai Engineer", "Builds Mordecai.", "fix the settings page",
		`"enum":["Mordecai Engineer","none"]`, `"enum":["Mordecai","new"]`} {
		if !strings.Contains(body, want) {
			t.Errorf("request lacks %q: %s", want, body)
		}
	}
	if strings.Contains(body, "Disabled Role") {
		t.Error("disabled role offered")
	}
}

func TestQwenRouteNoneIsGeneralist(t *testing.T) {
	srv := fakeQwen(t, 200, `{"role":"none","workstream":"new","tier":"sonnet"}`, nil)
	got, err := NewQwenRouter(QwenConfig{URL: srv.URL}).Route(context.Background(), qwenInput())
	if err != nil {
		t.Fatal(err)
	}
	if got.RoleID != "g" || got.WorkstreamID != "" || got.ModelTier != "sonnet" {
		t.Fatalf("got %+v", got)
	}
}

func TestQwenRouteRespectsWants(t *testing.T) {
	srv := fakeQwen(
		t,
		200,
		`{"role":"Mordecai Engineer","workstream":"Mordecai","tier":"haiku"}`,
		nil,
	)
	in := qwenInput()
	in.WantRole, in.WantWorkstream = false, false
	got, err := NewQwenRouter(QwenConfig{URL: srv.URL}).Route(context.Background(), in)
	if err != nil {
		t.Fatal(err)
	}
	if got.RoleID != "" || got.WorkstreamID != "" || got.ModelTier != "haiku" {
		t.Fatalf("got %+v", got)
	}
}

func TestQwenRouteErrors(t *testing.T) {
	for name, srv := range map[string]*httptest.Server{
		"status":  fakeQwen(t, 500, "{}", nil),
		"garbage": fakeQwen(t, 200, "not json", nil),
	} {
		if _, err := NewQwenRouter(QwenConfig{URL: srv.URL}).Route(
			context.Background(), qwenInput()); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	if _, err := NewQwenRouter(QwenConfig{URL: "http://127.0.0.1:1"}).Route(
		context.Background(), qwenInput()); err == nil {
		t.Error("unreachable server: no error")
	}
}

func TestApplyQwenFollowsSetting(t *testing.T) {
	h, _, _ := testHub(t)
	h.applyQwen()
	if h.router() != nil {
		t.Fatal("router without [qwen] url")
	}
	h.Config.Qwen.URL = "http://127.0.0.1:8096"
	h.applyQwen()
	if _, ok := h.router().(*QwenRouter); !ok {
		t.Fatalf("router %T, want the Qwen client by default", h.router())
	}
	chats := h.settings().Chats
	chats.QwenRouting = false
	if err := h.saveSetting("chats", &chats); err != nil {
		t.Fatal(err)
	}
	if h.router() != nil {
		t.Fatal("router still set after the toggle went off")
	}
}
