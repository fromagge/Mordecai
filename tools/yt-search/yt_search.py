#!/usr/bin/env python3
"""yt-search: search YouTube and print the results as a markdown table.

  python3 yt_search.py "best mechanical keyboards" -n 5
  python3 yt_search.py "best webcams" --sort popular-all --json

Sorts: mix (default; relevance + most viewed this year, interleaved), relevance,
popular (most viewed this year), popular-all (most viewed ever), date (newest first).
"""
import argparse
import itertools
import json
import subprocess
import sys
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor


# ---------- YouTube (via the yt-dlp CLI) ----------


def ytdlp_json(args):
    """Run yt-dlp with -J and return the parsed JSON. Raises RuntimeError on failure."""
    cmd = ["yt-dlp", "-J", "--no-warnings", *args]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    except FileNotFoundError:
        raise RuntimeError("yt-dlp not found on PATH")
    except subprocess.TimeoutExpired:
        raise RuntimeError("yt-dlp timed out")
    if p.returncode != 0:
        lines = (p.stderr or "").strip().splitlines()
        raise RuntimeError(lines[-1] if lines else f"yt-dlp exited {p.returncode}")
    try:
        return json.loads(p.stdout)
    except ValueError:
        raise RuntimeError("yt-dlp returned invalid JSON")


# YouTube's "sp" search filter: sort order + upload-date window.
SORTS = {
    "relevance": "",
    "popular": "CAMSAggF",      # most viewed, uploaded this year
    "popular-all": "CAM%3D",    # most viewed, all time
    "date": "CAI%3D",           # newest first
}


def _search(query, sort, n):
    """Flat-playlist entries for one sort order, Shorts dropped."""
    url = "https://www.youtube.com/results?search_query=" + urllib.parse.quote_plus(query)
    if SORTS[sort]:
        url += "&sp=" + SORTS[sort]
    # over-fetch a bit since Shorts get dropped
    res = ytdlp_json(["--flat-playlist", "--playlist-end", str(int(n * 1.3) + 5), url])
    out = []
    for e in res.get("entries") or []:
        if not e.get("id") or "/shorts/" in (e.get("url") or "") or (e.get("duration") or 999) < 90:
            continue
        out.append(e)
    return out


def youtube_search(query, n, sort="mix"):
    """sort: mix (relevance + popular this year, interleaved), or one of SORTS."""
    if sort != "mix":
        return _search(query, sort, n)[:n]
    with ThreadPoolExecutor(2) as pool:
        rel, pop = pool.map(lambda s: _search(query, s, n), ["relevance", "popular"])
    mixed = [e for pair in itertools.zip_longest(rel, pop) for e in pair if e]
    seen, out = set(), []
    for e in mixed:
        if e["id"] not in seen:
            seen.add(e["id"])
            out.append(e)
    return out[:n]


def fmt_duration(sec):
    if not sec:
        return "-"
    h, rem = divmod(int(sec), 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def fmt_date(e):
    d = e.get("upload_date")
    if d and len(str(d)) == 8:
        return f"{d[:4]}-{d[4:6]}-{d[6:]}"
    ts = e.get("timestamp") or e.get("release_timestamp")
    return time.strftime("%Y-%m-%d", time.gmtime(ts)) if ts else "-"


def cell(s):
    return str(s if s not in (None, "") else "-").replace("|", "/").replace("\n", " ")


def row_url(e):
    u = e.get("url") or ""
    return u if u.startswith("http") else f"https://www.youtube.com/watch?v={e['id']}"


def main():
    ap = argparse.ArgumentParser(description="Search YouTube; print a markdown table of results.")
    ap.add_argument("query")
    ap.add_argument("-n", type=int, default=15, help="number of results (default 15)")
    ap.add_argument("--sort", default="mix", choices=["mix", *SORTS],
                    help="mix = relevance + most viewed this year (default)")
    ap.add_argument("--json", action="store_true", help="print the result entries as JSON")
    args = ap.parse_args()
    if args.n < 1:
        ap.error("-n must be at least 1")

    try:
        entries = youtube_search(args.query, args.n, args.sort)
    except RuntimeError as e:
        print(f"yt-search: {e}", file=sys.stderr)
        return 1
    rows = [{
        "id": e["id"], "title": e.get("title"),
        "channel": e.get("channel") or e.get("uploader"),
        "views": e.get("view_count"), "upload_date": fmt_date(e),
        "duration_s": e.get("duration"), "url": row_url(e),
    } for e in entries]
    if args.json:
        print(json.dumps(rows, indent=2, ensure_ascii=False))
        return 0
    if not rows:
        print("yt-search: no results", file=sys.stderr)
        return 1
    print("| # | title | channel | views | uploaded | duration | URL |")
    print("|---|---|---|---|---|---|---|")
    for i, r in enumerate(rows, 1):
        views = f"{r['views']:,}" if isinstance(r["views"], int) else "-"
        print(f"| {i} | {cell(r['title'])} | {cell(r['channel'])} | {views} | "
              f"{r['upload_date']} | {fmt_duration(r['duration_s'])} | {r['url']} |")
    return 0


if __name__ == "__main__":
    sys.exit(main())
