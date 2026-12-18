package hub

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestSettingsDefaultsFromConfig(t *testing.T) {
	cases := []struct {
		name string
		cfg  Config
		want func(Settings) bool
	}{
		{"empty config", Config{}, func(s Settings) bool {
			return !s.Transcribe.Enabled && !s.Jeff.Enabled && s.Jeff.PickRole &&
				s.Chats.EarlyTitles && s.Chats.ChatLog && s.Chats.Generalist &&
				s.Chats.TitleModel == "claude-haiku-5-5" && s.Chats.ChatLogDays == 0
		}},
		{"url transcribe", Config{Transcribe: Transcribe{URL: "http://x/inf", Model: "m"}},
			func(s Settings) bool {
				return s.Transcribe.Enabled && s.Transcribe.Mode == "url" &&
					s.Transcribe.Model == "m"
			}},
		{"cmd transcribe", Config{Transcribe: Transcribe{Cmd: []string{"stt"}}},
			func(s Settings) bool {
				return s.Transcribe.Enabled && s.Transcribe.Mode == "cmd" &&
					slices.Equal(s.Transcribe.Cmd, []string{"stt"})
			}},
		{"jeff url", Config{Jeff: JeffConfig{URL: "http://j:1", Timeout: "2s"}},
			func(s Settings) bool {
				return s.Jeff.Enabled && s.Jeff.URL == "http://j:1" && s.Jeff.Timeout == "2s" &&
					s.Jeff.PickWorkstream && s.Jeff.PickRole && s.Jeff.PickSkill
			}},
	}
	for _, c := range cases {
		if s := defaultSettings(c.cfg); !c.want(s) {
			t.Errorf("%s: %+v", c.name, s)
		}
	}
}

func TestSettingsValidation(t *testing.T) {
	d := defaultSettings(Config{})
	cases := []struct {
		section, body, wantErr string
	}{
		{"transcribe", `{"enabled":true,"mode":"url","url":"http://x/y"}`, ""},
		{"transcribe", `{"enabled":true,"mode":"url","url":""}`, "url"},
		{"transcribe", `{"enabled":true,"mode":"cmd","cmd":[" "]}`, "cmd"},
		{"transcribe", `{"enabled":false,"mode":"cmd","cmd":[]}`, ""},
		{"transcribe", `{"mode":"ftp"}`, "mode"},
		{"transcribe", `{"mode":"url","url":"file:///x"}`, "url"},
		{"transcribe", `{"mode":"url","timeout":"soon"}`, "timeout"},
		{"transcribe", `{"mode":"url","bogus":1}`, "invalid"},
		{"jeff", `{"enabled":true,"url":"http://127.0.0.1:8095/","timeout":"500ms"}`, ""},
		{"jeff", `{"enabled":true,"url":""}`, "url"},
		{"jeff", `{"enabled":false,"timeout":"-1s"}`, "timeout"},
		{"chats", `{"title_model":"claude-haiku-5-5"}`, ""},
		{"chats", `{"title_model":"claude-sonnet-4-20250514"}`, ""},
		{"chats", `{"title_model":"haiku"}`, "title_model"},
		{"chats", `{"title_model":"claude-haiku"}`, "title_model"},
		{"chats", `{"title_model":"gpt-5"}`, "title_model"},
		{"chats", `{"chat_log_days":-1}`, "chat_log_days"},
		{"chats", `{"chat_log_days":99999}`, "chat_log_days"},
		{"chats", `{"chat_log_days":30}`, ""},
		{"skills", `{"disabled":["docs","pdf","docs"]}`, ""},
		{"skills", `{"disabled":["bad name"]}`, "disabled"},
		{"skills", `{"disabled":["Skill(x)"]}`, "disabled"},
		{"nope", `{}`, "unknown"},
	}
	for _, c := range cases {
		_, err := decodeSection(c.section, d, []byte(c.body))
		switch {
		case c.wantErr == "" && err != nil:
			t.Errorf("%s %s: %v", c.section, c.body, err)
		case c.wantErr != "" && (err == nil || !strings.Contains(err.Error(), c.wantErr)):
			t.Errorf("%s %s: want %q, got %v", c.section, c.body, c.wantErr, err)
		}
	}
}

func TestSettingsDecodeKeepsDefaultsForMissingFields(t *testing.T) {
	d := defaultSettings(Config{})
	v, err := decodeSection("chats", d, []byte(`{"chat_log_days":7}`))
	if err != nil {
		t.Fatal(err)
	}
	c := *v.(*ChatsSettings)
	if c.ChatLogDays != 7 || !c.EarlyTitles || !c.ChatLog || !c.Generalist ||
		c.TitleModel != defaultTitleModel {
		t.Fatalf("%+v", c)
	}
	v, _ = decodeSection("skills", d, []byte(`{"disabled":["pdf","docs","pdf"]}`))
	if got := v.(*SkillsSettings).Disabled; !slices.Equal(got, []string{"docs", "pdf"}) {
		t.Fatalf("skills not sorted and deduped: %v", got)
	}
}

func TestSettingsMergeSavedOverDefaults(t *testing.T) {
	h, _, _ := testHub(t)
	h.Config.Jeff = JeffConfig{URL: "http://cfg:1"}
	if s := h.settings(); !s.Jeff.Enabled || s.Jeff.URL != "http://cfg:1" {
		t.Fatalf("defaults: %+v", s.Jeff)
	}
	v, _ := decodeSection(
		"jeff",
		h.settingsDefaults(),
		[]byte(`{"enabled":false,"pick_role":false}`),
	)
	if err := h.saveSetting("jeff", v); err != nil {
		t.Fatal(err)
	}
	s := h.settings()
	if s.Jeff.Enabled || s.Jeff.PickRole || !s.Jeff.PickSkill || s.Jeff.URL != "http://cfg:1" {
		t.Fatalf("saved: %+v", s.Jeff)
	}
	if h.jeffClient() != nil {
		t.Fatal("jeff should be off")
	}
	if err := h.saveSetting("jeff", nil); err != nil {
		t.Fatal(err)
	}
	if s = h.settings(); !s.Jeff.Enabled || !s.Jeff.PickRole {
		t.Fatalf("reset: %+v", s.Jeff)
	}
	if h.jeffClient() == nil {
		t.Fatal("jeff should be back")
	}
}

func TestSettingsLoadedAtStartup(t *testing.T) {
	h, _, _ := testHub(t)
	v, _ := decodeSection("chats", h.settingsDefaults(), []byte(`{"early_titles":false}`))
	if err := h.saveSetting("chats", v); err != nil {
		t.Fatal(err)
	}
	h.settingsStore.saved = savedSettings{}
	if !h.settings().Chats.EarlyTitles {
		t.Fatal("cleared copy should show defaults")
	}
	if err := h.loadSettings(); err != nil {
		t.Fatal(err)
	}
	if h.settings().Chats.EarlyTitles {
		t.Fatal("saved value not reloaded from the database")
	}
}

func TestSettingsAPIRoundTrip(t *testing.T) {
	h, server, client := testHub(t)
	request(t, client, "GET", server.URL+"/api/settings", nil, 401, nil)
	login(t, client, server.URL)
	var got struct {
		Settings    Settings       `json:"settings"`
		Defaults    Settings       `json:"defaults"`
		Status      map[string]any `json:"status"`
		RouteSkills []string       `json:"route_skills"`
	}
	request(t, client, "GET", server.URL+"/api/settings", nil, 200, &got)
	if !got.Settings.Chats.EarlyTitles || got.Settings.Jeff.Enabled || len(got.RouteSkills) == 0 ||
		got.Status["jeff"] == nil || got.Status["transcribe"] == nil {
		t.Fatalf("get: %+v", got)
	}

	request(t, client, "PUT", server.URL+"/api/settings/chats",
		map[string]any{"early_titles": false, "title_model": "haiku"}, 400, nil)
	request(t, client, "PUT", server.URL+"/api/settings/chats",
		map[string]any{"early_titles": false, "chat_log_days": 14,
			"title_model": "claude-sonnet-4-20250514", "chat_log": true, "generalist": true},
		200, &got)
	if got.Settings.Chats.EarlyTitles || got.Settings.Chats.ChatLogDays != 14 ||
		got.Defaults.Chats.ChatLogDays != 0 {
		t.Fatalf("put: %+v", got.Settings.Chats)
	}
	request(t, client, "PUT", server.URL+"/api/settings/skills",
		map[string]any{"disabled": []string{"pdf"}}, 200, nil)
	request(t, client, "PUT", server.URL+"/api/settings/nope", map[string]any{}, 404, nil)

	h.settingsStore.saved = savedSettings{}
	request(t, client, "GET", server.URL+"/api/settings", nil, 200, nil)
	if err := h.loadSettings(); err != nil {
		t.Fatal(err)
	}
	s := h.settings()
	if s.Chats.EarlyTitles || s.Chats.TitleModel != "claude-sonnet-4-20250514" ||
		!slices.Equal(s.Skills.Disabled, []string{"pdf"}) {
		t.Fatalf("persisted: %+v", s)
	}

	request(t, client, "DELETE", server.URL+"/api/settings/chats", nil, 200, &got)
	if !got.Settings.Chats.EarlyTitles || got.Settings.Chats.ChatLogDays != 0 {
		t.Fatalf("reset: %+v", got.Settings.Chats)
	}
}

func TestSettingsTranscribeToggleAndTest(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	script := filepath.Join(t.TempDir(), "stt.sh")
	os.WriteFile(script, []byte("#!/bin/sh\ncase \"$1\" in *.wav) echo;; *) exit 3;; esac\n"), 0700)
	h.Config.Transcribe = Transcribe{Cmd: []string{script, "{file}"}}

	var state map[string]any
	request(t, client, "GET", server.URL+"/api/state", nil, 200, &state)
	if state["transcribe_enabled"] != true {
		t.Fatalf("state: %v", state["transcribe_enabled"])
	}
	var res struct {
		OK    bool   `json:"ok"`
		Error string `json:"error"`
	}
	request(t, client, "POST", server.URL+"/api/settings/transcribe/test", nil, 200, &res)
	if !res.OK {
		t.Fatalf("empty transcript should be ok: %+v", res)
	}
	request(t, client, "POST", server.URL+"/api/settings/transcribe/test",
		map[string]any{"enabled": true, "mode": "cmd", "cmd": []string{"/bin/false"}}, 200, &res)
	if res.OK || res.Error == "" {
		t.Fatalf("failing command should report: %+v", res)
	}

	request(
		t,
		client,
		"PUT",
		server.URL+"/api/settings/transcribe",
		map[string]any{
			"enabled": false,
			"mode":    "cmd",
			"cmd":     []string{script, "{file}"},
		},
		200,
		nil,
	)
	request(t, client, "GET", server.URL+"/api/state", nil, 200, &state)
	if state["transcribe_enabled"] != false {
		t.Fatalf("disabled should hide voice notes: %v", state["transcribe_enabled"])
	}
	code, body, _ := rawRequest(
		t,
		client,
		"POST",
		server.URL+"/api/transcribe",
		"audio/webm",
		[]byte("x"),
	)
	if code != 503 {
		t.Fatalf("disabled transcribe: %d %s", code, body)
	}
}

func TestSettingsJeffStatus(t *testing.T) {
	h, _, _ := testHub(t)
	ok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" {
			w.WriteHeader(200)
			return
		}
		w.WriteHeader(404)
	}))
	defer ok.Close()
	h.Config.Jeff = JeffConfig{URL: ok.URL}
	jeff := h.settingsStatus(context.Background())["jeff"].(map[string]any)
	if jeff["reachable"] != true {
		t.Fatalf("%v", jeff)
	}
	ok.Close()
	jeff = h.settingsStatus(context.Background())["jeff"].(map[string]any)
	if jeff["reachable"] != false || jeff["error"] == nil {
		t.Fatalf("%v", jeff)
	}
}

func TestDisabledSkillsLeaveRoutingOptions(t *testing.T) {
	r := newRouteRig(t)
	r.f.picks[routeSkillAsk] = JeffChoice{"docs", 0.9}
	r.h.routeChat(context.Background(), r.p, "/tmp", "write a letter", "", false, false)
	if n := len(r.f.opts[routeSkillAsk]); n != len(routeSkills)+1 {
		t.Fatalf("all skills on: %d options", n)
	}
	v, _ := decodeSection("skills", r.h.settingsDefaults(), []byte(`{"disabled":["docs","pdf"]}`))
	if err := r.h.saveSetting("skills", v); err != nil {
		t.Fatal(err)
	}
	out := r.h.routeChat(context.Background(), r.p, "/tmp", "write a letter", "", false, false)
	opts := r.f.opts[routeSkillAsk]
	if len(opts) != len(routeSkills)-1 {
		t.Fatalf("got %d options", len(opts))
	}
	for _, o := range opts {
		if o.Name == "docs" || o.Name == "pdf" {
			t.Fatalf("disabled skill %s still offered", o.Name)
		}
	}
	if out.SkillHint != "" {
		t.Fatalf("hint for a disabled skill: %q", out.SkillHint)
	}
}

func TestJeffPicksCanBeSwitchedOff(t *testing.T) {
	r := newRouteRig(t)
	set := func(body string) {
		v, err := decodeSection("jeff", r.h.settingsDefaults(), []byte(body))
		if err != nil {
			t.Fatal(err)
		}
		r.h.settingsStore.mu.Lock()
		r.h.settingsStore.saved.Jeff = v.(*JeffSettings)
		r.h.settingsStore.mu.Unlock()
	}
	set(`{"enabled":true,"url":"http://x","pick_workstream":false,"pick_role":false}`)
	r.h.routeChat(context.Background(), r.p, "/tmp", "hello", "", true, true)
	if !slices.Equal(r.f.asked, []string{routeSkillAsk}) {
		t.Fatalf("asked %v", r.f.asked)
	}
	r.f.asked = nil
	set(`{"enabled":true,"url":"http://x","pick_skill":false}`)
	r.h.routeChat(context.Background(), r.p, "/tmp", "hello", "", true, true)
	if r.f.askedAbout(routeSkillAsk) || !r.f.askedAbout(routeRoleAsk) {
		t.Fatalf("asked %v", r.f.asked)
	}
}

func TestEarlyTitleSettings(t *testing.T) {
	r := newTitleRig(t)
	r.say(t, 1, 3)
	set := func(body string) {
		v, err := decodeSection("chats", r.h.settingsDefaults(), []byte(body))
		if err != nil {
			t.Fatal(err)
		}
		if err = r.h.saveSetting("chats", v); err != nil {
			t.Fatal(err)
		}
	}
	set(`{"early_titles":false}`)
	r.h.maybeEarlyTitle("chat")
	if len(r.calls) != 0 {
		t.Fatal("titled while early titles are off")
	}
	set(`{"early_titles":true}`)
	r.h.maybeEarlyTitle("chat")
	if len(r.calls) != 1 {
		t.Fatalf("calls=%d", len(r.calls))
	}
}

func TestChatLogSettings(t *testing.T) {
	h, _, _ := testHub(t)
	s := seedChatLog(t, h)
	v, _ := decodeSection("chats", h.settingsDefaults(), []byte(`{"chat_log":false}`))
	if err := h.saveSetting("chats", v); err != nil {
		t.Fatal(err)
	}
	if err := h.deleteSession(context.Background(), s.ID, false); err != nil {
		t.Fatal(err)
	}
	var n int
	h.db.QueryRow("SELECT count(*) FROM chat_log").Scan(&n)
	if n != 0 {
		t.Fatalf("chat log written while off: %d rows", n)
	}
}

func TestPruneChatLog(t *testing.T) {
	h, _, _ := testHub(t)
	old := time.Now().UTC().AddDate(0, 0, -40).Format(time.RFC3339)
	recent := time.Now().UTC().AddDate(0, 0, -2).Format(time.RFC3339)
	for id, at := range map[string]string{"old": old, "new": recent} {
		metadataExec(t, h.db,
			`INSERT INTO chat_log(session_id,project_id,ended_at,end_kind) VALUES(?,?,?,'delete')`,
			id, "p", at)
		metadataExec(t, h.db,
			"INSERT INTO session_role_log(session_id,at) VALUES(?,?)", id, at)
	}
	count := func(table string) (n int) {
		h.db.QueryRow("SELECT count(*) FROM " + table).Scan(&n)
		return
	}
	if err := h.pruneChatLog(true); err != nil || count("chat_log") != 2 {
		t.Fatalf("kept forever: %v %d", err, count("chat_log"))
	}
	v, _ := decodeSection("chats", h.settingsDefaults(), []byte(`{"chat_log_days":30}`))
	h.saveSetting("chats", v) // saving prunes at once
	if count("chat_log") != 1 || count("session_role_log") != 1 {
		t.Fatalf(
			"after prune: %d chat_log, %d role log",
			count("chat_log"),
			count("session_role_log"),
		)
	}
	var id string
	h.db.QueryRow("SELECT session_id FROM chat_log").Scan(&id)
	if id != "new" {
		t.Fatalf("kept %s", id)
	}
}

func TestGeneralistSetting(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db,
		`INSERT INTO projects(id,name,node_id,default_agent) VALUES(?,?,?,?)`,
		personalProjectID, "Personal", "laptop", "claude")
	roles := func() int {
		r, _ := h.roles(personalProjectID)
		return len(r)
	}
	set := func(body string) {
		v, _ := decodeSection("chats", h.settingsDefaults(), []byte(body))
		if err := h.saveSetting("chats", v); err != nil {
			t.Fatal(err)
		}
	}
	set(`{"generalist":false}`)
	h.seedGeneralists()
	if roles() != 0 {
		t.Fatal("seeded while off")
	}
	set(`{"generalist":true}`)
	if roles() != 1 {
		t.Fatal("turning it on should create the role")
	}
	set(`{"generalist":false}`)
	if roles() != 1 {
		t.Fatal("turning it off must not delete roles")
	}
}

func TestDisallowedSkillsAddPluginNames(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db,
		`INSERT INTO nodes(id,hostname,os,arch,version,agents,features,skills) VALUES
		('laptop','','','','','[]','[]',?)`,
		`[{"name":"frontend-design","description":"d","source":"frontend-design"},
		{"name":"mine","description":"","source":"user"}]`)
	v, _ := decodeSection("skills", h.settingsDefaults(),
		[]byte(`{"disabled":["frontend-design","mine"]}`))
	h.saveSetting("skills", v)
	got := h.disallowedSkills("laptop")
	want := []string{"frontend-design", "mine", "frontend-design:frontend-design"}
	if !slices.Equal(got, want) {
		t.Fatalf("got %v", got)
	}
}

func TestNodeSkillsInState(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	metadataExec(t, h.db,
		`INSERT INTO nodes(id,hostname,os,arch,version,agents,features,skills) VALUES
		('laptop','','','','','[]','[]',?)`, `[{"name":"pdf","description":"d","source":"user"}]`)
	var state struct {
		Nodes []struct {
			Skills []struct{ Name string } `json:"skills"`
		} `json:"nodes"`
	}
	request(t, client, "GET", server.URL+"/api/state", nil, 200, &state)
	if len(state.Nodes) != 1 || len(state.Nodes[0].Skills) != 1 ||
		state.Nodes[0].Skills[0].Name != "pdf" {
		t.Fatalf("%+v", state.Nodes)
	}
}

func TestBuildRouteSkills(t *testing.T) {
	skills := []proto.Skill{
		{Name: "brainstorming", Description: "You MUST use this.", Source: "superpowers"},
		{Name: "superpowers:docs", Description: "x", Source: "superpowers"},
		{Name: "docs", Description: "dup", Source: "user"},
		{Name: "demo-video", Description: "Long text the tuned reason replaces.", Source: "user"},
		{
			Name: "widget",
			Description: "Turn a widget into a clip for the team and everyone else on it. " +
				"More text.",
			Source: "user",
		},
		{Name: "zeta", Description: "Zeta thing", Source: "user"},
		{Name: "alpha", Description: "Alpha thing", Source: "user"},
		{Name: "hot", Description: "Hot thing", Source: "user"},
		{Name: "unused", Description: "Never used, no tuned reason", Source: "user"},
	}
	usage := map[string]skillUse{"hot": {Count: 9}, "alpha": {Count: 1}, "widget": {Count: 1}}
	got := buildRouteSkills(skills, []string{"zeta"}, usage)
	var names []string
	for _, c := range got {
		names = append(names, c.Name)
	}
	want := []string{"brainstorming", "docs", "demo-video", "hot", "alpha", "widget"}
	if !slices.Equal(names, want) {
		t.Fatalf("got %v want %v", names, want)
	}
	if got[0].Description != routeSkills[0].Description ||
		got[0].Hint != "superpowers:brainstorming" {
		t.Fatalf("tuned reason or hint wrong: %+v", got[0])
	}
	if got[1].Hint != "superpowers:docs" {
		t.Fatalf("first duplicate should win: %+v", got[1])
	}
	if got[2].Description != routeSkillsExtra[0].Description || got[2].Hint != "demo-video" {
		t.Fatalf("extra tuned reason wrong: %+v", got[2])
	}
	if d := got[5].Description; d != "Turn a widget into a clip for the team and everyone else on" {
		t.Fatalf("clipped description wrong: %q", d)
	}
}

func TestBuildRouteSkillsFallbackAndCap(t *testing.T) {
	got := buildRouteSkills(nil, []string{"docs"}, nil)
	if len(got) != len(routeSkills)-1 || got[0].Hint != got[0].Name {
		t.Fatalf("fallback: %d", len(got))
	}
	var many []proto.Skill
	used := map[string]skillUse{}
	for i := range 60 {
		name := fmt.Sprintf("s%02d", i)
		many = append(many, proto.Skill{Name: name, Source: "user"})
		used[name] = skillUse{Count: 1}
	}
	if n := len(buildRouteSkills(many, nil, used)); n != routeSkillCap {
		t.Fatalf("cap: %d", n)
	}
}
