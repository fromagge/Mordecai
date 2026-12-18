#!/bin/sh
# hub-state: show the Mordecai hub's running version, node versions and which chats are mid-turn.
# Needs the `ssh hub` alias (deploy user). Usage: sh hub-state.sh [--all]
set -eu
HUB=http://192.168.10.108:7777
C=$(ssh -o BatchMode=yes hub sudo /usr/local/sbin/hub-mint)
echo "hub version: $(ssh -o BatchMode=yes hub /opt/switchboard/switchboard-hub --version)"
PY=$(cat <<'PYEOF'
import json, sys
d = json.load(sys.stdin)
names = {p["id"]: p["name"] for p in d.get("projects", [])}
sessions = d.get("sessions", [])
busy = [s for s in sessions if s.get("status") == "running"]
print(f"{len(busy)} mid-turn of {len(sessions)} chats")
for s in sessions if "--all" in sys.argv else busy:
    project = names.get(s.get("project_id"), "?")
    print(f"  {s.get('status', '?'):9} {project:10} {s.get('title', '')[:70]}")
for n in d.get("nodes", []):
    state = "online" if n.get("online") else "offline"
    print(f"node {n.get('id')}: {state} {n.get('version', '')}")
PYEOF
)
curl -fsS -H "Cookie: $C" -H "Origin: $HUB" "$HUB/api/state" | python3 -I -c "$PY" "$@"
