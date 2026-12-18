# yt-search

Search YouTube and print a markdown table with title, channel, views, duration and URL. Shorts are dropped.

```
python3 ~/.cache/toolbox/yt-search/yt_search.py "best mechanical keyboards" -n 10
python3 ~/.cache/toolbox/yt-search/yt_search.py "voge ds525x review" --sort date
python3 ~/.cache/toolbox/yt-search/yt_search.py "best webcams" --json
```

Sorts:
- `mix` (default): relevance and most viewed this year, interleaved and deduped.
- `relevance`, `popular` (most viewed this year), `popular-all` (most viewed ever), `date` (newest first). YouTube sometimes ignores `date`.

The upload date shows `-` because search results don't carry it. Read a video's transcript with `video-read`.

Needs `yt-dlp` on PATH. Stdlib Python otherwise.
