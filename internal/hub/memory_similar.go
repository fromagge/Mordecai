package hub

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"sync"
)

// Near-duplicate and conflict detection for project memories. Pure token math, no LLM.

var memoryStopwords = func() map[string]bool {
	m := map[string]bool{}
	for _, w := range strings.Fields(`the and for are but not you all any can had her was one our out has
		have this that with from they will would there their what about which when your into than then them
		these some been were use used using
		los las una uno unos unas del por con para que como pero sus este esta esto ese esa eso son fue
		ser han hay muy más mas sin sobre entre cuando también`) {
		m[w] = true
	}
	return m
}()

func memoryTokens(title, body string) map[string]bool {
	out := map[string]bool{}
	for _, w := range youWords(title + " " + body) {
		if len([]rune(w)) >= 3 && !memoryStopwords[w] {
			out[w] = true
		}
	}
	return out
}

var negationWords = map[string]bool{
	"never": true, "dont": true, "not": true, "avoid": true, "stop": true, "nunca": true, "no": true,
}

// negates reports whether the text contains a negation (never, don't, do not, not, no longer,
// avoid, stop, nunca, no).
func negates(text string) bool {
	text = strings.ReplaceAll(strings.ToLower(text), "’", "'")
	text = strings.ReplaceAll(text, "don't", "dont")
	for _, w := range youWords(text) {
		if negationWords[w] {
			return true
		}
	}
	return false
}

type memoryFlag struct {
	Similar, Conflicts []string
}

// memoryFlags pairs up enabled memories of a project. A pair is similar (>= 0.6) or, when
// exactly one side negates and similarity is >= 0.3, a conflict. Conflict wins.
func (h *Hub) memoryFlags(project string) map[string]memoryFlag {
	list, err := h.memories(project, "", "", "", "")
	if err != nil {
		return nil
	}
	return h.memoryFlagCache.flags(project, list)
}

// memoryFlagCache keeps each project's last flagMemories result. The pairwise pass is
// quadratic in the project's memories and every memory list request needs it, so it runs
// again only when the enabled memories change. Concurrent callers for one project share a
// single computation. The returned maps are shared: callers must not modify them.
type memoryFlagCache struct {
	mu       sync.Mutex
	projects map[string]*memoryFlagEntry
}

type memoryFlagEntry struct {
	mu    sync.Mutex
	key   string
	flags map[string]memoryFlag
}

func (c *memoryFlagCache) flags(project string, list []Memory) map[string]memoryFlag {
	c.mu.Lock()
	if c.projects == nil {
		c.projects = map[string]*memoryFlagEntry{}
	}
	e := c.projects[project]
	if e == nil {
		e = &memoryFlagEntry{}
		c.projects[project] = e
	}
	c.mu.Unlock()
	key := memoryFlagKey(list)
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.flags == nil || e.key != key {
		e.flags, e.key = flagMemories(list), key
	}
	return e.flags
}

// memoryFlagKey fingerprints what flagMemories reads: the id and text of enabled memories.
func memoryFlagKey(list []Memory) string {
	sum := sha256.New()
	for _, m := range list {
		if m.Enabled {
			for _, part := range []string{m.ID, m.Title, m.BodyMD} {
				sum.Write([]byte(part))
				sum.Write([]byte{0})
			}
		}
	}
	return hex.EncodeToString(sum.Sum(nil))
}

func flagMemories(list []Memory) map[string]memoryFlag {
	type entry struct {
		id     string
		tokens map[string]bool
		neg    bool
	}
	var items []entry
	for _, m := range list {
		if m.Enabled {
			items = append(items, entry{m.ID, memoryTokens(m.Title, m.BodyMD), negates(m.Title + " " + m.BodyMD)})
		}
	}
	out := map[string]memoryFlag{}
	for i, a := range items {
		for _, b := range items[i+1:] {
			sim := jaccard(a.tokens, b.tokens)
			fa, fb := out[a.id], out[b.id]
			switch {
			case sim >= 0.3 && a.neg != b.neg:
				fa.Conflicts, fb.Conflicts = append(fa.Conflicts, b.id), append(fb.Conflicts, a.id)
			case sim >= 0.6:
				fa.Similar, fb.Similar = append(fa.Similar, b.id), append(fb.Similar, a.id)
			default:
				continue
			}
			out[a.id], out[b.id] = fa, fb
		}
	}
	return out
}

// memoryFreshness is the later of last use and last edit.
func memoryFreshness(m Memory) string {
	if m.LastUsedAt > m.UpdatedAt {
		return m.LastUsedAt
	}
	return m.UpdatedAt
}
