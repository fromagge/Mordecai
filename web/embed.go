//go:build !webassets

// Package web supplies the hub's frontend files. Build with -tags webassets
// after building the frontend to embed dist; backend-only builds use a placeholder.
package web

import (
	"embed"
	"io/fs"
	"testing/fstest"
)

// Embed a file that is always available, so backend-only builds need no dist.
//
//go:embed embed.go
var embedded embed.FS

func Assets() fs.FS {
	return fstest.MapFS{
		"index.html": &fstest.MapFile{
			Data: []byte(
				`<!doctype html><html><head><title>Switchboard</title></head>` +
					`<body><h1>Switchboard</h1>` +
					`<p>Backend running. Build the frontend, then run make build to embed it.</p>` +
					`</body></html>`,
			),
		},
	}
}
