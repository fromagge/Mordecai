package main

import (
	"bufio"
	"context"
	"flag"
	"fmt"
	switchboard "github.com/example/switchboard"
	"github.com/example/switchboard/internal/hub"
	"github.com/example/switchboard/web"
	"golang.org/x/crypto/bcrypt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
)

var version = "dev"

func main() {
	if len(os.Args) > 1 && os.Args[1] == "prune" {
		if err := prune(os.Args[2:]); err != nil {
			slog.Error("prune", "error", err)
			os.Exit(1)
		}
		return
	}

	if len(os.Args) > 1 && os.Args[1] == "mint-session" {
		fs := flag.NewFlagSet("mint-session", flag.ExitOnError)
		path := fs.String("config", "config/hub.toml", "hub config")
		ttl := fs.Duration("ttl", 12*time.Hour, "session lifetime")
		name := fs.String("name", "admin", "name shown in the UI")
		fs.Parse(os.Args[2:])
		c, err := hub.LoadConfig(*path)
		if err != nil {
			slog.Error("config", "error", err)
			os.Exit(1)
		}
		token, expiry, err := hub.MintSession(c, *name, *ttl)
		if err != nil {
			slog.Error("mint session", "error", err)
			os.Exit(1)
		}
		fmt.Printf("switchboard=%s\n", token)
		fmt.Fprintf(
			os.Stderr,
			"Set it as the \"switchboard\" cookie for the hub (valid until %s).\n",
			expiry.Format(time.RFC3339),
		)
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "hash-password" {
		var password string
		if len(os.Args) > 2 {
			password = os.Args[2]
		} else {
			fmt.Fprint(os.Stderr, "Password (stdin): ")
			line, err := bufio.NewReader(os.Stdin).ReadString('\n')
			if err != nil && len(line) == 0 {
				slog.Error("read password", "error", err)
				os.Exit(1)
			}
			password = strings.TrimSuffix(strings.TrimSuffix(line, "\n"), "\r")
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
		if err != nil {
			slog.Error("hash password", "error", err)
			os.Exit(1)
		}
		fmt.Println(string(hash))
		return
	}
	path := flag.String("config", "config/hub.toml", "hub config")
	showVersion := flag.Bool("version", false, "print build version")
	flag.Parse()
	if *showVersion {
		fmt.Println(version)
		return
	}
	c, err := hub.LoadConfig(*path)
	if err != nil {
		slog.Error("config", "error", err)
		os.Exit(1)
	}
	c.Version = version
	h, err := hub.New(c, web.Assets())
	if err != nil {
		slog.Error("hub", "error", err)
		os.Exit(1)
	}
	defer h.Close()
	// Warnings and errors also go to the hub's error log (Settings → Error log).
	logs := h.LogHandler(slog.NewTextHandler(os.Stderr, nil))
	slog.SetDefault(slog.New(logs))
	// Toolbox tools kept in the repo (tools/<name>/): imported when a copy changed.
	if _, err := h.ImportRepoTools(switchboard.RepoTools); err != nil {
		slog.Error("import repo tools", "error", err)
	}
	reload := make(chan os.Signal, 1)
	signal.Notify(reload, syscall.SIGHUP)
	defer signal.Stop(reload)
	go func() {
		for range reload {
			if err := h.ReloadDownloads(); err != nil {
				slog.Error("reload downloads", "error", err)
			}
		}
	}()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	server := &http.Server{
		Addr:              c.Listen,
		Handler:           h.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ErrorLog:          slog.NewLogLogger(logs, slog.LevelError),
	}
	go func() {
		<-ctx.Done()
		stop, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		server.Shutdown(stop)
	}()
	slog.Info("hub listening", "address", c.Listen)
	if err = server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		slog.Error("serve", "error", err)
		os.Exit(1)
	}
}

func prune(args []string) error {
	flags := flag.NewFlagSet("prune", flag.ContinueOnError)
	config := flags.String("config", "config/hub.toml", "hub config")
	age := flags.String("older-than", "90d", "event age (days, e.g. 90d, or a Go duration)")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return fmt.Errorf("unexpected prune arguments")
	}
	duration, err := retentionAge(*age)
	if err != nil {
		return err
	}
	c, err := hub.LoadConfig(*config)
	if err != nil {
		return err
	}
	count, err := hub.Prune(c.DataDir, time.Now().Add(-duration))
	if err != nil {
		return err
	}
	fmt.Printf("Deleted %d archived session events\n", count)
	return nil
}

func retentionAge(value string) (time.Duration, error) {
	if strings.HasSuffix(value, "d") {
		days, err := strconv.ParseInt(strings.TrimSuffix(value, "d"), 10, 64)
		if err != nil || days <= 0 || days > int64((1<<63-1)/(24*time.Hour)) {
			return 0, fmt.Errorf("older-than must be a positive age")
		}
		return time.Duration(days) * 24 * time.Hour, nil
	}
	duration, err := time.ParseDuration(value)
	if err != nil || duration <= 0 {
		return 0, fmt.Errorf("older-than must be a positive age")
	}
	return duration, nil
}
