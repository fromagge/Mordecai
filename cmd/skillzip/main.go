// Command skillzip builds the reproducible skills bundle served by the hub:
//
//	skillzip -root . -o dist/downloads/skills.zip
package main

import (
	"crypto/sha256"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"github.com/example/switchboard/internal/skillpack"
)

func main() {
	root := flag.String("root", ".", "repo root holding skills/ and agents/")
	out := flag.String("o", "dist/downloads/skills.zip", "output zip")
	flag.Parse()
	data, err := skillpack.Build(*root)
	if err != nil {
		fmt.Fprintln(os.Stderr, "skillzip:", err)
		os.Exit(1)
	}
	if err := os.MkdirAll(filepath.Dir(*out), 0o755); err != nil {
		fmt.Fprintln(os.Stderr, "skillzip:", err)
		os.Exit(1)
	}
	tmp := *out + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err == nil {
		err = os.Rename(tmp, *out)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "skillzip:", err)
		os.Exit(1)
	}
	fmt.Printf("%x  %s (%d bytes)\n", sha256.Sum256(data), *out, len(data))
}
