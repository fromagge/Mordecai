package node

import (
	"fmt"
	"path/filepath"
	"strings"
)

func (n *Node) checkSecretPath(path string) error {
	absolute, err := filepath.Abs(Expand(path))
	if err != nil {
		return err
	}
	parts := strings.Split(filepath.ToSlash(absolute), "/")
	for i, part := range parts {
		name := strings.ToLower(part)
		if name == ".ssh" || name == ".gnupg" || name == ".aws" ||
			(name == "gh" && i > 0 && strings.EqualFold(parts[i-1], ".config")) {
			return fmt.Errorf("filesystem access denied: protected secret path")
		}
		for _, pattern := range []string{
			".credentials.json",
			".claude.json*",
			"*.pem",
			"*.key",
			"id_*",
			".env*",
			"*token*",
			"*secret*",
			"*.cnf",
			"mcp-config.json",
		} {
			if match, _ := filepath.Match(pattern, name); match {
				return fmt.Errorf("filesystem access denied: protected secret path")
			}
		}
	}
	if n.Config.Jira != nil {
		for _, path := range []string{
			n.Config.Jira.TokenFile,
			n.Config.Jira.NetrcFile,
			n.Config.Jira.MCPConfigFile,
		} {
			if path == "" {
				continue
			}
			token, err := filepath.Abs(Expand(path))
			if err == nil {
				if absolute == token {
					return fmt.Errorf("filesystem access denied: Jira credential file")
				}
				if real, err := filepath.EvalSymlinks(token); err == nil && absolute == real {
					return fmt.Errorf("filesystem access denied: Jira credential file")
				}
			}
		}
	}
	if n.Config.Slack != nil && n.Config.Slack.EnvFile != "" {
		env, err := filepath.Abs(Expand(n.Config.Slack.EnvFile))
		if err == nil {
			if absolute == env {
				return fmt.Errorf("filesystem access denied: Slack credential file")
			}
			if real, err := filepath.EvalSymlinks(env); err == nil && absolute == real {
				return fmt.Errorf("filesystem access denied: Slack credential file")
			}
		}
	}
	return nil
}
