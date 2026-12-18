package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestSlackListCardsCarryTheirRow(t *testing.T) {
	recordCalls := 0
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		switch r.URL.Path {
		case "/conversations.history":
			card := func(rec string) string {
				return fmt.Sprintf(
					`{"title":"[{\"type\":\"rich_text\",\"elements\":[{\"type\":\"rich_text_section\",`+
						`\"elements\":[{\"type\":\"text\",\"text\":\"PROJ-%s\"}]}]}]","author_name":"PR List",`+
						`"from_url":"https://grid.enterprise.slack.com/lists/TFT/FLIST1?record_id=%s"}`,
					rec,
					rec,
				)
			}
			fmt.Fprintf(
				w,
				`{"ok":true,"messages":[{"ts":"2.0","bot_id":"B1","username":"PR Added Bot V2",`+
					`"text":"PR","attachments":[%s]},{"ts":"1.0","bot_id":"B1","text":"PR",`+
					`"attachments":[%s]}]}`,
				card("Rec1"),
				card("Rec2"),
			)
		case "/files.info":
			fmt.Fprint(
				w,
				`{"ok":true,"file":{"title":"PR List","list_metadata":{"schema":[{"key":"name",`+
					`"name":"Name","type":"text"},{"key":"C1","name":"Dev Status","type":"select",`+
					`"options":{"choices":[{"value":"Opt1","label":"Ready for Reviews","color":"green"}]}},`+
					`{"key":"C3","name":"Github PR URL","type":"link"},{"key":"C4","name":"Author",`+
					`"type":"user"},{"key":"C5","name":"Start Date","type":"date"}]}}}`,
			)
		case "/lists.records.list":
			recordCalls++
			fmt.Fprint(
				w,
				`{"ok":true,"records":[{"id":"Rec1","fields":[{"key":"name","text":"PROJ-Rec1"},`+
					`{"key":"C1","select":["Opt1"]},{"key":"C3",`+
					`"link":[{"originalUrl":"https://github.com/x/pull/1"}]},{"key":"C4","user":["U1"]},`+
					`{"key":"C5","date":["2026-10-29"]}]},{"id":"Rec2","fields":[{"key":"name",`+
					`"text":"PROJ-Rec2"}]}]}`,
			)
		case "/users.info":
			fmt.Fprint(w, `{"ok":true,"user":{"id":"U1","name":"gg","real_name":"Alex Morgan"}}`)
		}
	})
	slackLists.Lock()
	delete(slackLists.byID, "FLIST1")
	slackLists.Unlock()
	v, err := n.slackRPC(context.Background(), "slack.history", json.RawMessage(`{"channel":"C1"}`))
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(v)
	out := string(b)
	for _, want := range []string{
		`"list":"PR List"`,
		`"Dev Status":[{"color":"green","label":"Ready for Reviews"}]`,
		`"Github PR URL":{"label":"","url":"https://github.com/x/pull/1"}`,
		`"Author":[{"id":"U1","image_48":"","real_name":"Alex Morgan"}]`,
		`"Start Date":"2026-10-29"`,
		`"Name":"PROJ-Rec2"`,
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("missing %s in %s", want, out)
		}
	}
	if recordCalls != 1 {
		t.Fatalf("list fetched %d times for two cards, want once", recordCalls)
	}
}
