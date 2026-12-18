package hub

import (
	"reflect"
	"sync"
	"testing"
)

func TestMemoryFlagCacheRecomputesOnlyWhenTextChanges(t *testing.T) {
	var c memoryFlagCache
	list := []Memory{
		{ID: "a", Enabled: true, Title: "Deploy", BodyMD: "Deploy production with make release script"},
		{ID: "b", Enabled: true, Title: "Deploy", BodyMD: "Deploy production with make release now"},
	}
	first := c.flags("p", list)
	if len(first["a"].Similar) != 1 {
		t.Fatalf("first: %+v", first)
	}
	if again := c.flags("p", list); reflect.ValueOf(again).Pointer() !=
		reflect.ValueOf(first).Pointer() {
		t.Fatal("unchanged memories were flagged again")
	}
	list[1].BodyMD = "Postgres backups run nightly"
	if got := c.flags("p", list); len(got["a"].Similar) != 0 {
		t.Fatalf("stale flags after an edit: %+v", got)
	}
	list[1].BodyMD = "Deploy production with make release now"
	list[1].Enabled = false
	if got := c.flags("p", list); len(got["a"].Similar) != 0 {
		t.Fatalf("stale flags after disabling: %+v", got)
	}
	if got := c.flags("other", list[:1]); len(got) != 0 {
		t.Fatalf("projects share a cache entry: %+v", got)
	}
}

func TestMemoryFlagCacheConcurrent(t *testing.T) {
	var c memoryFlagCache
	list := []Memory{
		{ID: "a", Enabled: true, Title: "Deploy", BodyMD: "Deploy production with make release script"},
		{ID: "b", Enabled: true, Title: "Deploy", BodyMD: "Deploy production with make release now"},
	}
	var wg sync.WaitGroup
	for range 32 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if got := c.flags("p", list); len(got["b"].Similar) != 1 {
				t.Errorf("flags: %+v", got)
			}
		}()
	}
	wg.Wait()
}

func TestReaderPoolIsReadOnlyAndSeesWrites(t *testing.T) {
	h, _, _ := testHub(t)
	if h.rdb == nil {
		t.Fatal("hub has no reader pool")
	}
	if _, err := h.rdb.Exec("CREATE TABLE reader_write_probe(a)"); err == nil {
		t.Fatal("reader pool accepted a write")
	}
	if _, err := h.db.Exec("CREATE TABLE reader_seen_probe(a)"); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := h.reader().QueryRow(
		"SELECT count(*) FROM sqlite_master WHERE name='reader_seen_probe'",
	).Scan(&n); err != nil || n != 1 {
		t.Fatalf("reader does not see a committed write: n=%d err=%v", n, err)
	}
}
