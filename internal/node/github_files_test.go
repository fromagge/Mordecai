package node

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
)

func TestPRFilesPagesAndOmitsHugePatches(t *testing.T) {
	dir := t.TempDir()
	page1 := []map[string]any{}
	for i := range 100 {
		page1 = append(
			page1,
			map[string]any{
				"filename":  fmt.Sprintf("src/f%d.ts", i),
				"status":    "modified",
				"additions": 1,
				"deletions": 1,
				"patch":     "@@ -1 +1 @@\n-a\n+b",
			},
		)
	}
	page2 := []map[string]any{
		{
			"filename":          "src/new.ts",
			"previous_filename": "src/old.ts",
			"status":            "renamed",
			"additions":         1,
			"deletions":         0,
			"patch":             "@@ -0,0 +1 @@\n+x",
		},
		{
			"filename":  "dist/bundle.js",
			"status":    "modified",
			"additions": 9000,
			"deletions": 0,
			"patch":     strings.Repeat("+x\n", 200000),
		},
	}
	for name, v := range map[string]any{"p1.json": page1, "p2.json": page2} {
		b, _ := json.Marshal(v)
		if err := os.WriteFile(dir+"/"+name, b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	script := fmt.Sprintf(
		"#!/bin/sh\nprintf '%%s\\n' \"$*\" >> %s/log\n"+
			"case \"$*\" in *page=1) cat %s/p1.json;; *page=2) cat %s/p2.json;; *) echo '[]';; esac\n",
		dir,
		dir,
		dir,
	)
	if err := os.WriteFile(dir+"/gh", []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))

	v, err := getPRFiles(context.Background(), "https://github.com/acme/app/pull/42")
	if err != nil {
		t.Fatal(err)
	}
	r := v.(map[string]any)
	files := r["files"].([]prFile)
	if len(files) != 102 || r["omitted"] != true {
		t.Fatalf("got %d files, omitted=%v", len(files), r["omitted"])
	}
	if f := files[100]; f.Path != "src/new.ts" || f.Previous != "src/old.ts" || f.Patch == "" ||
		f.Omitted {
		t.Fatalf("renamed file: %+v", f)
	}
	if f := files[101]; f.Patch != "" || !f.Omitted || f.Additions != 9000 {
		t.Fatalf("huge file should keep counts and drop its patch: %+v", f.Path)
	}
	log, _ := os.ReadFile(dir + "/log")
	if !strings.Contains(string(log), "repos/acme/app/pulls/42/files?per_page=100&page=2") ||
		strings.Contains(string(log), "page=3") {
		t.Fatalf("pages requested:\n%s", log)
	}
	_, err = getPRFiles(context.Background(), "https://github.com/acme/app/pull/42/../../x")
	if err == nil {
		t.Fatal("accepted a non-canonical URL")
	}
}
