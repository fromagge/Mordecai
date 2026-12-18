#!/usr/bin/env python3
"""Refresh the vendored upstream skills and agents from their pinned commits.

Usage: python3 -I skills/_upstream/refresh.py [--cache DIR] [NAME ...]

For each source in pins.json it clones the repo (blobless) into the cache, checks
out the exact pinned commit, refuses if HEAD isn't that commit, then rewrites the
reviewed include paths (minus exclude) into skills/ and agents/ of this repo.
A pin's optional "dest" prefixes every path, for repos that keep the skill at their root.
Files owned by a source are replaced wholesale, so a bump shows up as a normal
git diff to review. Licence files go to skills/_upstream/licenses/<name>/LICENSE.
Plugin manifests, hooks and launchers are never copied. Nothing cloned is executed.
Existing files keep their mode; new files are written 0644.
"""

import json
import os
import subprocess
import sys
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
HOOKISH = ("hooks/", ".mcp.json", "hooks.json")


def git(*args, cwd=None):
    return subprocess.run(
        ["git", *args], cwd=cwd, check=True, capture_output=True, text=True
    ).stdout.strip()


def checkout(pin, cache):
    dest = os.path.join(cache, pin["name"])
    if not os.path.isdir(os.path.join(dest, ".git")):
        git("clone", "-q", "--filter=blob:none", "--no-checkout", pin["repo"], dest)
    try:
        git("cat-file", "-e", pin["commit"] + "^{commit}", cwd=dest)
    except subprocess.CalledProcessError:
        git("fetch", "-q", "origin", pin["commit"], cwd=dest)
    git("-c", "advice.detachedHead=false", "checkout", "-q", "--force", pin["commit"], cwd=dest)
    head = git("rev-parse", "HEAD", cwd=dest)
    if head != pin["commit"]:
        sys.exit(f"{pin['name']}: HEAD {head} is not the pinned {pin['commit']}")
    return dest


def match(rel, patterns):
    return any(rel == p or (p.endswith("/") and rel.startswith(p)) for p in patterns)


def collect(pin, repo):
    root = os.path.join(repo, pin["root"]) if pin["root"] else repo
    files = {}
    for dirpath, dirnames, names in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d != ".git")
        for n in names:
            full = os.path.join(dirpath, n)
            rel = PurePosixPath(os.path.relpath(full, root)).as_posix()
            if os.path.islink(full):
                continue
            if match(rel, pin["include"]) and not match(rel, pin["exclude"]):
                files[pin.get("dest", "") + rel] = full
    for rel in files:
        if any(h in rel for h in HOOKISH):
            sys.exit(f"{pin['name']}: {rel} looks like a hook or MCP config; review it first")
    lic = pin.get("licenseFrom")
    return files, (os.path.normpath(os.path.join(root, lic)) if lic else None)


def write(dest: Path, src):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with open(src, "rb") as f:
        data = f.read()
    with open(dest, "wb") as f:  # keeps the mode of an existing file
        f.write(data)
    if not os.access(dest, os.X_OK) and dest.stat().st_mode & 0o777 == 0:
        dest.chmod(0o644)


def refresh(pin, cache):
    files, lic = collect(pin, checkout(pin, cache))
    skills = sorted({r.split("/")[1] for r in files if r.startswith("skills/") and r.count("/") > 1})
    agents = sorted(r.split("/", 1)[1] for r in files if r.startswith("agents/"))
    for s in skills:  # replace owned skill dirs wholesale, keeping modes of surviving files
        d = REPO / "skills" / s
        keep = {r[len("skills/" + s + "/"):] for r in files if r.startswith(f"skills/{s}/")}
        if d.is_dir():
            for p in sorted(d.rglob("*"), reverse=True):
                rel = p.relative_to(d).as_posix()
                if p.is_file() and rel not in keep:
                    p.unlink()
                elif p.is_dir() and not any(p.iterdir()):
                    p.rmdir()
    for a in agents:
        if (REPO / "agents" / a).exists() and f"agents/{a}" not in files:
            (REPO / "agents" / a).unlink()
    for rel, src in files.items():
        write(REPO / rel, src)
    if lic:
        write(HERE / "licenses" / pin["name"] / "LICENSE", lic)
    print(f"{pin['name']}: {len(files)} files, skills={skills} agents={agents}")


def main():
    argv = sys.argv[1:]
    cache = os.path.expanduser("~/.cache/switchboard-skills-refresh")
    if "--cache" in argv:
        i = argv.index("--cache")
        cache = argv[i + 1]
        del argv[i : i + 2]
    pins = json.load(open(HERE / "pins.json"))["sources"]
    if argv:
        pins = [p for p in pins if p["name"] in argv]
    os.makedirs(cache, exist_ok=True)
    for pin in pins:
        refresh(pin, cache)


if __name__ == "__main__":
    main()
