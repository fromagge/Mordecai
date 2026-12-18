package hub

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func BenchmarkStaticAsset(b *testing.B) {
	h := &Hub{
		assets: fstest.MapFS{
			"assets/app-12345678.js": &fstest.MapFile{
				Data: []byte(strings.Repeat("const value = 'switchboard';\n", 12000)),
			},
		},
	}
	r := httptest.NewRequest("GET", "/assets/app-12345678.js", nil)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		h.spa(httptest.NewRecorder(), r)
	}
}

func BenchmarkBusyReplay(b *testing.B) {
	db, err := openDB(b.TempDir())
	if err != nil {
		b.Fatal(err)
	}
	defer db.Close()
	_, err = db.Exec(
		`INSERT INTO projects(id,name,node_id) VALUES('p','project','n');
		INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','p','n','claude','/tmp','busy','idle')`,
	)
	if err != nil {
		b.Fatal(err)
	}
	for i := 1; i <= 500; i++ {
		_, err = db.Exec(
			"INSERT INTO session_events(session_id,seq,json) VALUES('s',?,?)",
			i,
			fmt.Sprintf(
				`{"type":"assistant","message":{"content":[{"type":"text","text":"message %d"}]}}`,
				i,
			),
		)
		if err != nil {
			b.Fatal(err)
		}
	}
	h := &Hub{db: db, Config: Config{HistoryLimit: 500}}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, _, err := h.recentHistory("s", 0); err != nil {
			b.Fatal(err)
		}
	}
}
