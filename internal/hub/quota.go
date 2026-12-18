package hub

import (
	"fmt"
	"sync"
	"syscall"
	"time"
)

// Limits on what an agent (i.e. a node) can make the hub store, so a runaway
// or compromised machine cannot fill the hub's disk for everyone.
const (
	maxProjectMemories  = 5000
	maxProjectOpenTodos = 2000
	maxProjectNotes     = 20000
	maxProjectRoutines  = 200
	minFreeDisk         = 1 << 30   // below this, the hub stops taking new files and tool writes
	rpcCacheBytes       = 256 << 20 // total size of cached node replies
	rpcCacheItem        = 8 << 20   // larger replies are passed through, not cached
)

var projectCounts = map[string]struct {
	query string
	max   int
	what  string
}{
	"remember": {
		"SELECT COUNT(*) FROM memories WHERE project_id=?",
		maxProjectMemories,
		"memories",
	},
	"add_todo": {
		"SELECT COUNT(*) FROM todos WHERE project_id=? AND status='open'",
		maxProjectOpenTodos,
		"open todos",
	},
	"share_note": {
		"SELECT COUNT(*) FROM board_notes WHERE project_id=?",
		maxProjectNotes,
		"notes",
	},
	"save_tool": {
		"SELECT COUNT(*) FROM tools WHERE project_id=?",
		maxProjectTool,
		"tools",
	},
	"research_add": {
		"SELECT COUNT(*) FROM research_investigations WHERE project_id=?",
		maxProjectResearch,
		"research investigations",
	},
	"recipe_add": {
		"SELECT COUNT(*) FROM recipes WHERE project_id=?",
		maxProjectRecipes,
		"recipes",
	},
	"add_routine": {
		"SELECT COUNT(*) FROM routines WHERE project_id=?",
		maxProjectRoutines,
		"routines",
	},
}

// toolQuota refuses an agent's write when its project is full or the disk is low.
func (h *Hub) toolQuota(method, project string) error {
	c, ok := projectCounts[method]
	if !ok && method != "routine_learn" {
		return nil
	}
	if h.lowDisk() {
		return fmt.Errorf("the hub is low on disk space; not saving this right now")
	}
	if !ok {
		return nil
	}
	var n int
	if err := h.db.QueryRow(c.query, project).Scan(&n); err != nil {
		return err
	}
	if n >= c.max {
		return fmt.Errorf("this project already has %d %s; clean some up first", n, c.what)
	}
	return nil
}

var disk struct {
	sync.Mutex
	checked time.Time
	low     bool
}

// lowDisk reports whether the data directory has less than minFreeDisk free (checked at most every
// 10s).
func (h *Hub) lowDisk() bool {
	disk.Lock()
	defer disk.Unlock()
	if time.Since(disk.checked) < 10*time.Second || h.Config.DataDir == "" {
		return disk.low
	}
	disk.checked = time.Now()
	var st syscall.Statfs_t
	if syscall.Statfs(h.Config.DataDir, &st) == nil {
		disk.low = st.Bavail*uint64(st.Bsize) < minFreeDisk
	}
	return disk.low
}
