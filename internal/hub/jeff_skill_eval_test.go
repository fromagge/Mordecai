package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

type skillEvalCase struct {
	msg  string
	want []string // acceptable skills; "none" means no hint
}

var skillEvalCases = []skillEvalCase{
	{
		"I want to add a dark mode toggle to the app. How should we approach it?",
		[]string{"brainstorming"},
	},
	{
		"Let's think through what a reminders feature should look like before we build anything",
		[]string{"brainstorming"},
	},
	{
		"The deploy script crashes with exit code 78 after the self update and I don't know why",
		[]string{"systematic-debugging"},
	},
	{
		"Tests pass locally but the websocket drops every 30 seconds in prod, find the root cause",
		[]string{"systematic-debugging"},
	},
	{
		"The settings page looks flat and cluttered, polish the UI so it feels intentional",
		[]string{"impeccable", "frontend-design"},
	},
	{
		"Redesign the landing page with a bolder visual direction and better typography",
		[]string{"frontend-design", "impeccable"},
	},
	{"Make a bar chart of monthly spend by category from this data", []string{"dataviz"}},
	{"Build a dashboard showing request latency over time", []string{"dataviz"}},
	{"Write a formal letter to my landlord asking to fix the heater", []string{"docs"}},
	{"Draft a one page proposal document for the neighborhood garden", []string{"docs"}},
	{"Clean up this csv and add a totals column in a spreadsheet", []string{"xlsx"}},
	{"Open expenses.xlsx and sum each column by month", []string{"xlsx"}},
	{"Extract the tables from this PDF invoice", []string{"pdf"}},
	{"Merge these three pdf files into one", []string{"pdf"}},
	{
		"Which Claude model should I use for a cheap classifier, and how do I enable prompt caching?",
		[]string{"claude-api"},
	},
	{"Write a script using the Anthropic SDK that streams tool calls", []string{"claude-api"}},
	{
		"Turn this screen recording into a promo clip with a phone frame and zoom on the button",
		[]string{"demo-video"},
	},
	{"Make a polished product demo video of the new routing feature", []string{"demo-video"}},
	{
		"Make a spec sheet with an anatomy drawing of this button component with all its dimensions",
		[]string{"dimensional-drawing"},
	},
	{
		"Draw a redline dimensional drawing of the chat input component",
		[]string{"dimensional-drawing"},
	},
	{
		"Write the tests first for the new parser, then implement it",
		[]string{"test-driven-development"},
	},
	{
		"Before you say it's done, prove that the build and tests actually pass",
		[]string{"verification-before-completion"},
	},
	{"Talk like a caveman from now on, very short answers", []string{"caveman"}},
	{"Find me a used standing desk on Marketplace under 300 dollars", []string{"none"}},
	{"Search Facebook Marketplace for a road bike near Chia", []string{"none"}},
	{"Compare prices for noise cancelling headphones and tell me which to buy", []string{"none"}},
	{"What's the difference between a mutex and a semaphore?", []string{"none"}},
	{"What time is it in Tokyo right now?", []string{"none"}},
	{"Rename the variable foo to count in internal/hub/jobs.go", []string{"none"}},
	{"Fix the typo in the README heading", []string{"none"}},
	{"Add a --verbose flag to the CLI that prints the config path", []string{"none"}},
	{"Summarize what happened in the last deploy", []string{"none"}},
}

type evalVariant struct {
	name string
	opts []JeffOption
}

func loadEvalSkills(t *testing.T) []proto.Skill {
	raw, err := os.ReadFile("testdata/personal_node_skills.json")
	if err != nil {
		t.Fatal(err)
	}
	var s []proto.Skill
	if err := json.Unmarshal(raw, &s); err != nil {
		t.Fatal(err)
	}
	return s
}

// TestJeffSkillEval measures Jeff's skill picks against a live llama.cpp server.
// Run: JEFF_EVAL_URL=http://127.0.0.1:18095 go test ./internal/hub -run JeffSkillEval -v
// (JEFF_EVAL_RUNS=n repeats each variant; JEFF_EVAL_ONLY=old/new runs one.)
func TestJeffSkillEval(t *testing.T) {
	url := os.Getenv("JEFF_EVAL_URL")
	if url == "" {
		t.Skip("JEFF_EVAL_URL not set")
	}
	runs := 2
	if n, err := strconv.Atoi(os.Getenv("JEFF_EVAL_RUNS")); err == nil && n > 0 {
		runs = n
	}
	usage := map[string]skillUse{"dimensional-drawing": {Count: 1}, "frontend-design": {Count: 1}}
	var old, fresh []JeffOption
	for _, c := range buildRouteSkills(nil, nil, nil) {
		old = append(old, c.JeffOption)
	}
	for _, c := range buildRouteSkills(loadEvalSkills(t), nil, usage) {
		fresh = append(fresh, c.JeffOption)
	}
	variants := []evalVariant{{"old hard-coded", old}, {"new from node skills", fresh}}
	if v := os.Getenv("JEFF_EVAL_ONLY"); v != "" {
		var keep []evalVariant
		for _, x := range variants {
			if strings.Contains(x.name, v) {
				keep = append(keep, x)
			}
		}
		variants = keep
	}
	jeff := NewJeff(JeffConfig{URL: url, Timeout: "60s"})
	for _, v := range variants {
		names := map[string]bool{}
		for _, o := range v.opts {
			names[o.Name] = true
		}
		opts := append(slices.Clone(v.opts), JeffOption{routeNone, routeNoneSkill})
		for run := 1; run <= runs; run++ {
			right, falseHints, hints, n := 0, 0, 0, 0
			var total time.Duration
			var slow time.Duration
			for _, c := range skillEvalCases {
				want := c.want
				if !slices.ContainsFunc(want, func(w string) bool { return names[w] }) {
					want = []string{"none"} // the variant cannot offer it
				}
				state := []JeffPair{{"project", "Personal"}, {"message", routeMessage(c.msg)}}
				start := time.Now()
				ch, err := jeff.Choose(context.Background(), state, routeSkillAsk, opts)
				d := time.Since(start)
				if err != nil {
					t.Fatal(err)
				}
				total += d
				slow = max(slow, d)
				top := best(ch)
				got := top.Name
				if top.P < routeSkillMin {
					got = routeNone
				}
				n++
				if got != routeNone {
					hints++
				}
				ok := slices.Contains(want, got)
				if ok {
					right++
				} else if got != routeNone {
					falseHints++
				}
				if !ok {
					t.Logf(
						"  [%s #%d] %q -> %s %.2f (want %v)",
						v.name,
						run,
						c.msg,
						top.Name,
						top.P,
						want,
					)
				}
			}
			t.Logf(
				"EVAL %-22s run %d: %d options, accuracy %d/%d, false hints %d, hints %d, avg %dms, max %dms",
				v.name,
				run,
				len(v.opts),
				right,
				n,
				falseHints,
				hints,
				total.Milliseconds()/int64(n),
				slow.Milliseconds(),
			)
		}
	}
	fmt.Println()
}
