# yt-investigate (Personal node only)

Product research built on YouTube reviews. The script refuses to run on any host except `Personal` (exit 2). On other nodes, use `yt-search` and `video-read` instead. `video-read` also handles Facebook and Instagram videos.

Data is in `~/.local/share/yt-research`. Each video is cached once in `videos/<id>.json`. Similar searches are grouped into one topic in `topics/<slug>/` (notes.md = verified notes, videos.md = index, corpus.md = everything in one file you can grep).

```
Y=~/.cache/toolbox/yt-investigate/yt_investigate.py
python3 $Y topics
python3 $Y search "best mechanical keyboards" -n 30   # ~30-60s; groups into a matching topic
python3 $Y search "aula f75 long term" --topic best-keyboards
python3 $Y show keyboards
python3 $Y note best-keyboards "2026-11-15 Aula F75 on amazon.com: 312.000 COP, ships to CO"
python3 $Y refresh best-keyboards
```

## How to investigate
1. Run `research_search` first, in case this was already researched. Then find or create the YouTube topic and read notes.md.
2. Answer from notes and videos, citing the video title and channel. When coverage is thin, `search` more queries into the same topic.
3. Verify live facts (prices, stock, specs) with web_search, web_fetch or market_search. The user shops in their local market.
4. Compare alternatives, not just the winner. List every option you considered, including rejected and used ones, and say why each lost.

## Save the result to Research (always)
Call `research_add` at the end. The user reads these on the Research page, so make them rich, not a summary:
- `answer` (1-2 sentences), `summary` (one line), `pick` (with price, date, source URL), `prices` (every price you found, with date and URL), `findings` (agreed, disagreed, red flags), `sources` (real URLs), `not_verified`.
- `report_md`: verdict first. The **first table** is the main comparison and ends with a `Confidence` column (high, med or low). Then add **more tables**: full specs/metrics, listings found, cost breakdown, test scores, whatever the research produced.
- Add **2-4 charts** as fenced `chart` blocks with JSON:

```chart
{"type":"hbar","title":"New price (COP millions)","unit":"M COP","x":["Voge DS525X","Himalayan 450"],"series":[{"name":"Price","values":[31.99,27]}]}
```
  `type` is `bar`, `hbar` (best for rankings and long labels) or `line` (ordered x). Multiple series are allowed; use `null` for missing values. Good charts: price per option, value per peso, scores per option, speed per option.
- Then add Method, Risks, Open questions and Next steps.
- Mark estimates as estimates. Never invent numbers or URLs.

Also keep `note` for facts worth reusing in the YouTube topic.
