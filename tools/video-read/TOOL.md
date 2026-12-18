# video-read

Read a video someone shared without watching it. Works on YouTube, Facebook (reels, watch and share links), Instagram reels and posts, TikTok, X, and anything else yt-dlp supports.

It prints platform, title, uploader, date, views, likes, duration, chapters, the full description or caption text, a transcript and, with `--frames`, key frames from the video.

```
python3 ~/.cache/toolbox/video-read/video_read.py https://www.facebook.com/reel/1926616774418197/
python3 ~/.cache/toolbox/video-read/video_read.py https://www.instagram.com/reel/Dd1gQBsCWE8/
python3 ~/.cache/toolbox/video-read/video_read.py https://youtu.be/dQw4w9WgXcQ --no-transcribe
python3 ~/.cache/toolbox/video-read/video_read.py <url> --frames 20 --frames-dir /tmp/frames-x
python3 ~/.cache/toolbox/video-read/video_read.py <url> --json   # includes transcript_source, frames
```

How it gets the transcript:
1. Captions (English, then Spanish). YouTube almost always has them. This is instant.
2. If there are no captions (typical for Facebook and Instagram reels), it downloads the audio and transcribes it locally with faster-whisper `small` on the CPU. Reels take about 5 to 20 s. Videos over `--max-minutes` (default 20) are skipped. Change the model with `VIDEO_READ_WHISPER_MODEL`.
   faster-whisper is found in the current python or `~/.venvs/media` (the Personal node has it). Without it you get captions only.
3. A music-only reel reports "(no speech detected)". Its caption text is still in Description.

## Frames (`--frames [N]`)

For videos where the important part is on screen and not spoken (UI clicks, code, settings, a hands-on technique, a name or link only shown). It downloads the video at up to 720p, finds scene changes with ffmpeg (`--scene-threshold`, default 0.3), drops changes too close together, keeps up to N frames (default 16), and pads long static stretches with evenly spaced frames. It saves JPEGs (up to 1280 px wide) named by timestamp and lists them under "## Frames" with their times. Look at them with the Read tool (images). A 3-minute video takes about 10 s. Frames go to `--frames-dir`, or else to a new temp dir. Delete them when done.

Reels often say "this prompt/skill/repo" without naming it. Use frames there: the name is usually on screen.

## Learn a skill from a video

1. Run with `--frames 20` (or more for long tutorials) and read the transcript.
2. Read the frames, especially those near the steps in the transcript, to catch commands, settings and UI paths that are only shown.
3. Write the process as numbered steps with exact commands and values. Mark anything you couldn't see clearly as unverified.
4. To keep it, turn it into a skill with the `writing-skills` or `skill-creator` skill, or into a Toolbox script with save_tool if it's runnable. Ask the user before installing a skill.

For login walls or rate limits (private Facebook posts, sometimes Instagram), use `--cookies cookies.txt`, `--cookies-from-browser firefox`, or `VIDEO_READ_COOKIES`.

Needs `yt-dlp` on PATH. `ffmpeg`/`ffprobe` are needed for frames and recommended otherwise.
