#!/usr/bin/env python3
"""video-read: print a social video's metadata, description and transcript as markdown.

  python3 video_read.py https://www.youtube.com/watch?v=dQw4w9WgXcQ
  python3 video_read.py https://www.facebook.com/reel/123 --max-minutes 10
  python3 video_read.py https://www.instagram.com/reel/XXXX/ --cookies-from-browser firefox
  python3 video_read.py URL --json
  python3 video_read.py URL --frames 20   # also save key frames for on-screen steps

Works with anything the yt-dlp CLI supports (YouTube, Facebook, Instagram, TikTok, X, ...).
"""
import argparse
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64)"}
LANG_GROUPS = (("en", "en-orig", "en-US", "en-GB"), ("es", "es-419"))
EXT_PREF = ("json3", "vtt", "srt")
VENV_PY = os.path.expanduser("~/.venvs/media/bin/python")
AUTH_RE = re.compile(
    r"login|log in|sign in|cookies|private|rate.?limit|too many requests|429|"
    r"checkpoint|not available without|authenticat|age.restricted|confirm your age", re.I)
AUTH_HINT = ("this looks like a login wall or rate limit. Retry with "
             "--cookies FILE (Netscape cookies.txt), --cookies-from-browser NAME "
             "(e.g. firefox, chrome), or set VIDEO_READ_COOKIES=/path/to/cookies.txt "
             "(export from a logged-in browser session).")


class AuthError(RuntimeError):
    pass


def run_ytdlp(cmd, timeout):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except FileNotFoundError:
        raise RuntimeError("yt-dlp not found on PATH")
    except subprocess.TimeoutExpired:
        raise RuntimeError("yt-dlp timed out")
    if p.returncode != 0:
        err = (p.stderr or "").strip()
        lines = err.splitlines()
        msg = lines[-1] if lines else f"yt-dlp exited {p.returncode}"
        if AUTH_RE.search(err):
            raise AuthError(f"{msg}\nhint: {AUTH_HINT}")
        raise RuntimeError(msg)
    return p


def cookie_args(args):
    out = []
    cookies = args.cookies or os.environ.get("VIDEO_READ_COOKIES")
    if cookies:
        out += ["--cookies", os.path.expanduser(cookies)]
    if args.cookies_from_browser:
        out += ["--cookies-from-browser", args.cookies_from_browser]
    return out


def fetch_info(url, cargs):
    p = run_ytdlp(["yt-dlp", "-J", "--skip-download", "--no-warnings", "--no-playlist",
                   *cargs, url], 180)
    try:
        info = json.loads(p.stdout)
    except ValueError:
        raise RuntimeError("yt-dlp returned invalid JSON")
    entries = [e for e in (info.get("entries") or []) if e]
    n = None
    if info.get("entries") is not None:
        if not entries:
            raise RuntimeError("playlist has no playable entries")
        n = len(entries)
        info = entries[0]
    return info, n


# ---------- captions ----------

def pick_caption(info):
    """Return (url, ext) for the best caption: en then es; manual then auto; json3>vtt>srt."""
    for langs in LANG_GROUPS:
        for key in ("subtitles", "automatic_captions"):
            pool = info.get(key) or {}
            for lang in langs:
                fmts = pool.get(lang) or []
                for ext in EXT_PREF:
                    for f in fmts:
                        if f.get("ext") == ext and f.get("url"):
                            return f["url"], ext
    return None, None


def parse_json3(raw):
    data = json.loads(raw)
    words = [s.get("utf8", "") for ev in data.get("events", []) for s in ev.get("segs") or []]
    return re.sub(r"\s+", " ", "".join(words)).strip()


def parse_text_captions(raw):
    """vtt/srt: drop headers, cue numbers, timestamps, tags and duplicate lines."""
    out = []
    for line in raw.replace("\r", "").split("\n"):
        line = line.strip()
        if (not line or line == "WEBVTT" or "-->" in line or line.isdigit()
                or re.match(r"(Kind|Language|NOTE|STYLE|X-TIMESTAMP)\b", line)):
            continue
        line = re.sub(r"<[^>]*>", "", line)
        line = re.sub(r"\s+", " ", line.replace("&nbsp;", " ").replace("&amp;", "&")
                      .replace("&gt;", ">").replace("&lt;", "<")).strip()
        if line and (not out or out[-1] != line):
            out.append(line)
    return " ".join(out)


def captions_transcript(info):
    url, ext = pick_caption(info)
    if not url:
        return ""
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read().decode("utf-8", "replace")
        return parse_json3(raw) if ext == "json3" else parse_text_captions(raw)
    except Exception:
        return ""


# ---------- local transcription ----------

WHISPER_SCRIPT = r"""
import os, sys
from faster_whisper import WhisperModel
m = WhisperModel(os.environ.get("VIDEO_READ_WHISPER_MODEL") or "small",
                 device="cpu", compute_type="int8")
src = sys.argv[1]
try:  # decode with ffmpeg when possible (sidesteps broken PyAV builds)
    import subprocess, numpy as np
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", src, "-f", "f32le", "-ac", "1",
                          "-ar", "16000", "-"], capture_output=True, check=True).stdout
    src = np.frombuffer(raw, dtype=np.float32)
except Exception:
    pass
segs, info = m.transcribe(src, vad_filter=True)
text = " ".join(s.text.strip() for s in segs)
print("LANG=" + str(info.language))
print(text)
"""


def whisper_python():
    for py in (sys.executable or "python3", "python3"):
        try:
            if subprocess.run([py, "-c", "import faster_whisper"],
                              capture_output=True, timeout=60).returncode == 0:
                return py
        except (OSError, subprocess.TimeoutExpired):
            pass
    if os.path.exists(VENV_PY):
        try:
            if subprocess.run([VENV_PY, "-c", "import faster_whisper"],
                              capture_output=True, timeout=60).returncode == 0:
                return VENV_PY
        except (OSError, subprocess.TimeoutExpired):
            pass
    return None


def download_audio(url, cargs, tmp):
    base = ["yt-dlp", "--no-warnings", "--no-playlist", "--playlist-items", "1", *cargs,
            "-f", "bestaudio/best", "-o", os.path.join(tmp, "audio.%(ext)s")]
    cmds = []
    if shutil.which("ffmpeg"):
        cmds.append(base + ["-x", "--audio-format", "m4a", url])
    cmds.append(base + [url])
    last = None
    for cmd in cmds:
        try:
            run_ytdlp(cmd, 600)
        except AuthError:
            raise
        except RuntimeError as e:
            last = e
            continue
        files = [f for f in glob.glob(os.path.join(tmp, "audio.*"))
                 if not f.endswith((".part", ".ytdl"))]
        if files:
            return files[0]
    raise RuntimeError(f"audio download failed: {last}")


def whisper_transcript(url, cargs):
    """Return (text, lang, model). Raises RuntimeError on failure."""
    py = whisper_python()
    if not py:
        raise RuntimeError("faster-whisper not found")
    model = os.environ.get("VIDEO_READ_WHISPER_MODEL") or "small"
    tmp = tempfile.mkdtemp(prefix="video-read-")
    try:
        audio = download_audio(url, cargs, tmp)
        try:
            p = subprocess.run([py, "-c", WHISPER_SCRIPT, audio], capture_output=True,
                               text=True, timeout=3600)
        except subprocess.TimeoutExpired:
            raise RuntimeError("transcription timed out")
        if p.returncode != 0:
            lines = (p.stderr or "").strip().splitlines()
            raise RuntimeError("whisper failed: " + (lines[-1] if lines else "unknown"))
        lines = p.stdout.strip().splitlines()
        lang = "?"
        if lines and lines[0].startswith("LANG="):
            lang = lines.pop(0)[5:]
        text = re.sub(r"\s+", " ", " ".join(lines)).strip()
        return text, lang, model
    finally:
        shutil.rmtree(tmp, ignore_errors=True)



# ---------- frames (for tutorials where the screen matters) ----------

def download_video(url, cargs, tmp):
    run_ytdlp(["yt-dlp", "--no-warnings", "--no-playlist", "--playlist-items", "1", *cargs,
               "-f", "bv*[height<=720]/b[height<=720]/bv*/b",
               "-o", os.path.join(tmp, "video.%(ext)s"), url], 900)
    files = [f for f in glob.glob(os.path.join(tmp, "video.*"))
             if not f.endswith((".part", ".ytdl"))]
    if not files:
        raise RuntimeError("video download failed")
    return files[0]


def probe_duration(path):
    p = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                        "-of", "default=nw=1:nk=1", path], capture_output=True, text=True)
    try:
        return float(p.stdout.strip())
    except ValueError:
        return 0.0


def scene_times(path, threshold):
    """Timestamps (s) where the picture changes a lot: slide/screen/step changes."""
    p = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-an", "-vf",
                        f"select='gt(scene,{threshold})',showinfo", "-f", "null", "-"],
                       capture_output=True, text=True, timeout=1800)
    return [float(m) for m in re.findall(r"pts_time:([0-9.]+)", p.stderr)]


def pick_times(scenes, duration, n):
    """Up to n timestamps: scene changes thinned evenly, padded with even spacing
    so long static stretches (talking over one screen) still get a frame."""
    if duration <= 0:
        return sorted(scenes)[:n]
    # Fades and cuts fire several scene changes within a second; keep the first.
    min_gap = max(1.0, duration / (3 * max(n, 1)))
    times = [0.5]
    for t in sorted(scenes):
        if t - times[-1] >= min_gap:
            times.append(t)
    if len(times) > n:
        step = len(times) / n
        times = [times[int(i * step)] for i in range(n)]
    gap = duration / max(n, 1)
    filled = []
    for t in sorted(times) + [duration]:
        prev = filled[-1] if filled else 0.0
        while t - prev > 2 * gap and len(filled) + 1 < n:
            prev += gap
            filled.append(prev)
        if t < duration:
            filled.append(t)
    return sorted(set(round(t, 1) for t in filled))[:n]


def extract_frames(url, cargs, n, out_dir, threshold):
    tmp = tempfile.mkdtemp(prefix="video-read-v-")
    try:
        video = download_video(url, cargs, tmp)
        duration = probe_duration(video)
        times = pick_times(scene_times(video, threshold), duration, n)
        os.makedirs(out_dir, exist_ok=True)
        frames = []
        for t in times:
            name = os.path.join(out_dir, f"frame_{int(t // 60):02d}m{t % 60:04.1f}s.jpg")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(t), "-i", video,
                            "-frames:v", "1", "-vf", "scale='min(1280,iw)':-2", "-q:v", "4",
                            name], capture_output=True, timeout=120)
            if os.path.exists(name):
                frames.append({"time": t, "path": name})
        return frames
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ---------- assembling ----------

def platform_of(info):
    name = info.get("extractor_key") or info.get("extractor") or "unknown"
    return re.sub(r"(?<=[a-z])(?=[A-Z])", " ", name.split(":")[0])


def build(url, args):
    cargs = cookie_args(args)
    info, n_entries = fetch_info(url, cargs)
    v = {
        "platform": platform_of(info),
        "id": info.get("id"),
        "url": info.get("webpage_url") or url,
        "title": info.get("title"),
        "uploader": info.get("channel") or info.get("uploader") or info.get("uploader_id"),
        "upload_date": info.get("upload_date"),
        "views": info.get("view_count"),
        "likes": info.get("like_count"),
        "duration_s": info.get("duration"),
        "description": info.get("description") or "",
        "chapters": [{"title": c.get("title"), "start": c.get("start_time")}
                     for c in info.get("chapters") or []],
        "entries": n_entries,
        "transcript": "",
        "transcript_source": None,
        "transcript_note": "",
        "frames": [],
        "frames_note": "",
    }
    if args.frames:
        out_dir = args.frames_dir or tempfile.mkdtemp(prefix=f"frames-{v['id'] or 'video'}-")
        try:
            v["frames"] = extract_frames(v["url"], cargs, args.frames, out_dir,
                                         args.scene_threshold)
        except (RuntimeError, subprocess.TimeoutExpired) as e:
            v["frames_note"] = f"(frames failed: {e})"
    t = captions_transcript(info)
    if t:
        v["transcript"], v["transcript_source"] = t, "captions"
        return v
    dur = info.get("duration")
    if args.no_transcribe:
        v["transcript_note"] = "(no captions; transcription skipped by --no-transcribe)"
    elif dur and dur > args.max_minutes * 60:
        v["transcript_note"] = (f"(no captions; video is {fmt_duration(dur)}, longer than "
                                f"--max-minutes {args.max_minutes}; raise it to transcribe)")
    else:
        try:
            text, lang, model = whisper_transcript(v["url"], cargs)
            if text:
                v["transcript"] = text
                v["transcript_source"] = f"faster-whisper:{model}"
                v["transcript_note"] = (f"[transcribed locally with faster-whisper {model}, "
                                        f"lang={lang}]")
            else:
                v["transcript_note"] = f"(no speech detected, lang={lang})"
        except AuthError as e:
            v["transcript_note"] = f"(audio download blocked: {e})"
        except RuntimeError as e:
            print(f"video-read: transcription failed: {e}", file=sys.stderr)
            if "faster-whisper not found" not in str(e):
                v["transcript_note"] = f"(no captions; transcription failed: {e})"
    if not v["transcript"] and not v["transcript_note"]:
        v["transcript_note"] = "(no captions; install faster-whisper to transcribe audio)"
    return v


def fmt_duration(sec):
    if not sec:
        return "unknown"
    h, rem = divmod(int(sec), 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def fmt_date(d):
    return f"{d[:4]}-{d[4:6]}-{d[6:]}" if d and len(d) == 8 else (d or "unknown")


def fmt_num(n):
    return f"{n:,}" if isinstance(n, int) else None


def render(v, max_chars):
    out = [f"# {v['title'] or '(untitled)'}", "",
           f"- Platform: {v['platform']}",
           f"- Uploader: {v['uploader'] or 'unknown'}",
           f"- Uploaded: {fmt_date(v['upload_date'])}"]
    if fmt_num(v["views"]):
        out.append(f"- Views: {fmt_num(v['views'])}")
    if fmt_num(v["likes"]):
        out.append(f"- Likes: {fmt_num(v['likes'])}")
    out += [f"- Duration: {fmt_duration(v['duration_s'])}", f"- URL: {v['url']}"]
    if v["entries"]:
        out.append(f"- Note: post has {v['entries']} entries; showing the first video")
    out.append("")
    if v["chapters"]:
        out += ["## Chapters", ""]
        for c in v["chapters"]:
            st = fmt_duration(c["start"]) if c["start"] is not None else ""
            out.append(f"- {st} {c['title']}".replace("-  ", "- "))
        out.append("")
    if v.get("frames") or v.get("frames_note"):
        out += ["## Frames", ""]
        if v.get("frames"):
            out.append("Key frames (scene changes plus even spacing). Read them with the "
                       "Read tool to see what the transcript can't say.")
            out.append("")
            out += [f"- {fmt_duration(f['time'])} {f['path']}" for f in v["frames"]]
        else:
            out.append(v["frames_note"])
        out.append("")
    out += ["## Description", "", v["description"].strip() or "(none)", "", "## Transcript", ""]
    t = v["transcript"]
    if v["transcript_source"] == "captions":
        out += ["[captions]", ""]
    elif v["transcript_note"] and t:
        out += [v["transcript_note"], ""]
    if not t:
        out.append(v["transcript_note"] or "(none available)")
    elif len(t) > max_chars:
        out += [t[:max_chars] + " ...", "",
                f"[transcript truncated: showing {max_chars} of {len(t)} chars; "
                "raise --max-chars to see more]"]
    else:
        out.append(t)
    return "\n".join(out) + "\n"


def normalize(s):
    s = s.strip()
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", s):
        return f"https://www.youtube.com/watch?v={s}"
    if "//" not in s:
        s = "https://" + s
    return s if urllib.parse.urlparse(s).hostname else None


def main():
    ap = argparse.ArgumentParser(
        description="Print a social video's info, description and transcript as markdown.")
    ap.add_argument("video", metavar="URL_OR_ID",
                    help="any URL yt-dlp supports, or a bare 11-char YouTube id")
    ap.add_argument("--max-chars", type=int, default=60000,
                    help="truncate the transcript to this many chars (default 60000)")
    ap.add_argument("--max-minutes", type=float, default=20,
                    help="only transcribe audio for videos up to this long (default 20)")
    ap.add_argument("--no-transcribe", action="store_true",
                    help="use captions only; never download audio or run whisper")
    ap.add_argument("--cookies", metavar="FILE",
                    help="Netscape cookies.txt for yt-dlp (or env VIDEO_READ_COOKIES)")
    ap.add_argument("--cookies-from-browser", metavar="NAME",
                    help="load cookies from a browser, e.g. firefox or chrome")
    ap.add_argument("--frames", type=int, nargs="?", const=16, default=0, metavar="N",
                    help="also save up to N key frames (default 16) for on-screen steps")
    ap.add_argument("--frames-dir", metavar="DIR",
                    help="where to save frames (default: a new dir in the temp folder)")
    ap.add_argument("--scene-threshold", type=float, default=0.3,
                    help="scene-change sensitivity for frames, 0-1 (default 0.3)")
    ap.add_argument("--json", action="store_true", help="print the raw video dict as JSON")
    args = ap.parse_args()

    url = normalize(args.video)
    if not url:
        print(f"video-read: not a URL or video id: {args.video!r}", file=sys.stderr)
        return 2
    try:
        v = build(url, args)
    except RuntimeError as e:
        print(f"video-read: {url}: {e}", file=sys.stderr)
        return 1
    if args.json:
        print(json.dumps(v, indent=2, ensure_ascii=False))
    else:
        sys.stdout.write(render(v, args.max_chars))
    return 0


if __name__ == "__main__":
    sys.exit(main())
