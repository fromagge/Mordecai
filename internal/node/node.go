package node

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/coder/websocket"
	"github.com/creack/pty"
	"github.com/example/switchboard/internal/proto"
)

type terminal struct {
	file *os.File
	cmd  *exec.Cmd
}
type Node struct {
	skills skillSet // repo skills and agents bundle (skillsync.go)
	// skillOnce guards the lazy skills loop; runCtx is the node-lifetime ctx.
	skillOnce sync.Once
	runCtx    context.Context
	flushHub  func(context.Context) error

	idle            idleTracker
	activeWork      int
	passiveWork     int
	draining        bool
	connected       bool
	writing         bool
	closeHub        func(string) error
	now             func() time.Time
	shutdownCommand func(context.Context) error

	heavyLane, slackLane, uiLane, boardLane rpcLane
	hubPending                              map[string]chan proto.Message
	pendingUpdate                           *proto.Message
	selfSHA                                 string
	sameBytesLogged                         bool
	updateInstalled                         bool
	launchdRefreshStarted                   bool
	statuses                                map[string]string
	permissions                             map[string]*permissionBridge
	versions                                []proto.Agent
	Version                                 string
	Config                                  Config
	mu                                      sync.Mutex
	streams                                 map[string][]proto.Message
	seq                                     map[string]int64
	runners                                 map[string]Runner
	terms                                   map[string]*terminal
	notify                                  chan struct{}
	replies                                 chan proto.Message
	lastHousekeep                           *DiskReport
}

func New(c Config) *Node {
	n := &Node{
		Config:      c,
		now:         time.Now,
		idle:        idleTracker{boot: time.Now(), since: time.Now()},
		heavyLane:   newLane(2, 64, 5*time.Minute),
		slackLane:   newLane(4, 64, 45*time.Second),
		uiLane:      newLane(8, 64, 45*time.Second),
		boardLane:   newLane(2, 8, 110*time.Second),
		hubPending:  map[string]chan proto.Message{},
		Version:     "dev",
		statuses:    map[string]string{},
		permissions: map[string]*permissionBridge{},
		streams:     map[string][]proto.Message{},
		seq:         map[string]int64{},
		runners:     map[string]Runner{},
		terms:       map[string]*terminal{},
		notify:      make(chan struct{}, 1),
		replies:     make(chan proto.Message, 128),
	}
	n.versions = n.agentVersions(context.Background())
	return n
}
func (n *Node) emit(m proto.Message) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.emitLocked(m)
}

func (n *Node) emitLocked(m proto.Message) {
	if m.Type == "session.event" || m.Type == "session.exit" || m.Type == "term.output" ||
		m.Type == "term.exit" {
		n.activityLocked()
	}
	s := m.StreamName()
	n.seq[s]++
	m.Seq = n.seq[s]
	frames := append(n.streams[s], m)
	if len(frames) > 5000 {
		frames = frames[len(frames)-5000:]
	}
	n.streams[s] = frames
	select {
	case n.notify <- struct{}{}:
	default:
	}
}
func (n *Node) Run(ctx context.Context) error {
	defer func() {
		n.mu.Lock()
		runners := make([]Runner, 0, len(n.runners))
		for _, r := range n.runners {
			runners = append(runners, r)
		}
		terms := make([]*terminal, 0, len(n.terms))
		for _, t := range n.terms {
			terms = append(terms, t)
		}
		bridges := make([]*permissionBridge, 0, len(n.permissions))
		for _, b := range n.permissions {
			if b != nil {
				bridges = append(bridges, b)
			}
		}
		n.mu.Unlock()
		for _, b := range bridges {
			b.Close()
		}
		for _, r := range runners {
			r.Stop()
		}
		for _, t := range terms {
			syscall.Kill(-t.cmd.Process.Pid, syscall.SIGKILL)
			t.file.Close()
		}
	}()
	if n.Config.Slack != nil {
		// So the first @mention after a restart finds the people list already read.
		go n.Config.Slack.warmDirectory()
	}
	go n.idleShutdownLoop(ctx)
	go n.housekeepLoop(ctx)
	n.runCtx = ctx
	if n.usesPowers() {
		n.startSkillLoop(ctx)
	}
	go n.graphifyLoop(ctx)
	go reapLoop(ctx)
	delay := time.Second
	for ctx.Err() == nil {
		began := time.Now()
		err := n.connect(ctx)
		if ctx.Err() != nil {
			break
		}
		slog.Warn("hub connection lost", "error", err, "retry", delay)
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
		case <-timer.C:
		}
		if time.Since(began) > 30*time.Second {
			delay = time.Second
		} else {
			delay = min(delay*2, 30*time.Second)
		}
	}
	return ctx.Err()
}
func (n *Node) connect(ctx context.Context) error {
	c, _, err := websocket.Dial(
		ctx,
		n.Config.HubURL,
		&websocket.DialOptions{
			CompressionMode:      websocket.CompressionNoContextTakeover,
			CompressionThreshold: 4096,
			HTTPHeader: http.Header{
				"Authorization": []string{"Bearer " + n.Config.Token},
			},
		},
	)
	if err != nil {
		return err
	}
	defer c.CloseNow()
	c.SetReadLimit(proto.MaxFrameSize)
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	hostname, _ := os.Hostname()
	if n.selfSHA == "" {
		n.selfSHA = runningSHA256()
	}
	hello := proto.Message{
		Type:     "hello",
		NodeID:   n.Config.NodeID,
		Hostname: hostname,
		OS:       runtime.GOOS,
		Arch:     runtime.GOARCH,
		Version:  n.Version,
		SHA256:   n.selfSHA,
		Agents:   []proto.Agent{},
	}
	hello.Skills = scanSkills(n.Config.Agents)
	n.mu.Lock()
	if n.Config.Jira != nil {
		hello.Features = append(hello.Features, "jira")
	}
	if n.Config.Slack != nil {
		hello.Features = append(hello.Features, "slack")
	}
	if n.Config.VPN.usable() {
		hello.Features = append(hello.Features, "vpn")
	}
	if ghPath() != "" {
		hello.Features = append(hello.Features, "github")
	}
	if prBoardInstalled() {
		hello.Features = append(hello.Features, "prboard")
	}
	if n.Config.PowerOffFile != "" {
		hello.Features = append(hello.Features, "poweroff")
	}
	hello.Agents = n.versions
	for id, status := range n.statuses {
		hello.Sessions = append(
			hello.Sessions,
			proto.LiveSession{SessionID: id, Status: status, Seq: n.seq["session:"+id]},
		)
	}
	for id := range n.terms {
		hello.Terminals = append(
			hello.Terminals,
			proto.LiveTerminal{TermID: id, Seq: n.seq["term:"+id]},
		)
	}
	n.mu.Unlock()
	write := func(m proto.Message) error {
		wctx, stop := context.WithTimeout(ctx, 15*time.Second)
		defer stop()
		n.mu.Lock()
		n.writing = true
		n.mu.Unlock()
		defer func() { n.mu.Lock(); n.writing = false; n.mu.Unlock() }()
		return c.Write(wctx, websocket.MessageText, proto.Raw(m))
	}
	if err = write(hello); err != nil {
		return err
	}
	barriers := make(chan chan struct{})
	n.mu.Lock()
	n.flushHub = func(ctx context.Context) error {
		done := make(chan struct{})
		select {
		case barriers <- done:
		case <-ctx.Done():
			return ctx.Err()
		}
		select {
		case <-done:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	n.connected = true
	n.closeHub = func(reason string) error { return c.Close(websocket.StatusGoingAway, reason) }
	n.mu.Unlock()
	defer func() { n.mu.Lock(); n.connected = false; n.closeHub = nil; n.mu.Unlock() }()
	done := make(chan error, 1)
	go func() {
		sent := map[string]int64{}
		for {
			n.mu.Lock()
			var pending []proto.Message
			for s, frames := range n.streams {
				for _, m := range frames {
					if m.Seq > sent[s] {
						pending = append(pending, m)
					}
				}
			}
			n.mu.Unlock()
			for _, m := range pending {
				if e := write(m); e != nil {
					done <- e
					cancel()
					return
				}
				sent[m.StreamName()] = m.Seq
			}
			select {
			case <-ctx.Done():
				done <- ctx.Err()
				return
			case <-n.notify:
			case barrier := <-barriers:
				close(barrier)
			case m := <-n.replies:
				if e := write(m); e != nil {
					done <- e
					cancel()
					return
				}
			}
		}
	}()
	defer func() { cancel(); c.CloseNow(); <-done }()
	commands := make(chan proto.Message, 128)
	workerDone := make(chan struct{})
	go func() {
		defer close(workerDone)
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := n.tryUpdate(ctx); err != nil {
					slog.Warn("node update", "error", err)
					ticker.Reset(30 * time.Second)
				}
			case m := <-commands:
				result, e := n.handle(ctx, m)
				if m.ID != "" {
					reply := proto.Message{
						Type:   "reply",
						ID:     m.ID,
						OK:     e == nil,
						Result: proto.Raw(result),
					}
					if e != nil {
						reply.Error = e.Error()
					}
					select {
					case n.replies <- reply:
					case <-ctx.Done():
						if m.Type != "node_update" {
							n.endWork(false)
						}
						return
					}
				}
				if m.Type != "node_update" {
					n.endWork(false)
				}
			}
		}
	}()
	defer func() {
		cancel()
		<-workerDone
		for {
			select {
			case m := <-commands:
				if m.Type != "node_update" {
					n.endWork(false)
				}
			default:
				return
			}
		}
	}()

	for {
		_, b, e := c.Read(ctx)
		if e != nil {
			return e
		}
		var m proto.Message
		if e = json.Unmarshal(b, &m); e != nil {
			continue
		}
		if m.Type == "reply" {
			n.mu.Lock()
			ch := n.hubPending[m.ID]
			n.mu.Unlock()
			if ch != nil {
				select {
				case ch <- m:
				default:
				}
			}
			continue
		}
		if m.Type != "ack" && m.Type != "node_update" {
			passive := m.Type == "rpc" && (m.Method == "system.stats" || m.Method == "system.disk")
			if !n.beginWork(passive) {
				select {
				case n.replies <- proto.Message{Type: "reply", ID: m.ID, Error: "node is shutting down; retry after wake"}:
				case <-ctx.Done():
					return ctx.Err()
				}
				continue
			}
		}
		if m.Type == "files.save" {
			// Downloading up to 1 GB must not hold up the other commands.
			go func(m proto.Message) {
				defer n.endWork(false)
				result, e := n.saveFiles(ctx, m)
				reply := proto.Message{
					Type:   "reply",
					ID:     m.ID,
					OK:     e == nil,
					Result: proto.Raw(result),
				}
				if e != nil {
					reply.Error = e.Error()
				}
				select {
				case n.replies <- reply:
				case <-ctx.Done():
				}
			}(m)
			continue
		}
		if m.Type == "rpc" {
			passive := m.Method == "system.stats" || m.Method == "system.disk"
			lane := n.lane(m.Method)
			select {
			case lane.queued <- struct{}{}:
			default:
				select {
				case n.replies <- proto.Message{
					Type:  "reply",
					ID:    m.ID,
					Error: "RPC capacity reached; retry shortly",
				}:
				case <-ctx.Done():
					n.endWork(passive)
					return ctx.Err()
				}
				n.endWork(passive)
				continue
			}
			go func(m proto.Message) {
				defer n.endWork(passive)
				defer func() { <-lane.queued }()
				select {
				case lane.run <- struct{}{}:
				case <-ctx.Done():
					return
				}
				defer func() { <-lane.run }()
				rpcCtx, stop := context.WithTimeout(ctx, lane.timeout)
				defer stop()
				result, e := n.rpc(rpcCtx, m.Method, m.Params)
				reply := proto.Message{
					Type:   "reply",
					ID:     m.ID,
					OK:     e == nil,
					Result: proto.Raw(result),
				}
				if e != nil {
					reply.Error = e.Error()
				}
				select {
				case n.replies <- reply:
				case <-ctx.Done():
				}
			}(m)
			continue
		}
		if m.Type == "ack" {
			n.mu.Lock()
			frames := n.streams[m.Stream]
			i := 0
			for i < len(frames) && frames[i].Seq <= m.Seq {
				i++
			}
			if i == len(frames) {
				delete(n.streams, m.Stream)
			} else {
				clear(frames[:i]) // let acknowledged events be collected
				n.streams[m.Stream] = frames[i:]
			}
			n.mu.Unlock()
			continue
		}
		select {
		case commands <- m:
		case <-ctx.Done():
			if m.Type != "node_update" {
				n.endWork(false)
			}
			return ctx.Err()
		}
	}
}
func (n *Node) profile(name string) (Profile, error) {
	for _, p := range n.Config.Agents {
		if p.Name == name {
			return p, nil
		}
	}
	return Profile{}, fmt.Errorf("unknown agent %q", name)
}
func (n *Node) handle(ctx context.Context, m proto.Message) (any, error) {
	if n.updateInstalled &&
		(m.Type == "session.start" || m.Type == "session.input" || m.Type == "term.open") {
		return nil, fmt.Errorf("node is restarting for an update; retry shortly")
	}
	switch m.Type {
	case "node_update":
		return nil, n.acceptUpdate(m)
	case "session.start":
		p, err := n.profile(m.Agent)
		if err != nil {
			return nil, err
		}
		cwd, err := Resolve(m.Cwd, n.Config.AllowedRoots, false)
		if err != nil {
			return nil, err
		}
		info, err := os.Stat(cwd)
		if err != nil {
			return nil, err
		}
		if !info.IsDir() {
			return nil, fmt.Errorf("cwd is not a directory")
		}
		m.Cwd = cwd
		p = n.withPowers(ctx, p, m)
		n.mu.Lock()
		_, exists := n.runners[m.SessionID]
		n.seq[m.StreamName()] = max(n.seq[m.StreamName()], m.Seq)
		n.mu.Unlock()
		if exists {
			return nil, fmt.Errorf("session already running")
		}
		m.AttachDir = n.attachmentsDir(m.SessionID)
		if err := os.MkdirAll(m.AttachDir, 0700); err != nil {
			return nil, err
		}
		runCtx := context.WithoutCancel(ctx)
		var bridge *permissionBridge
		if p.Kind == "claude" || p.Kind == "copilot" || p.Kind == "codex" {
			bridge, err = newPermissionBridge(func(event json.RawMessage) {
				n.emit(proto.Message{Type: "session.event", SessionID: m.SessionID, Event: event})
			})
			if err != nil {
				return nil, err
			}
			bridge.hub = n.sessionTools(m.SessionID, p)
			m.PermissionSocket = bridge.path
		}
		timeout, err := n.Config.idleTimeout()
		if err != nil {
			if bridge != nil {
				bridge.Close()
			}
			return nil, err
		}
		m.IdleTimeout = timeout
		bgCap, err := n.Config.backgroundCap()
		if err != nil {
			if bridge != nil {
				bridge.Close()
			}
			return nil, err
		}
		m.BackgroundCap = bgCap
		if graphifyBin() != "" {
			m.SystemAppend += graphifyPrompt()
		}
		finished := make(chan struct{})
		n.mu.Lock()
		n.statuses[m.SessionID] = "running"
		n.activityLocked()
		n.mu.Unlock()
		r, err := startRunner(runCtx, p, m, func(e json.RawMessage) {
			var event struct {
				Type string `json:"type"`
			}
			json.Unmarshal(e, &event)
			n.mu.Lock()
			if event.Type == "result" {
				n.statuses[m.SessionID] = "idle"
			}
			if event.Type == "user" {
				n.statuses[m.SessionID] = "running"
			}
			n.emitLocked(proto.Message{Type: "session.event", SessionID: m.SessionID, Event: e})
			n.mu.Unlock()
		}, func(code int, e string) {
			<-finished
			if bridge != nil {
				bridge.Close()
			}
			n.mu.Lock()
			reason := ""
			if e == "tui" {
				reason, e, code = "tui", "", 0
			}
			if e == "idle" || (n.updateInstalled && n.statuses[m.SessionID] == "idle") {
				reason, e, code = "idle", "", 0
			}
			if e == "signin" {
				reason, e, code = "signin", "", 0
			}
			delete(n.statuses, m.SessionID)
			delete(n.permissions, m.SessionID)
			delete(n.runners, m.SessionID)
			n.emitLocked(
				proto.Message{
					Type:      "session.exit",
					SessionID: m.SessionID,
					Code:      code,
					Error:     e,
					Reason:    reason,
				},
			)
			n.mu.Unlock()
		})
		if err != nil {
			if bridge != nil {
				bridge.Close()
			}
			n.mu.Lock()
			delete(n.statuses, m.SessionID)
			n.mu.Unlock()
			close(finished)
			return nil, err
		}
		n.mu.Lock()
		n.permissions[m.SessionID] = bridge
		n.runners[m.SessionID] = r
		n.activityLocked()
		n.mu.Unlock()
		close(finished)
		return nil, nil
	case "files.save":
		return n.saveFiles(ctx, m)
	case "session.permission":
		n.mu.Lock()
		bridge := n.permissions[m.SessionID]
		n.mu.Unlock()
		if bridge == nil {
			return nil, fmt.Errorf("no permission handler for session")
		}
		return nil, bridge.Answer(m)
	case "session.input", "session.interrupt", "session.stop":
		n.mu.Lock()
		r := n.runners[m.SessionID]
		n.mu.Unlock()
		if r == nil {
			if m.Type == "session.stop" && m.Reason == "tui" {
				n.mu.Lock()
				seq := n.seq["session:"+m.SessionID]
				n.mu.Unlock()
				return map[string]int64{"seq": seq}, nil
			}
			return nil, fmt.Errorf("process has exited")
		}
		switch m.Type {
		case "session.input":
			if process, ok := r.(*processRunner); ok {
				return nil, process.inputContext(m.Text, m.ContextNotes, m.Images...)
			}
			return nil, r.Input(m.Text, m.Images...)
		case "session.interrupt":
			return nil, r.Interrupt()
		default:
			if p, ok := r.(*processRunner); ok && m.Reason == "tui" {
				p.mu.Lock()
				p.reason = "tui"
				p.mu.Unlock()
			}
			err := r.Stop()
			if p, ok := r.(*processRunner); ok && err == nil {
				<-p.done
			}
			if err == nil && m.Reason == "tui" {
				n.mu.Lock()
				seq := n.seq["session:"+m.SessionID]
				n.mu.Unlock()
				return map[string]int64{"seq": seq}, nil
			}
			return nil, err
		}
	case "term.open":
		return nil, n.openTerm(m)
	case "term.input", "term.resize", "term.close":
		n.mu.Lock()
		t := n.terms[m.TermID]
		n.mu.Unlock()
		if t == nil {
			return nil, fmt.Errorf("unknown terminal")
		}
		switch m.Type {
		case "term.input":
			b, err := base64.StdEncoding.DecodeString(m.DataB64)
			if err != nil {
				return nil, err
			}
			_, err = t.file.Write(b)
			return nil, err
		case "term.resize":
			return nil, pty.Setsize(t.file, &pty.Winsize{Cols: m.Cols, Rows: m.Rows})
		default:
			return nil, syscall.Kill(-t.cmd.Process.Pid, syscall.SIGKILL)
		}
	case "rpc":
		return n.rpc(ctx, m.Method, m.Params)
	default:
		return nil, fmt.Errorf("unknown command %q", m.Type)
	}
}
func (n *Node) openTerm(m proto.Message) error {
	cwd, err := Resolve(m.Cwd, n.Config.AllowedRoots, false)
	if err != nil {
		return err
	}
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/sh"
	}
	args := []string{"-l"}
	env := os.Environ()
	var profile Profile
	if m.Agent != "" {
		profile, err = n.profile(m.Agent)
		if err != nil {
			return err
		}
		env = profile.environ()
	}
	if len(m.Cmd) > 0 {
		allowed := false
		for _, p := range n.Config.Agents {
			if p.Bin == m.Cmd[0] && (m.Agent == "" || p.Name == m.Agent) {
				allowed = true
				env = p.environ()
				break
			}
		}
		if !allowed {
			return fmt.Errorf("terminal command must use a configured agent binary")
		}
		shell, args = Expand(m.Cmd[0]), m.Cmd[1:]
	}
	cmd := exec.Command(shell, args...)
	cmd.Dir = cwd
	cmd.Env = termEnv(env)
	if m.Cols == 0 {
		m.Cols = 80
	}
	if m.Rows == 0 {
		m.Rows = 24
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.terms[m.TermID] != nil {
		return fmt.Errorf("terminal already open")
	}
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: m.Cols, Rows: m.Rows})
	if err != nil {
		return err
	}
	n.terms[m.TermID] = &terminal{f, cmd}
	n.activityLocked()
	go func() {
		chunks := make(chan []byte, 32)
		go func() {
			defer close(chunks)
			buf := make([]byte, 32768)
			for {
				size, e := f.Read(buf)
				if size > 0 {
					chunks <- append([]byte(nil), buf[:size]...)
				}
				if e != nil {
					return
				}
			}
		}()
		// Output is batched for up to 10ms after its first byte; an idle terminal costs nothing.
		var batch []byte
		var due <-chan time.Time
		flush := func() {
			if len(batch) > 0 {
				n.emit(
					proto.Message{
						Type:    "term.output",
						TermID:  m.TermID,
						DataB64: base64.StdEncoding.EncodeToString(batch),
					},
				)
				batch = nil
			}
			due = nil
		}
		for chunks != nil {
			select {
			case b, ok := <-chunks:
				if !ok {
					chunks = nil
				} else {
					if len(batch) == 0 {
						due = time.After(10 * time.Millisecond)
					}
					batch = append(batch, b...)
					if len(batch) >= 65536 {
						flush()
					}
				}
			case <-due:
				flush()
			}
		}
		flush()
		err := cmd.Wait()
		f.Close()
		code := 0
		if err != nil {
			code = cmd.ProcessState.ExitCode()
		}
		n.mu.Lock()
		delete(n.terms, m.TermID)
		n.emitLocked(proto.Message{Type: "term.exit", TermID: m.TermID, Code: code})
		n.mu.Unlock()
	}()
	return nil
}

// rpcLane is a queue hub calls wait in: up to cap(run) at once, cap(queued) in all, the rest
// refused.
type rpcLane struct {
	run, queued chan struct{}
	timeout     time.Duration
}

func newLane(run, queued int, timeout time.Duration) rpcLane {
	return rpcLane{make(chan struct{}, run), make(chan struct{}, queued), timeout}
}

// lane picks a call's queue: long jobs never hold up the UI, and Slack, the most time-sensitive,
// never waits behind Jira or GitHub (after a reconnect every view asks at once).
func (n *Node) lane(method string) *rpcLane {
	switch {
	case heavyMethod(method):
		return &n.heavyLane
	case strings.HasPrefix(method, "slack."):
		return &n.slackLane
	case strings.HasPrefix(method, "prboard."):
		return &n.boardLane
	}
	return &n.uiLane
}

func heavyMethod(method string) bool {
	return method == "analyze" || method == "memory.list" ||
		strings.HasPrefix(method, "history.") ||
		method == "git.worktree_cleanup"
}
func (n *Node) rpc(ctx context.Context, method string, raw json.RawMessage) (any, error) {
	if len(raw) > proto.MaxFrameSize {
		return nil, fmt.Errorf("RPC input too large")
	}
	if method == "memory.list" {
		return n.memoryList(ctx, raw)
	}
	if method == "analyze" || strings.HasPrefix(method, "history.") {
		return n.knowledgeRPC(ctx, method, raw)
	}
	if strings.HasPrefix(method, "jira.") {
		return n.jiraRPC(ctx, method, raw)
	}
	if strings.HasPrefix(method, "slack.") {
		return n.slackRPC(ctx, method, raw)
	}
	if method == "paste.image" {
		return pasteImage(raw)
	}
	if method == "copilot.quota" {
		return fetchCopilotQuota(ctx)
	}
	if strings.HasPrefix(method, "github.") {
		return n.githubRPC(ctx, method, raw)
	}
	if strings.HasPrefix(method, "prboard.") {
		return prBoardRPC(ctx, method)
	}
	if strings.HasPrefix(method, "vpn.") {
		return n.vpnRPC(method)
	}
	if method == "node.poweroff" {
		return n.powerOff()
	}
	if method == "system.disk" {
		return n.diskStatus(), nil
	}
	if method == "system.stats" {
		return n.systemStats(), nil
	}
	if method == "git.worktree_cleanup" {
		return n.worktreeCleanup(ctx, raw)
	}
	var p struct {
		Agent   string `json:"agent"`
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, err
		}
	}
	if method == "agents.list" {
		return n.agentVersions(ctx), nil
	}
	if method == "agents.memory_roots" {
		roots := []map[string]string{}
		for _, a := range n.Config.Agents {
			roots = append(roots, map[string]string{"agent": a.Name, "config_dir": a.configDir()})
		}
		return roots, nil
	}
	profile := Profile{}
	if p.Agent != "" {
		var err error
		profile, err = n.profile(p.Agent)
		if err != nil {
			return nil, err
		}
	}
	if method == "mcp.list" {
		if profile.Kind == "copilot" {
			return copilotMCPList(profile)
		}
		if profile.Name == "" {
			for _, a := range n.Config.Agents {
				if a.Kind == "claude" {
					profile = a
					break
				}
			}
			if profile.Name == "" {
				return nil, errors.New("no Claude profile configured")
			}
		}
		ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, profile.Bin, "mcp", "list")
		cmd.Env = profile.environ()
		out, err := boundedCombinedOutput(cmd)
		if err != nil {
			return nil, fmt.Errorf("mcp list: %w: %s", err, out)
		}
		return map[string]any{"output": string(out), "servers": parseMCPList(string(out))}, nil
	}
	roots := append([]string(nil), n.Config.AllowedRoots...)
	for _, agent := range n.Config.Agents {
		roots = append(roots, agent.configDir())
	}
	if err := n.checkSecretPath(p.Path); err != nil {
		return nil, err
	}
	path, err := Resolve(p.Path, roots, method == "fs.write")
	if err != nil {
		return nil, err
	}
	if err := n.checkSecretPath(path); err != nil {
		return nil, err
	}
	switch method {
	case "fs.list":
		entries, err := os.ReadDir(path)
		if err != nil {
			return nil, err
		}
		items := []map[string]any{}
		for _, e := range entries {
			child := filepath.Join(path, e.Name())
			if n.checkSecretPath(child) != nil {
				continue
			}
			resolved, err := Resolve(child, roots, false)
			if err != nil || n.checkSecretPath(resolved) != nil {
				continue
			}
			items = append(items, map[string]any{"name": e.Name(), "is_dir": e.IsDir()})
		}
		return items, nil
	case "fs.read":
		f, err := os.Open(path)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil {
			return nil, err
		}
		if !st.Mode().IsRegular() {
			return nil, fmt.Errorf("not a regular file")
		}
		b, err := io.ReadAll(io.LimitReader(f, (8<<20)+1))
		if len(b) > 8<<20 {
			return nil, fmt.Errorf("file exceeds 8 MiB")
		}
		return map[string]string{"content": string(b)}, err
	case "fs.write":
		if len(p.Content) > 8<<20 {
			return nil, fmt.Errorf("file exceeds 8 MiB")
		}
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			return nil, err
		}
		return nil, os.WriteFile(path, []byte(p.Content), 0600)
	default:
		return nil, fmt.Errorf("unknown RPC method %q", method)
	}
}

func (n *Node) agentVersions(ctx context.Context) []proto.Agent {
	agents := []proto.Agent{}
	for _, a := range n.Config.Agents {
		version := "unknown"
		probeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		cmd := exec.CommandContext(probeCtx, Expand(a.Bin), "--version")
		cmd.Env = a.environ()
		cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
		cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
		cmd.Stdin = nil
		cmd.WaitDelay = time.Second
		if out, err := boundedOutput(cmd); err == nil && strings.TrimSpace(string(out)) != "" {
			version = strings.TrimSpace(string(out))
		}
		cancel()
		agents = append(
			agents,
			proto.Agent{Bin: a.Bin, Name: a.Name, Kind: a.Kind, Version: version},
		)
	}
	return agents
}

func termEnv(env []string) []string {
	has := map[string]bool{}
	for _, e := range env {
		if k, v, ok := strings.Cut(e, "="); ok && v != "" {
			has[k] = true
		}
	}
	out := []string{}
	for _, e := range env {
		if k, _, _ := strings.Cut(e, "="); k != "TERM" && k != "COLORTERM" {
			out = append(out, e)
		}
	}
	out = append(out, "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Mordecai")
	if !has["LANG"] && !has["LC_ALL"] && !has["LC_CTYPE"] {
		out = append(out, "LANG=en_US.UTF-8")
	}
	return out
}

func (n *Node) powerOff() (any, error) {
	if n.Config.PowerOffFile == "" {
		return nil, fmt.Errorf("this node cannot be turned off remotely")
	}
	n.mu.Lock()
	runners := make([]Runner, 0, len(n.runners))
	for _, r := range n.runners {
		runners = append(runners, r)
	}
	n.mu.Unlock()
	for _, r := range runners {
		if r.Stop() == nil {
			if p, ok := r.(*processRunner); ok {
				<-p.done
			}
		}
	}
	stamp := []byte(time.Now().UTC().Format(time.RFC3339) + "\n")
	if err := os.WriteFile(Expand(n.Config.PowerOffFile), stamp, 0o644); err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}
