#!/bin/sh
# hub-deploy: deploy the Mordecai hub from a clean worktree at origin/master, in a transient
# systemd unit so the hub restart can't kill the calling chat, then wait and verify the version.
# Usage: sh hub-deploy.sh <worktree>
set -eu
WT=$(cd "${1:?usage: hub-deploy.sh <worktree at origin/master>}" && pwd)
cd "$WT"
git fetch -q origin
[ -z "$(git status --porcelain)" ] || { echo "worktree is dirty; commit or clean first" >&2; exit 1; }
HEAD=$(git rev-parse --short HEAD)
[ "$HEAD" = "$(git rev-parse --short origin/master)" ] || {
  echo "HEAD $HEAD is not origin/master; rebase and push first" >&2; exit 1; }
UNIT=mordecai-deploy-$HEAD-$(date +%s)
sudo -n systemd-run --unit="$UNIT" --uid="$(id -u)" --gid="$(id -g)" \
  --setenv=HOME="$HOME" --setenv=PATH="$PATH" --working-directory="$WT" \
  sh deploy/hub/deploy-from-node.sh
echo "deploying $HEAD in unit $UNIT"
while systemctl is-active -q "$UNIT"; do sleep 5; done
RESULT=$(systemctl show "$UNIT" -p Result --value)
RUNNING=$(ssh -o BatchMode=yes hub /opt/switchboard/switchboard-hub --version)
echo "unit result: $RESULT; hub runs $RUNNING"
[ "$RESULT" = success ] && [ "$RUNNING" = "$HEAD" ] || {
  sudo -n journalctl -u "$UNIT" --no-pager | tail -30; exit 1; }
