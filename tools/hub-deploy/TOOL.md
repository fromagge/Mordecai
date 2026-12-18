# hub-deploy

Deploys the Mordecai hub from a worktree that is clean and exactly at `origin/master`, then waits and verifies the hub runs that commit.

It runs `deploy/hub/deploy-from-node.sh` (make dist, upload, `sudo hub-deploy`, which backs up the DB and restarts the hub) inside a transient systemd unit, so the restart can't kill the chat that started it.

## Before

1. Push your work: rebase onto `origin/master`, re-run checks, `git push origin HEAD:master`.
2. Run `hub-state` and tell the user which chats are mid-turn. "Go" ships anyway.

## Setup

Write the files from `get_tool` into `~/.cache/toolbox/hub-deploy/`. Runs on the Personal node (passwordless `sudo -n`, `ssh hub`).

## Run

```sh
sh ~/.cache/toolbox/hub-deploy/hub-deploy.sh ~/worktrees/my-feature
```

- Refuses a dirty worktree, or one whose HEAD isn't `origin/master`.
- Prints `unit result: success; hub runs <sha>` and exits 0 when the hub runs HEAD; otherwise prints the last 30 journal lines and exits 1.
- Takes about 2–3 minutes (make dist dominates).

## After

Remove your worktree and branch (`git worktree remove`, `git branch -D`, `git fetch --prune`). Nodes self-update within a minute once idle.
