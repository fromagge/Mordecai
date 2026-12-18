// Package switchboard contains installation assets embedded in the hub.
package switchboard

import "embed"

//go:embed deploy/node/install.sh
var NodeInstaller string

// RepoTools holds tools/<name>/ (TOOL.md, tool.json and the script files): the Toolbox tools
// that live in the repo. The hub imports them at startup when a copy changed.
//
//go:embed tools
var RepoTools embed.FS
