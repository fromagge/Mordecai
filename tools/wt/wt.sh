#!/usr/bin/env bash
# wt.sh: start, ship and port helpers for one-worktree-per-chat work.
#   wt.sh start <repo> <branch> [--no-install]
#   wt.sh ship [-m "message"] [--keep]      (run inside the worktree)
#   wt.sh port [branch]
set -euo pipefail

die() { echo "wt: $*" >&2; exit 1; }

default_branch() {  # origin's default branch name (master/main)
  local b
  b=$(git -C "$1" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || true)
  b=${b#origin/}
  if [ -z "$b" ]; then
    for c in master main; do
      git -C "$1" show-ref --verify --quiet "refs/remotes/origin/$c" && { b=$c; break; }
    done
  fi
  [ -n "$b" ] || die "can't tell origin's default branch"
  echo "$b"
}

main_checkout() {  # the repo's primary working tree
  local common
  common=$(git -C "$1" rev-parse --path-format=absolute --git-common-dir)
  dirname "$common"
}

port_for() {  # stable port 20000-29999 from a name
  echo $(( 20000 + $(printf '%s' "$1" | cksum | cut -d' ' -f1) % 10000 ))
}

cmd_port() {
  local b=${1:-$(git rev-parse --abbrev-ref HEAD)}
  port_for "$b"
}

cmd_start() {
  local repo=${1:-} branch=${2:-} install=1
  [ -n "$repo" ] && [ -n "$branch" ] || die "usage: wt.sh start <repo> <branch> [--no-install]"
  [ "${3:-}" = "--no-install" ] && install=0
  local main def path
  main=$(main_checkout "$repo")
  git -C "$main" fetch --quiet origin
  def=$(default_branch "$main")
  path="$(dirname "$main")/$(basename "$main")-${branch//\//-}"
  [ -e "$path" ] && die "$path already exists"
  git -C "$main" show-ref --verify --quiet "refs/heads/$branch" && die "branch $branch already exists"
  git -C "$main" worktree add --quiet -b "$branch" "$path" "origin/$def"
  git -C "$path" branch --quiet --unset-upstream 2>/dev/null || true
  # .worktreeinclude: gitignored files to copy from the main checkout (one path per line).
  if [ -f "$main/.worktreeinclude" ]; then
    while IFS= read -r f || [ -n "$f" ]; do
      f=${f%%#*}; f=$(echo "$f" | xargs)
      [ -n "$f" ] && [ -e "$main/$f" ] || continue
      mkdir -p "$path/$(dirname "$f")"
      cp -a "$main/$f" "$path/$f" && echo "copied $f"
    done < "$main/.worktreeinclude"
  fi
  if [ $install = 1 ]; then
    while IFS= read -r lock; do
      local d; d=$(dirname "$lock")
      echo "npm ci in ${d#$path/}..."
      (cd "$d" && npm ci --no-audit --no-fund --loglevel=error >/dev/null) || echo "wt: npm ci failed in $d" >&2
    done < <(find "$path" -maxdepth 3 -name package-lock.json -not -path '*/node_modules/*')
  fi
  echo "worktree: $path"
  echo "branch:   $branch (from origin/$def)"
  echo "port:     $(port_for "$branch")"
}

cmd_ship() {
  local msg="" keep=0
  while [ $# -gt 0 ]; do
    case $1 in
      -m) msg=${2:-}; shift 2 ;;
      --keep) keep=1; shift ;;
      *) die "unknown option $1" ;;
    esac
  done
  local wt main def branch
  wt=$(git rev-parse --show-toplevel)
  main=$(main_checkout "$wt")
  [ "$wt" != "$main" ] || die "run ship inside a worktree, not the main checkout"
  branch=$(git rev-parse --abbrev-ref HEAD)
  [ "$branch" != HEAD ] || die "detached HEAD"
  git fetch --quiet origin
  def=$(default_branch "$main")
  [ "$branch" != "$def" ] || die "on $def itself"
  if [ -d "$(git rev-parse --git-path rebase-merge)" ] || [ -d "$(git rev-parse --git-path rebase-apply)" ]; then
    die "a rebase is in progress: resolve, git rebase --continue, then run ship again"
  fi
  if [ -n "$(git status --porcelain)" ]; then
    [ -n "$msg" ] || die "uncommitted changes: commit them or pass -m \"message\""
    git add -A && git commit --quiet -m "$msg"
  fi
  [ "$(git rev-list --count "origin/$def..HEAD")" != 0 ] || echo "nothing new to ship on $branch"
  local try
  for try in 1 2 3; do
    if ! git rebase --quiet "origin/$def"; then
      echo "wt: rebase conflict. Files:" >&2
      git diff --name-only --diff-filter=U >&2
      die "resolve (keep both sides of WORKLOG.md), git add, git rebase --continue, then run ship again"
    fi
    if git push --quiet origin "HEAD:refs/heads/$def"; then break; fi
    [ $try = 3 ] && die "push to $def failed 3 times"
    echo "push rejected (someone shipped first), rebasing again..."
    git fetch --quiet origin
  done
  local sha; sha=$(git rev-parse HEAD)
  git fetch --quiet origin
  git merge-base --is-ancestor "$sha" "origin/$def" || die "pushed commit not on origin/$def; left everything in place"
  echo "shipped $(git log -1 --format='%h %s' "$sha") to $def"
  [ $keep = 1 ] && return 0
  cd "$main"
  if git worktree remove "$wt"; then
    git branch --quiet -D "$branch"
    git ls-remote --exit-code --heads origin "$branch" >/dev/null 2>&1 && git push --quiet origin --delete "$branch"
    echo "removed worktree $wt and branch $branch (cd out of it now)"
  else
    echo "wt: worktree kept: git worktree remove refused (untracked files?)" >&2
  fi
}

case ${1:-} in
  start) shift; cmd_start "$@" ;;
  ship)  shift; cmd_ship "$@" ;;
  port)  shift; cmd_port "$@" ;;
  *) die "usage: wt.sh start <repo> <branch> [--no-install] | ship [-m msg] [--keep] | port [branch]" ;;
esac
