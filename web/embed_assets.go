//go:build webassets

package web

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var embedded embed.FS

func Assets() fs.FS { f, _ := fs.Sub(embedded, "dist"); return f }
