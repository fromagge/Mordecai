package main

import (
	"context"
	"flag"
	"fmt"
	"github.com/example/switchboard/internal/node"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
)

var version = "dev"

func main() {
	if len(os.Args) > 1 && os.Args[1] == "mcp-permission" {
		flags := flag.NewFlagSet("mcp-permission", flag.ExitOnError)
		socket := flags.String("socket", "", "session permission socket")
		flags.Parse(os.Args[2:])
		if *socket == "" {
			slog.Error("--socket is required")
			os.Exit(1)
		}
		if err := node.ServePermissionMCP(os.Stdin, os.Stdout, *socket); err != nil {
			slog.Error("permission MCP", "error", err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "tool" {
		os.Exit(node.RunTool(os.Args[2:], os.Stdout, os.Stderr))
	}
	path := flag.String("config", "~/.config/switchboard/node.toml", "node config")
	showVersion := flag.Bool("version", false, "print build version")
	flag.Parse()
	if *showVersion {
		fmt.Println(version)
		return
	}
	c, err := node.LoadConfig(*path)
	if err != nil {
		slog.Error("config", "error", err)
		os.Exit(1)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	n := node.New(c)
	n.Version = version
	if err = n.Run(ctx); err != nil && ctx.Err() == nil {
		slog.Error("node", "error", err)
		os.Exit(1)
	}
}
