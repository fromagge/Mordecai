package node

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

// Patches travel to the browser over one hub frame, so big PRs keep their file
// list but drop the patches past these limits (the UI links those to GitHub).
const (
	prFilePatchLimit  = 400 << 10
	prFilesPatchLimit = 6 << 20
)

type prFile struct {
	Path      string `json:"path"`
	Previous  string `json:"previous_path,omitempty"`
	Status    string `json:"status"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
	Patch     string `json:"patch,omitempty"`
	Omitted   bool   `json:"omitted,omitempty"`
}

// getPRFiles returns every changed file with its unified diff, as GitHub's
// Files changed tab shows it.
func getPRFiles(ctx context.Context, url string) (any, error) {
	if !prURL.MatchString(url) {
		return nil, fmt.Errorf(
			"a canonical https://github.com/owner/repo/pull/number URL is required",
		)
	}
	parts := strings.Split(strings.TrimPrefix(url, "https://github.com/"), "/")
	repo, number := parts[0]+"/"+parts[1], parts[3]
	files := []prFile{}
	budget, omitted := prFilesPatchLimit, false
	for page := 1; page <= 30; page++ {
		out, err := ghRun(
			ctx,
			"api",
			fmt.Sprintf("repos/%s/pulls/%s/files?per_page=100&page=%d", repo, number, page),
		)
		if err != nil {
			return nil, err
		}
		var batch []struct {
			Filename         string `json:"filename"`
			PreviousFilename string `json:"previous_filename"`
			Status           string `json:"status"`
			Additions        int    `json:"additions"`
			Deletions        int    `json:"deletions"`
			Patch            string `json:"patch"`
		}
		if err := json.Unmarshal(out, &batch); err != nil {
			return nil, err
		}
		for _, f := range batch {
			file := prFile{
				Path:      f.Filename,
				Previous:  f.PreviousFilename,
				Status:    f.Status,
				Additions: f.Additions,
				Deletions: f.Deletions,
				Patch:     f.Patch,
			}
			if len(f.Patch) > prFilePatchLimit || len(f.Patch) > budget {
				file.Patch, file.Omitted, omitted = "", true, true
			}
			budget -= len(file.Patch)
			files = append(files, file)
		}
		if len(batch) < 100 {
			break
		}
	}
	return map[string]any{"files": files, "omitted": omitted}, nil
}
