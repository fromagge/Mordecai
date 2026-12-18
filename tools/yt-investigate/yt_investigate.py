#!/usr/bin/env python3
"""yt-investigate: YouTube topic research store (Personal node only).

Searches YouTube, caches every video (description + transcript) once in
<data>/videos/<id>.json, groups similar searches into topics in <data>/topics/<slug>/
(topic.json, notes.md, videos.md, corpus.md), and keeps a grep-able corpus.md per topic.

Data dir: $YT_RESEARCH_DATA or ~/.local/share/yt-research.

  python3 yt_investigate.py search "best mechanical keyboards" -n 30
  python3 yt_investigate.py topics
  python3 yt_investigate.py show best-mechanical-keyboards
  python3 yt_investigate.py note best-mechanical-keyboards "Verified: X has hot-swap"
  python3 yt_investigate.py refresh best-mechanical-keyboards
"""
import argparse
import itertools
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

DATA = Path(os.environ.get("YT_RESEARCH_DATA")
            or Path.home() / ".local/share/yt-research").expanduser()
VIDEOS = DATA / "videos"
TOPICS = DATA / "topics"

# Words that don't say what a search is *about*, ignored when grouping searches into topics.
STOPWORDS = set("""a an the and or of for to in on with vs versus my i me should which what whats
is are best top good great review reviews reviewed buy buying guide worth new list
ranking ranked tested
this that these year budget cheap""".split())


def slugify(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:60]


def keywords(query):
    words = re.findall(r"[a-z0-9]+", query.lower())
    out = set()
    for w in words:
        if w in STOPWORDS or re.fullmatch(r"(19|20)\d\d", w):
            continue
        if len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]  # keyboards -> keyboard
        out.add(w)
    return out


def read_json(path, default=None):
    return json.loads(path.read_text()) if path.exists() else default


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False))


def log(msg):
    print(msg, file=sys.stderr)


# ---------- YouTube (via the yt-dlp CLI) ----------

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64)"}
EN_LANGS = ("en", "en-orig", "en-US", "en-GB")
ES_LANGS = ("es", "es-419")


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


def pick_caption(info):
    """json3 caption URL: English first (manual, then auto), then Spanish as a fallback."""
    for langs in (EN_LANGS, ES_LANGS):
        for key in ("subtitles", "automatic_captions"):
            pool = info.get(key) or {}
            for lang in langs:
                for fmt in pool.get(lang, []):
                    if fmt.get("ext") == "json3":
                        return fmt["url"]
    return None


def fetch_transcript(info):
    url = pick_caption(info)
    if not url:
        return ""
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.loads(r.read())
    except Exception:
        return ""
    words = [seg.get("utf8", "") for ev in data.get("events", []) for seg in ev.get("segs") or []]
    return re.sub(r"\s+", " ", "".join(words)).strip()


def fetch_video(video_id):
    """Fetch (or load from cache) one video. Returns None on failure."""
    cached = read_json(VIDEOS / f"{video_id}.json")
    if cached:
        log(f"  = {(cached['title'] or '')[:70]}  (cached)")
        return cached
    try:
        info = ytdlp_json(["--skip-download", f"https://www.youtube.com/watch?v={video_id}"])
    except RuntimeError as e:
        log(f"  ! {video_id}: {e}")
        return None
    v = {
        "id": video_id,
        "url": info.get("webpage_url"),
        "title": info.get("title"),
        "channel": info.get("channel"),
        "thumbnail": info.get("thumbnail"),
        "upload_date": info.get("upload_date"),
        "views": info.get("view_count"),
        "duration_s": info.get("duration"),
        "description": info.get("description") or "",
        "chapters": [c.get("title") for c in info.get("chapters") or []],
        "transcript": fetch_transcript(info),
        "fetched_at": int(time.time()),
    }
    write_json(VIDEOS / f"{video_id}.json", v)
    log(f"  + {(v['title'] or '')[:70]}  ({len(v['transcript'])} chars transcript)")
    return v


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


def youtube_search_entries(query, n, sort="mix"):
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


def youtube_search(query, n, sort="mix"):
    return [e["id"] for e in youtube_search_entries(query, n, sort)]


# ---------- Topics ----------

def list_topics():
    topics = [read_json(p) for p in TOPICS.glob("*/topic.json")]
    return sorted(topics, key=lambda t: t["updated_at"], reverse=True)


def topic_ids(topic):
    return list(dict.fromkeys(i for q in topic["queries"] for i in q["ids"]))


def match_topic(query, ids):
    """Find an existing topic this search belongs to: shared keywords or shared videos."""
    kw, ids = keywords(query), set(ids)
    best, best_score = None, 0.0
    for t in list_topics():
        kw_score = max((len(kw & keywords(q["query"])) / len(kw | keywords(q["query"]))
                        for q in t["queries"]), default=0) if kw else 0
        overlap = len(ids & set(topic_ids(t))) / len(ids) if ids else 0
        score = max(kw_score, overlap / 0.6)  # 30%+ shared videos counts like a 0.5 keyword match
        if score > best_score:
            best, best_score = t, score
    return best if best_score >= 0.5 else None


def load_videos(ids):
    return [v for v in (read_json(VIDEOS / f"{i}.json") for i in ids) if v]


def search(query, n=50, sort="mix", topic=None, new=False):
    ids = youtube_search(query, n, sort)
    cached = sum((VIDEOS / f"{i}.json").exists() for i in ids)
    log(f"Found {len(ids)} videos ({cached} already cached), fetching...")
    with ThreadPoolExecutor(6) as pool:
        results = dict(zip(ids, pool.map(fetch_video, ids)))
    ids = [i for i in ids if results.get(i)]

    if topic:
        t = (read_json(TOPICS / topic / "topic.json")
             or {"slug": topic, "name": query, "queries": []})
    elif not new and (t := match_topic(query, ids)):
        log(f"Grouped into existing topic: {t['name']}")
    else:
        slug = slugify(query) or "topic"
        while (TOPICS / slug).exists():
            slug += "-2"
        t = {"slug": slug, "name": query, "queries": []}

    t["queries"] = [q for q in t["queries"] if q["query"].lower() != query.lower()]
    t["queries"].append({"query": query, "ids": ids, "sort": sort, "at": int(time.time())})
    t["updated_at"] = int(time.time())
    folder = TOPICS / t["slug"]
    write_json(folder / "topic.json", t)
    write_corpus(folder)
    return folder, t


def write_corpus(folder):
    """Regenerate videos.md (index) and corpus.md (notes + every video, grep-able)."""
    t = read_json(folder / "topic.json")
    videos = sorted(load_videos(topic_ids(t)), key=lambda v: v.get("views") or 0, reverse=True)
    rows = ["| id | title | channel | views | uploaded | transcript chars |",
            "|---|---|---|---|---|---|"]
    rows += [f"| {v['id']} | {(v['title'] or '').replace('|', '/')} | {v['channel']} | "
             f"{v['views']} | {v['upload_date']} | {len(v['transcript'])} |" for v in videos]
    (folder / "videos.md").write_text(
        f"# Videos in topic: {t['name']}\n\nSearches: "
        + "; ".join(q["query"] for q in t["queries"]) + "\n\n" + "\n".join(rows) + "\n")
    notes = (folder / "notes.md").read_text() if (folder / "notes.md").exists() else ""
    (folder / "corpus.md").write_text(to_markdown(t, videos, notes))


def to_markdown(topic, videos, notes="", budget=500_000):
    max_t = max(1500, min(12000, budget // max(len(videos), 1) - 1500))
    parts = [f"# YouTube research: {topic['name']}\n",
             "Searches: " + "; ".join(q["query"] for q in topic["queries"]) + "\n"]
    if notes.strip():
        parts.append("# Research notes (verified; these supersede video claims)\n\n"
                     + notes + "\n\n# Video material\n")
    for v in videos:
        t = v["transcript"]
        if len(t) > max_t:
            t = t[:max_t] + " ...[truncated]"
        parts.append(
            f"## {v['title']}\n"
            f"- id: {v['id']} | Channel: {v['channel']} | Uploaded: {v['upload_date']} | "
            f"Views: {v['views']} | URL: {v['url']}\n"
            + (f"- Chapters: {'; '.join(v['chapters'])}\n" if v["chapters"] else "")
            + f"\n### Description\n{v['description'][:1500]}\n\n"
            f"### Transcript\n{t or '(none available)'}\n"
        )
    return "\n".join(parts)


def find_topic(name):
    folder = TOPICS / slugify(name)
    if (folder / "topic.json").exists():
        return folder
    if t := match_topic(name, []):
        return TOPICS / t["slug"]
    sys.exit(f"yt-investigate: no topic matching '{name}'. "
             f"Run: yt_investigate.py search \"{name}\"")


# ---------- Commands ----------

def cmd_search(a):
    folder, t = search(a.query, a.n, a.sort, a.topic, a.new)
    print(f"Topic folder: {folder}")
    print(f"Slug: {t['slug']}")
    print(f"Videos in this search: {len(t['queries'][-1]['ids'])}")
    print(f"Videos in topic: {len(topic_ids(t))}")


def cmd_topics(a):
    for t in list_topics():
        has = "notes" if (TOPICS / t["slug"] / "notes.md").exists() else "no notes"
        print(f"{t['slug']:40} {len(topic_ids(t)):3} videos  [{has}]  <- "
              + "; ".join(q["query"] for q in t["queries"]))


def cmd_show(a):
    folder = find_topic(a.name).resolve()
    for f in ("notes.md", "videos.md", "corpus.md"):
        print(f"{f}: {folder / f}")
    notes = folder / "notes.md"
    print("\n--- notes.md ---")
    print(notes.read_text().rstrip() if notes.exists() else "(no notes yet)")
    print("\n--- videos.md ---")
    vm = folder / "videos.md"
    print(vm.read_text().rstrip() if vm.exists() else "(missing; run refresh)")


def cmd_note(a):
    folder = find_topic(a.name)
    notes = folder / "notes.md"
    prev = notes.read_text().strip() if notes.exists() else ""
    old = prev + "\n\n" if prev else ""
    notes.write_text(f"{old}## {time.strftime('%Y-%m-%d')}\n\n{a.text.strip()}\n")
    write_corpus(folder)
    print(f"Appended note to {notes.resolve()} and regenerated corpus.md")


def cmd_refresh(a):
    folder = find_topic(a.name)
    write_corpus(folder)
    print(f"Regenerated videos.md and corpus.md in {folder.resolve()}")


def main():
    if socket.gethostname() != "Personal" and not os.environ.get("YT_INVESTIGATE_ANY_HOST"):
        print("yt-investigate only runs on the Personal node", file=sys.stderr)
        return 2
    ap = argparse.ArgumentParser(
        description="YouTube topic research store: search, cache, group, note. "
                    "Data in $YT_RESEARCH_DATA or ~/.local/share/yt-research.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("search", help="search YouTube, cache videos, update the topic corpus")
    s.add_argument("query")
    s.add_argument("-n", type=int, default=30, help="number of videos (default 30)")
    s.add_argument("--sort", default="mix", choices=["mix", *SORTS],
                   help="mix = relevance + most viewed this year (default)")
    s.add_argument("--topic", help="force into this topic slug")
    s.add_argument("--new", action="store_true", help="always start a new topic")
    s.set_defaults(fn=cmd_search)
    sub.add_parser("topics", help="list topics").set_defaults(fn=cmd_topics)
    for name, fn, h in (("show", cmd_show, "show a topic's notes and video table"),
                        ("note", cmd_note, "append a dated note, regenerate corpus.md"),
                        ("refresh", cmd_refresh, "regenerate videos.md + corpus.md")):
        p = sub.add_parser(name, help=h)
        p.add_argument("name", help="topic slug or a similar query")
        if name == "note":
            p.add_argument("text")
        p.set_defaults(fn=fn)
    a = ap.parse_args()
    if getattr(a, "n", 1) < 1:
        ap.error("-n must be at least 1")
    try:
        a.fn(a)
    except RuntimeError as e:
        print(f"yt-investigate: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
