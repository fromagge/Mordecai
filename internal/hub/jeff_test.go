package hub

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestJeffString(t *testing.T) {
	var b strings.Builder
	jeffString(&b, "a\"b\\c\n\t\x01 é <&>")
	want := `"a\"b\\c\n\t\u0001 é <&>"`
	if b.String() != want {
		t.Fatalf("got %s want %s", b.String(), want)
	}
	if got := jeffDict(nil); got != "{}" {
		t.Fatalf("empty dict: %s", got)
	}
	got := jeffDict([]JeffPair{{"a", "1"}, {"b", "2"}})
	if got != `{"a": "1", "b": "2"}` {
		t.Fatalf("dict: %s", got)
	}
}

func TestJeffReadoutEmbedded(t *testing.T) {
	ro, err := loadJeffReadout()
	if err != nil {
		t.Fatal(err)
	}
	if ro.rows != 255 || ro.dim != 1024 || len(ro.codes) < 254 || ro.codes[26] != "AA" {
		t.Fatalf("unexpected readout: %d x %d, %d codes", ro.rows, ro.dim, len(ro.codes))
	}
}

func TestJeffUnavailable(t *testing.T) {
	j := NewJeff(JeffConfig{URL: "http://127.0.0.1:1"})
	_, err := j.Decide(
		context.Background(), []JeffPair{{"message", "hi"}}, "", []JeffOption{{"a", "x"}},
	)
	if !errorsIs(err, ErrJeffUnavailable) {
		t.Fatalf("want unavailable, got %v", err)
	}
	if err := j.Health(context.Background()); !errorsIs(err, ErrJeffUnavailable) {
		t.Fatalf("health: %v", err)
	}
}

func errorsIs(err, target error) bool {
	return err != nil && strings.Contains(err.Error(), target.Error())
}

// TestJeffParity replays the 22 benchmark cases (roles and skills) against a live server and
// the Python reference. JEFF_URL is the server, JEFF_REF the reference file written by the
// research scripts (ref_probs.json). Skipped when either is missing.
func TestJeffParity(t *testing.T) {
	url, refPath := os.Getenv("JEFF_URL"), os.Getenv("JEFF_REF")
	if url == "" || refPath == "" {
		t.Skip("set JEFF_URL and JEFF_REF to run against a live Jeff server")
	}
	raw, err := os.ReadFile(refPath)
	if err != nil {
		t.Skip(err)
	}
	var refs []struct {
		Project, Message, Kind, Instructions string
		ProjectName                          string             `json:"project_name"`
		Options                              [][2]string        `json:"options"`
		IDs                                  []int              `json:"ids"`
		Probs                                map[string]float64 `json:"probs"`
	}
	if err := json.Unmarshal(raw, &refs); err != nil {
		t.Fatal(err)
	}
	j := NewJeff(JeffConfig{URL: url, Timeout: "5s"})
	if err := j.Health(context.Background()); err != nil {
		t.Skip(err)
	}
	ro, _ := loadJeffReadout()
	var worst float64
	var times []time.Duration
	for _, r := range refs {
		opts := make([]JeffOption, len(r.Options))
		for i, o := range r.Options {
			opts[i] = JeffOption{o[0], o[1]}
		}
		state := []JeffPair{{"project", r.ProjectName}, {"message", r.Message}}
		ids, err := j.tokens(context.Background(), state, r.Instructions, opts, ro.codes)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(ids, r.IDs) {
			t.Errorf("%s %q: token ids differ from HF tokenizer (%d vs %d)",
				r.Kind, r.Message, len(ids), len(r.IDs))
		}
		start := time.Now()
		p, err := j.Decide(context.Background(), state, r.Instructions, opts)
		if err != nil {
			t.Fatal(err)
		}
		times = append(times, time.Since(start))
		best, bestRef := 0, ""
		for i, o := range opts {
			d := math.Abs(p[i] - r.Probs[o.Name])
			worst = math.Max(worst, d)
			if d > 0.01 {
				t.Errorf(
					"%s %q %s: go %.4f python %.4f",
					r.Kind,
					r.Message,
					o.Name,
					p[i],
					r.Probs[o.Name],
				)
			}
			if p[i] > p[best] {
				best = i
			}
			if bestRef == "" || r.Probs[o.Name] > r.Probs[bestRef] {
				bestRef = o.Name
			}
		}
		t.Logf("%-6s %-8s go=%-28.28s %.3f py=%-28.28s %.3f  %.35q", r.Kind, r.Project,
			opts[best].Name, p[best], bestRef, r.Probs[bestRef], r.Message)
	}
	slices.Sort(times)
	t.Logf("cases=%d max|diff|=%.5f latency median=%v max=%v", len(refs), worst,
		times[len(times)/2], times[len(times)-1])
}
