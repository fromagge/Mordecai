package hub

import (
	"context"
	"crypto/ecdsa"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"path/filepath"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/BurntSushi/toml"
	"github.com/coder/websocket"
	"github.com/example/switchboard/internal/proto"
	"golang.org/x/crypto/bcrypt"
)

type NodeConfig struct {
	WakeCmd     []string `toml:"wake_cmd"`
	WakeTimeout string   `toml:"wake_timeout"`
	ID          string   `toml:"id"`
	Token       string   `toml:"token"`
	// Features, when set, is all this node may offer (e.g. ["jira","slack"]);
	// whatever else it claims is ignored.
	Features []string `toml:"features"`
}
type Transcribe struct {
	URL     string   `toml:"url"`
	Model   string   `toml:"model"`
	Cmd     []string `toml:"cmd"`
	Timeout string   `toml:"timeout"`
}

// PortalTarget defines a local app to proxy at /portal/<name>
type PortalTarget struct {
	Name   string `toml:"name"`             // URL path segment (e.g. "djx" → /portal/djx)
	URL    string `toml:"url"`              // Target base URL (e.g. "http://192.168.10.114:8080")
	Public bool   `toml:"public,omitempty"` // If true, no auth required
}
type Config struct {
	DownloadsDir   string        `toml:"downloads_dir"`
	Version        string        `toml:"-"`
	HistoryLimit   int           `toml:"history_limit"`
	Listen         string        `toml:"listen"`
	PasswordBcrypt string        `toml:"password_bcrypt"`
	DataDir        string        `toml:"data_dir"`
	Nodes          []NodeConfig  `toml:"nodes"`
	Auth           AuthConfig    `toml:"auth"`
	Transcribe     Transcribe    `toml:"transcribe"`
	Jeff           JeffConfig    `toml:"jeff"`
	GPU            GPUConfig     `toml:"gpu"`
	Qwen           QwenConfig    `toml:"qwen"`
	Search         SearchConfig  `toml:"search"`
	Browser        BrowserConfig `toml:"browser"`
	// SlackLive lists the nodes whose Slack live connection the hub turns on ("*": all of them).
	SlackLive []string `toml:"slack_live"`
	// PortalTargets are local apps proxied at /portal/<name>
	PortalTargets []PortalTarget `toml:"portal_targets"`
}

func LoadConfig(path string) (Config, error) {
	c := Config{Listen: "127.0.0.1:7777", DataDir: "data"}
	_, err := toml.DecodeFile(path, &c)
	if err == nil {
		err = validateWakeConfig(c.Nodes)
	}
	return c, err
}

type peer struct {
	features []string
	snapshot map[string]int64
	conn     *websocket.Conn
	send     chan proto.Message
	cancel   context.CancelFunc
	subs     map[string]bool
	pending  map[string]chan proto.Message
	done     <-chan struct{}
	calls    chan struct{} // in-flight hub.call slots (nodes only)
	// backlog holds history replays for this browser; the writer sends it
	// before any later message, so replays never run under the hub lock.
	backlogMu sync.Mutex
	backlog   [][]byte
	wake      chan struct{}
	visible   bool // a browser page that's on screen (it says so on connect and on each change)
}

// replay queues frames to be written ahead of anything queued after them.
func (p *peer) replay(frames [][]byte) {
	p.backlogMu.Lock()
	p.backlog = append(p.backlog, frames...)
	p.backlogMu.Unlock()
	select {
	case p.wake <- struct{}{}:
	default:
	}
}

type Hub struct {
	// titleCall replaces the model call for early titles in tests.
	titleCall func(Session, Project, string) (string, error)
	// learnCall replaces the model call of the learning loop in tests.
	learnCall func(Project, string) (json.RawMessage, error)
	learning  learning
	// jeff routes new chats; nil (Jeff off in Settings or no [jeff] url) turns routing off.
	// Read it through jeffClient: Settings swaps it while the hub runs.
	jeff   jeffChooser
	jeffMu sync.RWMutex

	aiHealth aiHealthTracker // samples of Jeff and Whisper calls
	gpu      *gpuScheduler   // one model on the GPU at a time; a passthrough unless [gpu] is on

	// personalRouter is the queued local router for projects with route_with = "qwen"; nil
	// (the default) leaves every chat on today's Jeff-if-free routing.
	personalRouter   personalRouter
	personalRouterMu sync.RWMutex
	routeWait        time.Duration // the router's wait cap; 0 means personalRouteWait
	// transcribeCall replaces the Whisper call of a voice chat in tests.
	transcribeCall func(ctx context.Context, sessionID, blobID, mediaType string) (string, error)
	pendingMu      sync.Mutex
	pending        map[string]context.CancelFunc // chats whose start is running in the background
	pendingWG      sync.WaitGroup

	settingsStore     settingsStore
	lastChatPrune     atomic.Int64 // unix seconds of the last chat log prune
	lastActivityPrune atomic.Int64 // unix seconds of the last activity log prune

	wakeMu sync.Mutex
	wakes  map[string]*nodeWake

	loginLimiter loginLimiter
	staticMu     sync.Mutex
	static       map[string]*staticAsset
	metricsCache overviewCache
	inputLocks   keyedLocks
	urgentMu     sync.Mutex
	urgent       urgentWakes
	// planMu serialises split-plan scheduling (starting tasks, waking planners).
	planMu              sync.Mutex
	knowledgeJobs       knowledgeJobs
	rpcCache            rpcCache
	slackFiles          slackFileGate
	cleanupMu           sync.Mutex
	importSweepMu       sync.Mutex
	importSweptAt       time.Time
	imagesMu            sync.Mutex
	lastWorktreeCleanup time.Time
	downloads           downloads
	Config              Config
	db                  *sql.DB
	// rdb is the read-only pool (openReader); use h.reader(), which falls back to db.
	rdb             *sql.DB
	memoryFlagCache memoryFlagCache
	mu              hubMutex
	logQueue        chan logEntry
	nodes           map[string]*peer
	// session -> node, learned from stored events (fast path for deltas)
	owners   map[string]string
	browsers map[*peer]bool
	slack    slackWatch
	assets   fs.FS
	metadata map[metadataKey]*metadataPush
	closed   bool
	authn    *authState
	// Web push (push.go): the VAPID key, loaded once; tests allow any push endpoint.
	pushMu      sync.Mutex
	vapid       *ecdsa.PrivateKey
	pushAnyHost bool

	// compressMu serialises Compress steps; compressAsked is when each chat was asked for its brief.
	compressMu    sync.Mutex
	compressAsked map[string]time.Time
}

func New(c Config, assets fs.FS) (*Hub, error) {
	if err := validateWakeConfig(c.Nodes); err != nil {
		return nil, err
	}
	if c.HistoryLimit < 0 {
		return nil, fmt.Errorf("history_limit must be positive")
	}
	if c.HistoryLimit == 0 {
		c.HistoryLimit = 150
	}
	authn, err := newAuthState(&c)
	if err != nil {
		return nil, err
	}
	seen, tokens := map[string]bool{}, map[string]bool{}
	for _, n := range c.Nodes {
		// A shared token would let one machine connect as another.
		if n.ID == "" || n.Token == "" || seen[n.ID] || tokens[n.Token] {
			return nil, fmt.Errorf("nodes require unique IDs and unique nonempty tokens")
		}
		if len(n.Token) < 32 {
			slog.Warn(
				"weak node token: use 32+ random characters (openssl rand -hex 32)",
				"node",
				n.ID,
				"length",
				len(n.Token),
			)
		}
		seen[n.ID], tokens[n.Token] = true, true
	}
	db, err := openDB(c.DataDir)
	if err != nil {
		return nil, err
	}
	rdb, err := openReader(c.DataDir)
	if err != nil {
		db.Close()
		return nil, err
	}
	if c.DownloadsDir == "" {
		c.DownloadsDir = filepath.Join(c.DataDir, "downloads")
	}
	h := &Hub{
		Config:   c,
		db:       db,
		rdb:      rdb,
		nodes:    map[string]*peer{},
		owners:   map[string]string{},
		browsers: map[*peer]bool{},
		assets:   assets,
		authn:    authn,
		logQueue: make(chan logEntry, 256),
	}
	if !authn.password {
		if _, err := db.Exec("DELETE FROM ui_sessions WHERE method='password'"); err != nil {
			db.Close()
			return nil, err
		}
	}
	if err := h.ReloadDownloads(); err != nil {
		db.Close()
		return nil, err
	}
	for _, n := range c.Nodes {
		if err := h.markDisconnected(n.ID); err != nil {
			db.Close()
			return nil, err
		}
	}
	if err := h.polishWorkstreams(); err != nil {
		db.Close()
		return nil, err
	}
	if err := h.backfillAllSiblingPaths(); err != nil {
		db.Close()
		return nil, err
	}
	h.initKnowledge()
	if err := h.loadSettings(); err != nil {
		db.Close()
		return nil, err
	}
	h.applyJeff()
	h.applyQwen()
	h.initGPU()
	h.resumePending()
	h.seedGeneralists()
	h.recordVersion()
	return h, nil
}
func (h *Hub) Close() error {
	h.cancelWakes()

	k := &h.knowledgeJobs
	if k.cancel != nil {
		k.mu.Lock()
		k.cancel()
		for _, timer := range k.digests {
			timer.Stop()
		}
		k.mu.Unlock()
		k.wg.Wait()
	}
	h.pendingWG.Wait()
	h.mu.Lock()
	h.closed = true
	for _, push := range h.metadata {
		if push.timer != nil {
			push.timer.Stop()
		}
	}
	// Record the disconnects here, while the database is still open; the connections' own cleanup
	// runs
	// after Close returns and finds them already gone.
	for id, p := range h.nodes {
		p.cancel()
		p.conn.CloseNow()
		h.markDisconnected(id)
		delete(h.nodes, id)
	}
	for p := range h.browsers {
		p.cancel()
		p.conn.CloseNow()
	}
	h.mu.Unlock()
	if h.rdb != nil {
		h.rdb.Close()
	}
	return h.db.Close()
}

// reader returns the read-only pool, or the writer connection for a Hub built without one.
func (h *Hub) reader() *sql.DB {
	if h.rdb != nil {
		return h.rdb
	}
	return h.db
}
func newID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}
func (h *Hub) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/node", h.nodeWS)
	mux.HandleFunc("/node/blob", h.nodeBlob)
	mux.HandleFunc("/node/blob/", h.nodeBlob)
	mux.HandleFunc("/dl/", h.download)
	mux.HandleFunc("/install.sh", h.installer)
	mux.HandleFunc("/api/login", h.login)
	mux.Handle("/api/logout", h.auth(http.HandlerFunc(h.logout)))
	h.registerAuth(mux)
	mux.Handle("/api/", h.auth(http.HandlerFunc(h.api)))
	mux.Handle("/scout/", h.auth(http.HandlerFunc(h.scout)))
	// Register portal targets (e.g., /portal/djx/, /portal/other/)
	h.registerPortals(mux)
	mux.HandleFunc("/", h.spa)
	return h.protect(gzipAPI(mux))
}
func respond(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, err error) {
	respond(w, status, map[string]string{"error": err.Error()})
}
func decode(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, proto.MaxFrameSize)
	d := json.NewDecoder(r.Body)
	return d.Decode(v)
}
func (h *Hub) sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	scheme := "http"
	if h.secure(r) {
		scheme = "https"
	}
	return origin == scheme+"://"+r.Host
}
func (h *Hub) auth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !h.sameOrigin(r) {
			fail(w, 403, fmt.Errorf("cross-origin request denied"))
			return
		}
		id, status, err := h.authenticate(w, r)
		if err != nil {
			fail(w, status, err)
			return
		}
		r = r.WithContext(context.WithValue(r.Context(), identityKey{}, id))
		next.ServeHTTP(w, r)
	})
}
func (h *Hub) login(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	if !h.sameOrigin(r) {
		w.WriteHeader(403)
		return
	}
	if !h.authn.password {
		fail(w, 403, fmt.Errorf("password login is disabled"))
		return
	}
	var body struct {
		Password string `json:"password"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if err := decode(w, r, &body); err != nil {
		fail(w, 400, err)
		return
	}
	if bcrypt.CompareHashAndPassword(
		[]byte(h.Config.PasswordBcrypt),
		[]byte(body.Password),
	) != nil {
		h.loginLimiter.allow("/api/login|"+h.clientIP(r), passwordTriesPerMinute)
		fail(w, 401, fmt.Errorf("invalid password"))
		return
	}
	if err := h.createSession(w, r, identity{Method: "password"}); err != nil {
		fail(w, 500, err)
		return
	}
	respond(w, 200, map[string]bool{"ok": true})
}
func (h *Hub) logout(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	if !h.sameOrigin(r) {
		w.WriteHeader(403)
		return
	}
	endSession := h.logoutURL(r)
	if c, err := r.Cookie("switchboard"); err == nil {
		if _, err := h.db.Exec(
			"DELETE FROM ui_sessions WHERE token_hash=?",
			tokenHash(c.Value),
		); err != nil {
			fail(w, 500, err)
			return
		}
	}
	http.SetCookie(
		w,
		&http.Cookie{
			Name:     "switchboard",
			Path:     "/",
			HttpOnly: true,
			SameSite: http.SameSiteStrictMode,
			MaxAge:   -1,
		},
	)
	out := map[string]any{"ok": true}
	if endSession != "" {
		out["end_session_url"] = endSession
	}
	respond(w, 200, out)
}
func (h *Hub) spa(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/api" || strings.HasPrefix(r.URL.Path, "/api/") {
		http.NotFound(w, r)
		return
	}
	if h.assets == nil {
		http.Error(w, "frontend unavailable", 503)
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/")
	if path == "" {
		path = "index.html"
	}
	if st, err := fs.Stat(h.assets, path); err != nil || st.IsDir() {
		path = "index.html"
	}
	h.serveAsset(w, r, path)
}
func (h *Hub) queue(p *peer, m proto.Message) {
	select {
	case p.send <- m:
	default:
		p.cancel()
	}
}
func (h *Hub) broadcast(m proto.Message) {
	stream := m.StreamName()
	encoded := false
	for p := range h.browsers {
		if !p.subs[stream] {
			continue
		}
		if !encoded {
			// Annotate and encode once, however many browsers watch.
			if m.Type == "session.event" {
				m.Event = annotateTools(m.Event)
			}
			m.Encoded, encoded = proto.Raw(m), true
		}
		h.queue(p, m)
	}
}
func makePeer(ctx context.Context, c *websocket.Conn) (*peer, context.Context) {
	ctx, cancel := context.WithCancel(ctx)
	p := &peer{
		conn:    c,
		send:    make(chan proto.Message, 1024),
		cancel:  cancel,
		subs:    map[string]bool{},
		pending: map[string]chan proto.Message{},
		done:    ctx.Done(),
		wake:    make(chan struct{}, 1),
	}
	go func() {
		defer cancel()
		defer c.CloseNow()
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		write := func(b []byte) bool {
			wctx, stop := context.WithTimeout(ctx, 15*time.Second)
			defer stop()
			return c.Write(wctx, websocket.MessageText, b) == nil
		}
		flush := func() bool {
			p.backlogMu.Lock()
			frames := p.backlog
			p.backlog = nil
			p.backlogMu.Unlock()
			for _, b := range frames {
				if !write(b) {
					return false
				}
			}
			return true
		}
		for {
			select {
			case <-ctx.Done():
				return
			case <-p.wake:
				if !flush() {
					return
				}
			case m := <-p.send:
				b := m.Encoded
				if b == nil {
					b = proto.Raw(m)
				}
				if !flush() || !write(b) {
					return
				}
			case <-ticker.C:
				pctx, stop := context.WithTimeout(ctx, 10*time.Second)
				err := c.Ping(pctx)
				stop()
				if err != nil {
					return
				}
			}
		}
	}()
	c.SetReadLimit(proto.MaxFrameSize)
	return p, ctx
}
func (h *Hub) nodeWS(w http.ResponseWriter, r *http.Request) {
	id := h.requestNode(r)
	if id == "" {
		fail(w, 401, fmt.Errorf("invalid node token"))
		return
	}
	c, err := websocket.Accept(
		w,
		r,
		&websocket.AcceptOptions{
			CompressionMode:      websocket.CompressionNoContextTakeover,
			CompressionThreshold: 4096,
		},
	)
	if err != nil {
		return
	}
	p, ctx := makePeer(r.Context(), c)
	defer p.cancel()
	defer c.CloseNow()
	helloCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	_, b, err := c.Read(helloCtx)
	cancel()
	var hello proto.Message
	if err != nil || json.Unmarshal(b, &hello) != nil || hello.Type != "hello" ||
		hello.NodeID != id {
		return
	}
	if hello.Features == nil {
		hello.Features = []string{}
	}
	for _, n := range h.Config.Nodes {
		if n.ID == id && n.Features != nil {
			hello.Features = slices.DeleteFunc(
				hello.Features,
				func(f string) bool { return !slices.Contains(n.Features, f) },
			)
		}
	}
	p.features = hello.Features
	if update := h.nodeUpdate(hello, requestOrigin(r)); update.Type != "" {
		h.queue(p, update)
	}
	var oldVersion string
	h.db.QueryRow("SELECT version FROM nodes WHERE id=?", id).Scan(&oldVersion)
	if oldVersion != "" && hello.Version != "" && oldVersion != hello.Version {
		h.logActivity(systemActor("deploy"), "node_version", "node", id, hello.Hostname,
			map[string]string{"from": oldVersion, "to": hello.Version})
	}
	h.mu.Lock()
	_, err = h.db.Exec(
		`INSERT INTO nodes(id,hostname,os,arch,version,agents,features,skills)
		VALUES(?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET
			hostname=excluded.hostname,
			os=excluded.os,
			arch=excluded.arch,
			version=excluded.version,
			agents=excluded.agents,
			features=excluded.features,
			skills=excluded.skills`,
		id,
		hello.Hostname,
		hello.OS,
		hello.Arch,
		hello.Version,
		string(proto.Raw(hello.Agents)),
		string(proto.Raw(p.features)),
		string(proto.Raw(cleanSkills(hello.Skills))),
	)
	if err != nil {
		h.mu.Unlock()
		return
	}
	if old := h.nodes[id]; old != nil {
		old.cancel()
	}
	if err = h.reconcile(id, hello); err != nil {
		h.mu.Unlock()
		return
	}
	p.snapshot = map[string]int64{}
	for _, s := range hello.Sessions {
		p.snapshot["session:"+s.SessionID] = s.Seq
		var exists int
		if err = h.db.QueryRow(
			"SELECT count(*) FROM sessions WHERE id=? AND node_id=?",
			s.SessionID,
			id,
		).Scan(&exists); err != nil {
			h.mu.Unlock()
			return
		}
		if exists == 0 {
			h.queue(p, proto.Message{Type: "session.stop", SessionID: s.SessionID})
		}
	}
	for _, t := range hello.Terminals {
		p.snapshot["term:"+t.TermID] = t.Seq
		var exists int
		if err = h.db.QueryRow(
			"SELECT count(*) FROM terminals WHERE id=? AND node_id=?",
			t.TermID,
			id,
		).Scan(&exists); err != nil {
			h.mu.Unlock()
			return
		}
		if exists == 0 {
			h.queue(p, proto.Message{Type: "term.close", TermID: t.TermID})
		}
	}
	h.nodes[id] = p
	h.broadcast(proto.Message{Type: "node.status", NodeID: id, Online: true, Features: p.features})
	h.mu.Unlock()
	if slices.Contains(p.features, "slack") {
		h.slackOnline(id)
	}
	defer func() {
		h.mu.Lock()
		if h.nodes[id] == p {
			delete(h.nodes, id)
			if err := h.markDisconnected(id); err != nil {
				slog.Error("mark node disconnected", "node", id, "error", err)
			}
			if h.slack.setLive(id, false) {
				h.broadcast(
					proto.Message{
						Type:   "slack.live",
						NodeID: id,
						Event:  proto.Raw(map[string]bool{"connected": false}),
					},
				)
			}
			h.broadcast(
				proto.Message{Type: "node.status", NodeID: id, Online: false, Features: p.features},
			)
		}
		h.mu.Unlock()
	}()
	var limit nodeLimiter
	for {
		_, b, err = c.Read(ctx)
		if err != nil {
			return
		}
		if limit.wait(ctx, len(b)) != nil {
			return
		}
		var m proto.Message
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		h.mu.Lock()
		if h.nodes[id] != p {
			h.mu.Unlock()
			return
		}
		err = h.nodeMessage(id, p, m)
		h.mu.Unlock()
		if err != nil {
			slog.Error("node event rejected", "node", id, "error", err)
			return
		}
	}
}

const nodeCallSlots = 8

// recoverJob keeps a panic in background work from taking the whole hub down.
func recoverJob(what string) {
	if r := recover(); r != nil {
		slog.Error("recovered panic", "in", what, "panic", r, "stack", string(debug.Stack()))
	}
}

// maxDeltaBytes caps one streaming delta; real ones are a few hundred bytes.
const maxDeltaBytes = 64 << 10

// liveOnly reports events that are only relayed to browsers, never stored:
// streaming text/tool output deltas and thinking-token ticks.
func liveOnly(event json.RawMessage) bool {
	var head struct {
		Type    string `json:"type"`
		Subtype string `json:"subtype"`
	}
	if json.Unmarshal(event, &head) != nil {
		return false
	}
	return head.Type == "stream_delta" || head.Type == "tool_output_delta" ||
		(head.Type == "system" && head.Subtype == "thinking_tokens")
}

func (h *Hub) nodeMessage(id string, p *peer, m proto.Message) error {
	if m.Type == "slack.live" {
		h.slackLiveMessage(id, m.Event)
		return nil
	}
	if m.Type == "hub.call" {
		// At most nodeCallSlots calls per node at once: a node can't queue unbounded hub work.
		if p.calls == nil {
			p.calls = make(chan struct{}, nodeCallSlots)
		}
		select {
		case p.calls <- struct{}{}:
		default:
			h.queue(
				p,
				proto.Message{
					Type:  "reply",
					ID:    m.ID,
					Error: "too many hub calls at once; retry shortly",
				},
			)
			return nil
		}
		go func() {
			defer func() { <-p.calls }()
			defer recoverJob("hub.call " + m.Method)
			result, err := h.hubCall(id, m.SessionID, m.Method, m.Params)
			reply := proto.Message{
				Type:   "reply",
				ID:     m.ID,
				OK:     err == nil,
				Result: proto.Raw(result),
			}
			if err != nil {
				reply.Error = err.Error()
			}
			h.mu.Lock()
			defer h.mu.Unlock()
			if !h.closed && h.nodes[id] == p {
				h.queue(p, reply)
			}
		}()
		return nil
	}

	if m.Type == "reply" {
		if ch := p.pending[m.ID]; ch != nil {
			select {
			case ch <- m:
			default:
			}
		}
		return nil
	}
	if m.Type == "session.event" && h.owners[m.SessionID] == id && m.Seq > 0 && liveOnly(m.Event) {
		// Streaming deltas are shown live and never stored: no database work at all.
		if len(m.Event) <= maxDeltaBytes {
			h.broadcast(m)
		}
		h.queue(p, proto.Message{Type: "ack", Stream: m.StreamName(), Seq: m.Seq})
		return nil
	}
	if m.Type == "session.event" || m.Type == "session.exit" {
		s, err := h.session(m.SessionID)
		if err == sql.ErrNoRows {
			h.queue(p, proto.Message{Type: "session.stop", SessionID: m.SessionID})
			h.queue(p, proto.Message{Type: "ack", Stream: m.StreamName(), Seq: m.Seq})
			return nil
		}
		if err != nil {
			return err
		}
		defer h.trackMetadata(metadataKey{id: m.SessionID})()
		if s.NodeID != id {
			return fmt.Errorf("session owned by another node")
		}
		if h.owners == nil {
			h.owners = map[string]string{}
		}
		h.owners[m.SessionID] = id
		var stoppedSeq int64
		if err = h.db.QueryRow(
			"SELECT tui_stop_seq FROM sessions WHERE id=?",
			m.SessionID,
		).Scan(&stoppedSeq); err != nil {
			return err
		}
		if m.Type == "session.event" {
			if m.Seq <= 0 || !json.Valid(m.Event) {
				return fmt.Errorf("invalid event")
			}
			if liveOnly(m.Event) {
				if len(m.Event) <= maxDeltaBytes {
					h.broadcast(m)
				}
				h.queue(p, proto.Message{Type: "ack", Stream: m.StreamName(), Seq: m.Seq})
				return nil
			}
			m.Event = warnSwitchboardInit(m.Event)
			// Store media first: redacting raw base64 mangles it (a secret pattern almost always
			// matches somewhere in megabytes of it), and stored media is only an id.
			m.Event, err = h.storeEventImages(m.Event)
			if err != nil {
				return err
			}
			m.Event = redactSecrets(m.Event)
			tx, err := h.db.Begin()
			if err != nil {
				return err
			}
			defer tx.Rollback()
			res, err := tx.Exec(
				`INSERT OR IGNORE INTO session_events(session_id,seq,json,metric_agent)
				VALUES(?,?,?,COALESCE((SELECT agent FROM sessions WHERE id=?),''))`,
				m.SessionID,
				m.Seq,
				string(m.Event),
				m.SessionID,
			)
			if err != nil {
				return err
			}
			count, _ := res.RowsAffected()
			if count == 0 {
				if err = tx.Commit(); err != nil {
					return err
				}
				h.queue(p, proto.Message{Type: "ack", Stream: m.StreamName(), Seq: m.Seq})
				return nil
			}
			var init struct {
				Type      string `json:"type"`
				Subtype   string `json:"subtype"`
				SessionID string `json:"session_id"`
				ToolName  string `json:"tool_name"`
			}
			json.Unmarshal(m.Event, &init)
			snapshot, live := p.snapshot[m.StreamName()]
			historical := (live && m.Seq <= snapshot) || s.Status == "tui" || m.Seq <= stoppedSeq
			if init.Type == "result" && !historical {
				_, err = tx.Exec("UPDATE sessions SET status='idle' WHERE id=?", m.SessionID)
				go h.refreshCopilotQuota(id, s.Agent)
			} else if init.Type == "system" && init.Subtype == "background_tasks_changed" &&
				!historical {
				var bg struct {
					Tasks []json.RawMessage `json:"tasks"`
				}
				json.Unmarshal(m.Event, &bg)
				_, err = tx.Exec(
					"UPDATE sessions SET background_tasks=? WHERE id=?",
					len(bg.Tasks),
					m.SessionID,
				)
			} else if (init.Type == "assistant" || init.Type == "user") && !historical {
				_, err = tx.Exec("UPDATE sessions SET status='running' WHERE id=?", m.SessionID)
			}
			if err != nil {
				return err
			}
			if init.Type == "assistant" {
				// A Claude chat's context size is what its latest call read: fresh input
				// plus cached input. Sub-agent calls have their own, smaller context.
				var u struct {
					Parent  *string `json:"parent_tool_use_id"`
					Message struct {
						ID    string `json:"id"`
						Usage struct {
							In     int64 `json:"input_tokens"`
							Read   int64 `json:"cache_read_input_tokens"`
							Create int64 `json:"cache_creation_input_tokens"`
							Out    int64 `json:"output_tokens"`
						} `json:"usage"`
					} `json:"message"`
				}
				parsed := json.Unmarshal(m.Event, &u) == nil
				// Every call's tokens add to the chat's total once: a call's content blocks
				// arrive as several events carrying the same message id and usage.
				if parsed && u.Message.ID != "" {
					used := u.Message.Usage
					if n := used.In + used.Read + used.Create + used.Out; n > 0 {
						if _, err = tx.Exec(
							`UPDATE sessions SET tokens_total=tokens_total+?,usage_msg_id=?
							WHERE id=? AND usage_msg_id<>?`,
							n,
							u.Message.ID,
							m.SessionID,
							u.Message.ID,
						); err != nil {
							return err
						}
					}
				}
				if parsed && (u.Parent == nil || *u.Parent == "") &&
					agentKindOn(tx, s.NodeID, s.Agent) == "claude" {
					if n := u.Message.Usage.In + u.Message.Usage.Read + u.Message.Usage.Create; n > 0 {
						if _, err = tx.Exec(
							"UPDATE sessions SET context_tokens=? WHERE id=?",
							n,
							m.SessionID,
						); err != nil {
							return err
						}
					}
				}
			}
			if init.Type == "rate_limit_event" {
				_, err = tx.Exec(
					`INSERT INTO agent_limits(node_id,agent,json,at)
					SELECT node_id,agent,?,unixepoch() FROM sessions WHERE id=?
ON CONFLICT(node_id,agent) DO UPDATE SET json=excluded.json,at=excluded.at
WHERE excluded.at>=agent_limits.at`,
					string(m.Event),
					m.SessionID,
				)
				if err != nil {
					return err
				}
			}
			if init.Type == "system" && init.Subtype == "init" && init.SessionID != "" {
				_, err = tx.Exec(
					"UPDATE sessions SET cli_session_id=? WHERE id=?",
					init.SessionID,
					m.SessionID,
				)
				if err != nil {
					return err
				}
			}
			if err = tx.Commit(); err != nil {
				return err
			}
			// A question needs the user's answer; auto-approve cannot give one.
			autoApprove := init.Type == "permission_request" &&
				init.ToolName != "AskUserQuestion" &&
				init.ToolName != "mcp__switchboard__delete_chats" &&
				init.ToolName != "mcp__switchboard__compress" &&
				h.autoApproves(s)
			h.broadcast(m)
			if h.recordPRs(m.SessionID, m.Seq, m.Event) {
				h.scheduleMetadata(metadataKey{id: m.SessionID})
			}
			if init.Type == "result" && !historical {
				go h.planTurnEnded(m.SessionID)
				go h.compressTurnEnded(m.SessionID)
				go h.maybeFallback(m.SessionID, m.Event)
				go h.maybeEarlyTitle(m.SessionID)
			}
			if !historical && !h.anyPageVisibleLocked() {
				if what, attention := sessionAlert(m.Event); what != "" &&
					!autoApprove {
					go h.pushSession(s, what, attention)
				}
			}
			if autoApprove && !historical {
				var req struct {
					RequestID string `json:"request_id"`
				}
				if json.Unmarshal(m.Event, &req) == nil && req.RequestID != "" {
					h.queue(
						p,
						proto.Message{
							Type:      "session.permission",
							SessionID: m.SessionID,
							RequestID: req.RequestID,
							Behavior:  "allow",
						},
					)
				}
			}
		} else {
			if seq, live := p.snapshot[m.StreamName()]; (live && m.Seq <= seq) ||
				(stoppedSeq > 0 && m.Seq > 0 && m.Seq <= stoppedSeq) {
				h.queue(p, proto.Message{Type: "ack", Stream: m.StreamName(), Seq: m.Seq})
				return nil
			}
			status := "exited"
			if s.Status == "tui" {
				status = "tui"
			} else if m.Reason == "idle" || m.Reason == "tui" || m.Reason == "signin" {
				status = "sleeping"
			}
			if _, err = h.db.Exec(
				"UPDATE sessions SET status=?,background_tasks=0 WHERE id=?",
				status,
				m.SessionID,
			); err != nil {
				return err
			}
			if m.Seq > 0 && (m.Code != 0 || m.Error != "") {
				if _, err = h.db.Exec(
					"UPDATE sessions SET attention_seq=MAX(attention_seq,?) WHERE id=?",
					m.Seq,
					m.SessionID,
				); err != nil {
					return err
				}
				if !h.anyPageVisibleLocked() {
					go h.pushSession(s, "Session failed", true)
				}
			}
			h.broadcast(m)
		}
	} else if m.Type == "term.output" || m.Type == "term.exit" {
		var nodeID string
		if err := h.db.QueryRow(
			"SELECT node_id FROM terminals WHERE id=?",
			m.TermID,
		).Scan(&nodeID); err != nil {
			if err == sql.ErrNoRows {
				h.queue(p, proto.Message{Type: "term.close", TermID: m.TermID})
				h.queue(p, proto.Message{Type: "ack", Stream: m.StreamName(), Seq: m.Seq})
				return nil
			}
			return err
		}
		defer h.trackMetadata(metadataKey{terminal: true, id: m.TermID})()
		if nodeID != id {
			return fmt.Errorf("terminal owned by another node")
		}
		if m.Type == "term.exit" {
			if seq, live := p.snapshot[m.StreamName()]; live && m.Seq <= seq {
				h.queue(p, proto.Message{Type: "ack", Stream: m.StreamName(), Seq: m.Seq})
				return nil
			}
			if _, err := h.db.Exec("UPDATE terminals SET status='exited' WHERE id=?", m.TermID); err != nil {
				return err
			}
			if err := h.finishTUI(m.TermID); err != nil {
				return err
			}
			h.broadcast(m)
			if err := h.dropExitedTerminals(id); err != nil {
				return err
			}
			h.queue(p, proto.Message{Type: "ack", Stream: m.StreamName(), Seq: m.Seq})
			return nil
		}
		h.broadcast(m)
	} else {
		return fmt.Errorf("unsupported node message %q", m.Type)
	}
	h.queue(p, proto.Message{Type: "ack", Stream: m.StreamName(), Seq: m.Seq})
	return nil
}
func (h *Hub) call(ctx context.Context, nodeID string, m proto.Message) (json.RawMessage, error) {
	if wakeableMessage(m.Type) {
		if err := h.ensureNode(ctx, nodeID); err != nil {
			return nil, err
		}
	}

	m.ID = newID()
	ch := make(chan proto.Message, 1)
	h.mu.Lock()
	p := h.nodes[nodeID]
	if p == nil {
		h.mu.Unlock()
		return nil, fmt.Errorf("node offline")
	}
	if len(p.pending) >= 256 {
		h.mu.Unlock()
		return nil, fmt.Errorf("too many pending node calls")
	}
	p.pending[m.ID] = ch
	h.queue(p, m)
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(p.pending, m.ID); h.mu.Unlock() }()
	timeout := 45 * time.Second
	if m.Type == "rpc" && m.Method == "analyze" {
		timeout = 6 * time.Minute
	} else if m.Type == "rpc" &&
		(strings.HasPrefix(m.Method, "history.") || m.Method == "memory.list") {
		timeout = 3 * time.Minute
	} else if m.Type == "rpc" && m.Method == "prboard.refresh" {
		timeout = 2 * time.Minute
	} else if m.Type == "files.save" {
		timeout = 30 * time.Minute // the node downloads up to 1 GB from the hub
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	select {
	case reply := <-ch:
		if !reply.OK {
			return nil, fmt.Errorf("%s", reply.Error)
		}
		return reply.Result, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-p.done:
		return nil, fmt.Errorf("node disconnected")
	}
}
func (h *Hub) browserWS(w http.ResponseWriter, r *http.Request) {
	c, err := websocket.Accept(
		w,
		r,
		&websocket.AcceptOptions{
			CompressionMode:      websocket.CompressionNoContextTakeover,
			CompressionThreshold: 4096,
		},
	)
	if err != nil {
		return
	}
	p, ctx := makePeer(r.Context(), c)
	defer p.cancel()
	defer c.CloseNow()
	who := h.userActor(r)
	h.mu.Lock()
	h.browsers[p] = true
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.browsers, p); h.mu.Unlock() }()
	for {
		_, b, err := c.Read(ctx)
		if err != nil {
			return
		}
		var m proto.Message
		if err = json.Unmarshal(b, &m); err != nil {
			continue
		}
		if m.Type == "visible" {
			h.mu.Lock()
			p.visible = m.OK
			h.mu.Unlock()
			continue
		}
		if m.Type == "sub" || m.Type == "unsub" {
			h.mu.Lock()
			if m.Type == "unsub" {
				delete(p.subs, m.Stream)
			} else if m.Stream == "nodes" {
				p.subs[m.Stream] = true
				for _, n := range h.Config.Nodes {
					status, e := h.nodeStatus(n.ID)
					if e != nil {
						err = e
						break
					}
					h.queue(p, status)
				}
				for node, badge := range h.slack.lastBadges() {
					h.queue(p, proto.Message{Type: "slack.unread", NodeID: node, Event: proto.Raw(badge)})
				}
				for _, node := range h.slack.liveNodes() {
					h.queue(p, proto.Message{
						Type:   "slack.live",
						NodeID: node,
						Event:  proto.Raw(map[string]bool{"connected": true}),
					})
				}
				// Someone is looking again: catch Slack up first, without waiting for the next
				// poll.
				for _, node := range h.slackNodesLocked() {
					h.slackNow(node)
				}
			} else if m.Stream == "sessions" {
				p.subs[m.Stream] = true
			} else if strings.HasPrefix(m.Stream, "session:") {
				sessionID := strings.TrimPrefix(m.Stream, "session:")
				// seq on a sub is what the browser already has: -1 means live
				// events only (sidebar watchers), n>0 means send what came after n.
				history, truncated, e := h.historySince(sessionID, m.Seq, m.HistLimit)
				if e != nil {
					err = e
				} else {
					if truncated {
						history = append([]proto.Message{{
							Type:      "session.history_truncated",
							SessionID: sessionID,
							FirstSeq:  history[0].Seq,
						}}, history...)
					}
					frames := make([][]byte, len(history))
					for i, event := range history {
						frames[i] = proto.Raw(event)
					}
					// Queued under the lock (so live events come after it), written outside it.
					p.replay(frames)
					p.subs[m.Stream] = true
				}
			} else if strings.HasPrefix(m.Stream, "term:") {
				p.subs[m.Stream] = true
			} else {
				err = fmt.Errorf("invalid stream")
			}
			h.mu.Unlock()
		} else {
			result, commandErr := h.command(ctx, m)
			if commandErr == nil {
				h.logBrowserCommand(who, m)
			}
			reply := proto.Message{Type: "reply", ID: m.ID, OK: commandErr == nil, Result: proto.Raw(result)}
			if commandErr != nil {
				reply.Error = commandErr.Error()
			}
			h.mu.Lock()
			h.queue(p, reply)
			h.mu.Unlock()
			continue
		}
		if m.ID != "" || err != nil {
			reply := proto.Message{Type: "reply", ID: m.ID, OK: err == nil}
			if err != nil {
				reply.Error = err.Error()
			}
			h.mu.Lock()
			h.queue(p, reply)
			h.mu.Unlock()
		}
	}
}

func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func (h *Hub) markDisconnected(id string) error {
	check, err := h.trackNodeMetadata(id)
	if err != nil {
		return err
	}
	defer check()
	return h.disconnectRows(id)
}

func (h *Hub) disconnectRows(id string) error {
	if _, err := h.db.Exec(
		"UPDATE sessions SET status='exited',background_tasks=0 WHERE node_id=? AND status IN ('running','idle','starting')",
		id,
	); err != nil {
		return err
	}
	_, err := h.db.Exec(
		"UPDATE terminals SET status='exited' WHERE node_id=? AND status='open'",
		id,
	)
	return err
}

// dropExitedTerminals deletes a node's exited terminals; an exited shell has
// nothing left to show. Caller holds h.mu.
func (h *Hub) dropExitedTerminals(node string) error {
	rows, err := h.db.Query("SELECT id FROM terminals WHERE node_id=? AND status='exited'", node)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		if err = h.finishTUI(id); err != nil {
			return err
		}
		if _, err = h.db.Exec("DELETE FROM terminals WHERE id=? AND status='exited'", id); err != nil {
			return err
		}
		h.broadcast(proto.Message{Type: "terminal.deleted", ID: id})
	}
	return nil
}

func (h *Hub) reconcile(id string, hello proto.Message) error {
	check, err := h.trackNodeMetadata(id)
	if err != nil {
		return err
	}
	defer check()
	if err := h.disconnectRows(id); err != nil {
		return err
	}
	for _, s := range hello.Sessions {
		if s.Status != "running" && s.Status != "idle" {
			continue
		}
		_, err := h.db.Exec(
			"UPDATE sessions SET status=? WHERE id=? AND node_id=?",
			s.Status,
			s.SessionID,
			id,
		)
		if err != nil {
			return err
		}
	}
	for _, t := range hello.Terminals {
		if _, err := h.db.Exec(
			"UPDATE terminals SET status='open' WHERE id=? AND node_id=?",
			t.TermID,
			id,
		); err != nil {
			return err
		}
	}
	_, err = h.db.Exec(
		`UPDATE sessions SET status='sleeping',background_tasks=0
		WHERE node_id=? AND status='tui'
		AND id NOT IN (
			SELECT p.session_id FROM terminal_profiles p
			JOIN terminals t ON t.id=p.term_id
			WHERE t.status='open' AND p.session_id IS NOT NULL
		)`,
		id,
	)
	if err != nil {
		return err
	}
	// Terminals the node no longer reports are gone for good.
	if err = h.dropExitedTerminals(id); err != nil {
		return err
	}
	_, err = h.db.Exec(
		`UPDATE sessions SET status='tui'
		WHERE node_id=? AND id IN (
			SELECT p.session_id FROM terminal_profiles p
			JOIN terminals t ON t.id=p.term_id
			WHERE t.status='open'
		)`,
		id,
	)
	return err
}

func (h *Hub) nodeStatus(id string) (proto.Message, error) {
	status := proto.Message{Type: "node.status", NodeID: id, Features: []string{}}
	if p := h.nodes[id]; p != nil {
		status.Online = true
		status.Features = p.features
		return status, nil
	}
	var features string
	err := h.db.QueryRow("SELECT features FROM nodes WHERE id=?", id).Scan(&features)
	if err == sql.ErrNoRows {
		return status, nil
	}
	if err != nil {
		return status, err
	}
	err = json.Unmarshal([]byte(features), &status.Features)
	return status, err
}

// registerPortals adds a single catch-all handler for /portal/ that dispatches to the configured
// targets (Settings > portals, falling back to hub.toml portal_targets).
func (h *Hub) registerPortals(mux *http.ServeMux) {
	mux.HandleFunc("/portal/", h.portalDispatch)
}

// portalDispatch handles /portal/<name>/... : private targets need a login, public ones do not.
func (h *Hub) portalDispatch(w http.ResponseWriter, r *http.Request) {
	name, _, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, "/portal/"), "/")
	var target *PortalTargetSettings
	for _, pt := range h.settings().Portals {
		if pt.Name == name && name != "" {
			target = &pt
			break
		}
	}
	if target == nil {
		http.NotFound(w, r)
		return
	}
	if r.URL.Path == "/portal/"+name {
		http.Redirect(w, r, "/portal/"+name+"/", http.StatusMovedPermanently)
		return
	}
	proxy := h.portalProxy(*target)
	if target.Public {
		proxy.ServeHTTP(w, r)
		return
	}
	h.auth(proxy).ServeHTTP(w, r)
}

// portalProxy streams a portal target: ranges, long jobs and websockets pass through, and the
// /portal/<name> prefix is stripped before the request reaches the app.
func (h *Hub) portalProxy(target PortalTargetSettings) http.Handler {
	u, err := url.Parse(target.URL)
	if err != nil {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "bad portal url", http.StatusInternalServerError)
		})
	}
	prefix := "/portal/" + target.Name
	return &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(u)
			pr.Out.URL.Path = strings.TrimPrefix(pr.In.URL.Path, prefix)
			pr.Out.URL.RawPath = ""
			pr.Out.Host = u.Host
			pr.Out.Header.Del("Cookie") // the hub login cookie is not the app's business
		},
		FlushInterval: -1,
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			http.Error(w, "portal target unreachable: "+err.Error(), http.StatusBadGateway)
		},
	}
}
