import type { Tool, ToolInput, ToolPlatform, ToolSummary } from "@/types";

// ?mock=1 stand-in for the hub's toolbox (GET/POST /api/tools, GET/PATCH/DELETE /api/tools/:name,
// GET /api/tools/:name/files/:file). Chat ids match the sessions in mock.ts so links resolve.

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const chats = {
  retry: { chat_id: "s1", title: "Fix flaky retry test" },
  pr: { chat_id: "s2", title: "Review PR 482" },
  build: { chat_id: "s3", title: "Explain build setup" },
  feed: { chat_id: "s-run", title: "Refactor feed loader" },
  shopify: { chat_id: "s-codex", title: "MP-1223: Shopify inventory reconciliation" },
  sleep: { chat_id: "s-sleep", title: "Sleeping chat" },
};
type Chat = (typeof chats)[keyof typeof chats];
const by = (chat: Chat, at: number) => ({ chat_id: chat.chat_id, title: chat.title, at: ago(at) });
const ver = (version: number, note: string, detail: string, chat: Chat, at: number) => ({
  version,
  note,
  detail,
  chat_id: chat.chat_id,
  chat_title: chat.title,
  at: ago(at),
});

type Seed = Tool & { contents: Record<string, string> };
const size = (text: string) => new TextEncoder().encode(text).length;
const seed = (
  base: Omit<Tool, "files" | "updated_by" | "updated_at" | "version">,
  contents: Record<string, string>,
): Seed => {
  const latest = base.versions[0];
  return {
    ...base,
    version: latest.version,
    updated_at: latest.at,
    updated_by: { chat_id: latest.chat_id, title: latest.chat_title },
    files: Object.entries(contents).map(([name, text]) => ({ name, size: size(text) })),
    contents,
  };
};

const tools: Seed[] = [
  seed(
    {
      name: "shot",
      summary: "Headless Chromium screenshots at phone and tablet widths",
      scope: "shared",
      project_id: "",
      platforms: ["linux", "macos"],
      uses_30d: 48,
      run: "shot http://localhost:5291/?mock=1 --widths 390,820 --out ~/shots",
      tool_md:
        "# shot\n\nTake screenshots of a running page with headless Chromium, one per width.\n\n" +
        "## Run\n\n```sh\nshot <url> [--widths 390,820] [--out DIR] [--full]\n```\n\n" +
        "- Default widths are 390 (phone) and 820 (tablet), pixel ratio 2.\n" +
        "- `--full` captures the whole scroll height instead of the viewport.\n" +
        "- Files are named `<host>-<width>.png`.\n\n" +
        "## Example\n\n```sh\nshot http://localhost:5291/?mock=1 --widths 360,390,412\n```\n\n" +
        "Needs Playwright's Chromium; the script installs it on first use.\n",
      versions: [
        ver(
          4,
          "Smaller tap dot, gentler zoom",
          "The --tap flag now draws a 10px dot instead of 18px, and --zoom eases in over 400ms. Nothing else changed.",
          chats.retry,
          2 * DAY,
        ),
        ver(
          3,
          "Add --full for whole-page captures",
          "Scrolls to the bottom first so lazy content loads, then captures full height.",
          chats.build,
          9 * DAY,
        ),
        ver(
          2,
          "Run on macOS",
          "Looks for Chromium in the Playwright cache on both platforms.",
          chats.feed,
          21 * DAY,
        ),
        ver(1, "First version", "Phone and tablet widths, fixed viewport.", chats.retry, 40 * DAY),
      ],
      used_by: [by(chats.retry, 2 * DAY), by(chats.build, 4 * DAY), by(chats.feed, 6 * DAY)],
    },
    {
      "shot.mjs":
        'import { chromium } from "playwright";\n\nconst [url, ...rest] = process.argv.slice(2);\nconst widths = (flag("--widths") ?? "390,820").split(",").map(Number);\nconst browser = await chromium.launch();\nfor (const width of widths) {\n  const page = await browser.newPage({ viewport: { width, height: 844 }, deviceScaleFactor: 2 });\n  await page.goto(url);\n  await page.screenshot({ path: `${out()}/${new URL(url).hostname}-${width}.png`, fullPage: rest.includes("--full") });\n}\nawait browser.close();\n',
      "install-chromium.sh": "#!/bin/sh\nset -e\nnpx playwright install chromium\n",
    },
  ),
  seed(
    {
      name: "demo-video",
      summary: "Record a web app and render a polished demo clip",
      scope: "shared",
      project_id: "",
      platforms: ["linux"],
      uses_30d: 7,
      run: "demo-video --url http://localhost:5291/?mock=1 --script steps.json --out demo.mp4",
      tool_md:
        "# demo-video\n\nRecords a scripted walk through a web app, then renders it inside a phone frame on a soft gradient with timed zooms.\n\n" +
        "## Run\n\n```sh\ndemo-video --url URL --script steps.json --out demo.mp4 [--frame phone|browser]\n```\n\n" +
        '`steps.json` is a list of `{ "tap": "selector" }`, `{ "type": "text" }` and `{ "wait": ms }` steps.\n\n' +
        "Needs ffmpeg and Chromium.\n",
      versions: [
        ver(
          3,
          "Browser-window frame option",
          "Adds --frame browser for desktop recordings, with a title bar and traffic lights.",
          chats.pr,
          12 * DAY,
        ),
        ver(
          2,
          "Timed zooms follow the tapped element",
          "Zoom target is the element's box, not a fixed point.",
          chats.pr,
          25 * DAY,
        ),
        ver(1, "First version", "Record, frame, export mp4.", chats.pr, 33 * DAY),
      ],
      used_by: [by(chats.pr, 12 * DAY), by(chats.shopify, 18 * DAY)],
    },
    {
      "demo-video.py":
        '#!/usr/bin/env python3\n"""Record steps with Playwright, then frame and zoom with ffmpeg."""\nimport argparse, json, subprocess\n\nparser = argparse.ArgumentParser()\nparser.add_argument("--url", required=True)\nparser.add_argument("--script", required=True)\nparser.add_argument("--out", default="demo.mp4")\nparser.add_argument("--frame", default="phone")\nargs = parser.parse_args()\nsteps = json.load(open(args.script))\nprint(f"recording {len(steps)} steps from {args.url}")\n',
      "frame-phone.svg":
        '<svg xmlns="http://www.w3.org/2000/svg" width="430" height="900"></svg>\n',
    },
  ),
  seed(
    {
      name: "reel-fetch",
      summary: "Download a Facebook or Instagram reel and transcribe it",
      scope: "shared",
      project_id: "",
      platforms: ["linux", "macos"],
      uses_30d: 19,
      run: "reel-fetch https://www.instagram.com/reel/XXXXXXXX/ --out ~/reels",
      tool_md:
        "# reel-fetch\n\nDownloads a reel with yt-dlp, extracts the audio and transcribes it with the local Whisper endpoint.\n\n" +
        "## Run\n\n```sh\nreel-fetch URL [--out DIR] [--no-transcript]\n```\n\n" +
        "Writes `<id>.mp4`, `<id>.txt` and prints the transcript. Private reels need `--cookies FILE`.\n",
      versions: [
        ver(
          3,
          "Fall back to cookies for private reels",
          "Accepts --cookies and retries once when the first request is rejected.",
          chats.feed,
          5 * DAY,
        ),
        ver(
          2,
          "Print the transcript",
          "Also prints it, not only writes the file.",
          chats.feed,
          14 * DAY,
        ),
        ver(1, "First version", "Download and transcribe.", chats.build, 30 * DAY),
      ],
      used_by: [by(chats.feed, 5 * DAY), by(chats.build, 11 * DAY)],
    },
    {
      "reel-fetch.sh":
        '#!/bin/sh\nset -e\nurl="$1"; out="${2:-.}"\nyt-dlp -o "$out/%(id)s.%(ext)s" "$url"\nffmpeg -i "$out/"*.mp4 -vn -ar 16000 "$out/audio.wav"\ncurl -s -F file=@"$out/audio.wav" "$WHISPER_URL" > "$out/transcript.json"\n',
      "transcribe.py":
        '"""Turns the Whisper JSON into plain text."""\nimport json, sys\n\nprint(json.load(open(sys.argv[1]))["text"])\n',
    },
  ),
  seed(
    {
      name: "marketplace-search",
      summary: "Paced Facebook Marketplace search for a city and nearby towns",
      scope: "shared",
      project_id: "",
      platforms: ["linux"],
      uses_30d: 11,
      run: "marketplace-search 'rtx 4090' --radius 50 --max-price 6000000",
      tool_md:
        "# marketplace-search\n\nSearches Marketplace around a city and nearby towns with human-like pauses so the account is not flagged.\n\n" +
        "## Run\n\n```sh\nmarketplace-search QUERY [--radius KM] [--max-price AMOUNT] [--json]\n```\n\n" +
        "Waits 4 to 9 seconds between page loads. Never run two searches at once.\n",
      versions: [
        ver(
          2,
          "Add nearby towns, 50 km default",
          "Search area widened to match the saved default.",
          chats.build,
          16 * DAY,
        ),
        ver(1, "First version", "Single city only.", chats.build, 28 * DAY),
      ],
      used_by: [by(chats.build, 16 * DAY)],
    },
    {
      "search.mjs":
        'import { chromium } from "playwright";\n\nconst pause = () => new Promise((done) => setTimeout(done, 4000 + Math.random() * 5000));\nawait pause();\n',
    },
  ),
  seed(
    {
      name: "local-ai-speed",
      summary: "Benchmark a local model's tokens per second",
      scope: "shared",
      project_id: "",
      platforms: ["linux"],
      uses_30d: 3,
      run: "local-ai-speed --model qwen3-coder-30b --runs 3",
      tool_md:
        "# local-ai-speed\n\nSends a fixed 400-token prompt to the local llama.cpp server and reports load time, prompt tokens/s and generation tokens/s.\n\n" +
        "```sh\nlocal-ai-speed --model NAME [--runs N] [--url http://127.0.0.1:8080]\n```\n\nLoads the model for the run only and unloads it after.\n",
      versions: [ver(1, "First version", "Single run, prints a table.", chats.sleep, 22 * DAY)],
      used_by: [by(chats.sleep, 22 * DAY)],
    },
    {
      "bench.py":
        "import time, requests\n\nstart = time.time()\n# POST /completion, read timings from the response\n",
    },
  ),
  seed(
    {
      name: "pdf-pages",
      summary: "Split, merge and extract PDF pages",
      scope: "shared",
      project_id: "",
      platforms: ["linux", "macos"],
      uses_30d: 14,
      run: "pdf-pages extract invoice.pdf 2-4 --out pages.pdf",
      tool_md:
        "# pdf-pages\n\n```sh\npdf-pages split FILE            # one file per page\npdf-pages merge A.pdf B.pdf     # in order\npdf-pages extract FILE 2-4,7    # page ranges\n```\n\nPure Python (pypdf), no system packages.\n",
      versions: [
        ver(
          2,
          "Accept ranges like 2-4,7",
          "Extract takes comma separated ranges.",
          chats.pr,
          8 * DAY,
        ),
        ver(1, "First version", "Split and merge.", chats.pr, 35 * DAY),
      ],
      used_by: [by(chats.pr, 8 * DAY), by(chats.retry, 20 * DAY)],
    },
    {
      "pdf_pages.py":
        "from pypdf import PdfReader, PdfWriter\n\n\ndef extract(path, ranges):\n    reader = PdfReader(path)\n    writer = PdfWriter()\n    return writer\n",
    },
  ),
  seed(
    {
      name: "beta-ledger-check",
      summary: "Check the day's ledger export against the bank file",
      scope: "project",
      project_id: "p2",
      platforms: ["linux"],
      uses_30d: 22,
      run: "beta-ledger-check ledger-2026-11-14.csv bank-2026-11-14.csv",
      tool_md:
        "# beta-ledger-check\n\nMatches every ledger line to a bank line by amount, date (plus or minus one day) and reference. Prints what is left over on each side.\n\n" +
        "```sh\nbeta-ledger-check LEDGER.csv BANK.csv [--tolerance 0.01]\n```\n\n" +
        "Exit code 0 when everything matches, 1 when anything is left over.\n",
      versions: [
        ver(
          4,
          "Match split payments",
          "One bank line can now settle several ledger lines when the sum matches.",
          chats.feed,
          1 * DAY,
        ),
        ver(3, "Ignore bank fees line", "Skips the daily fee row.", chats.feed, 7 * DAY),
        ver(
          2,
          "Plus or minus one day",
          "Bank dates lag by a day over weekends.",
          chats.build,
          15 * DAY,
        ),
        ver(1, "First version", "Exact matches only.", chats.build, 26 * DAY),
      ],
      used_by: [by(chats.feed, 1 * DAY), by(chats.build, 3 * DAY)],
    },
    {
      "ledger_check.py":
        "import csv, sys\n\n\ndef load(path):\n    with open(path) as handle:\n        return list(csv.DictReader(handle))\n\n\nledger, bank = load(sys.argv[1]), load(sys.argv[2])\n",
      "matching.py":
        "def match(ledger, bank, tolerance=0.01):\n    left_over = []\n    return left_over\n",
    },
  ),
  seed(
    {
      name: "beta-release-notes",
      summary: "Draft release notes from merged PRs since the last tag",
      scope: "project",
      project_id: "p2",
      platforms: ["linux", "macos"],
      uses_30d: 5,
      run: "beta-release-notes --since v2.14.0",
      tool_md:
        "# beta-release-notes\n\nLists merged PRs since a tag, groups them by label (Features, Fixes, Internal) and writes `RELEASE_NOTES.md` in the house style.\n\n" +
        "```sh\nbeta-release-notes --since TAG [--out FILE]\n```\n\nNeeds `gh` logged in.\n",
      versions: [
        ver(2, "Group by label", "Features, Fixes and Internal sections.", chats.feed, 10 * DAY),
        ver(1, "First version", "Flat list of PR titles.", chats.feed, 24 * DAY),
      ],
      used_by: [by(chats.feed, 10 * DAY)],
    },
    {
      "notes.sh":
        '#!/bin/sh\ngh pr list --state merged --search "merged:>$(git log -1 --format=%cs "$1")" --json title,labels\n',
    },
  ),
  seed(
    {
      name: "shopify-stock-diff",
      summary: "Compare Shopify inventory levels with the warehouse sheet",
      scope: "project",
      project_id: "p-win",
      platforms: ["linux"],
      uses_30d: 9,
      run: "shopify-stock-diff --sheet warehouse.xlsx --location main",
      tool_md:
        "# shopify-stock-diff\n\nPulls inventory levels for one Shopify location and diffs them with the warehouse sheet by SKU.\n\n" +
        "```sh\nshopify-stock-diff --sheet FILE --location NAME [--csv]\n```\n\nReads the token from `SHOPIFY_TOKEN`. Read-only: it never changes stock.\n",
      versions: [
        ver(
          2,
          "Read-only guard",
          "Refuses to run with a write-scoped token.",
          chats.shopify,
          4 * DAY,
        ),
        ver(1, "First version", "SKU diff table.", chats.shopify, 13 * DAY),
      ],
      used_by: [by(chats.shopify, 4 * DAY)],
    },
    { "stock_diff.py": "import os\n\ntoken = os.environ['SHOPIFY_TOKEN']\n" },
  ),
];

const strip = ({ contents: _contents, ...rest }: Seed): Tool => structuredClone(rest);
const summaryOf = (item: Seed): ToolSummary => {
  const {
    tool_md: _a,
    run: _b,
    files: _c,
    versions: _d,
    used_by: _e,
    contents: _f,
    ...rest
  } = item;
  return structuredClone(rest);
};
const find = (name: string) => {
  const item = tools.find((tool) => tool.name === name);
  if (!item) throw new Error(`No tool named ${name}`);
  return item;
};

export const mockToolsApi = {
  tools: async (project?: string): Promise<ToolSummary[]> =>
    tools
      .filter((tool) => !project || tool.scope === "shared" || tool.project_id === project)
      .map(summaryOf),
  tool: async (name: string): Promise<Tool> => strip(find(name)),
  toolFile: async (name: string, file: string) => ({ content: find(name).contents[file] ?? "" }),
  createTool: async (value: ToolInput): Promise<Tool> => {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value.name))
      throw new Error("Names are lowercase words joined by hyphens");
    if (tools.some((tool) => tool.name === value.name))
      throw new Error(`A tool named ${value.name} already exists`);
    const at = new Date().toISOString();
    const item: Seed = {
      ...value,
      project_id: value.scope === "shared" ? "" : value.project_id,
      version: 1,
      uses_30d: 0,
      updated_at: at,
      updated_by: { chat_id: "", title: "You" },
      run: value.name,
      files: [],
      versions: [
        { version: 1, note: "Created by hand", detail: "", chat_id: "", chat_title: "You", at },
      ],
      used_by: [],
      contents: {},
    };
    tools.unshift(item);
    return strip(item);
  },
  updateTool: async (name: string, partial: Partial<Omit<ToolInput, "name">>): Promise<Tool> => {
    const item = find(name);
    const platforms: ToolPlatform[] = partial.platforms ?? item.platforms;
    Object.assign(item, partial, { platforms });
    if (item.scope === "shared") item.project_id = "";
    return strip(item);
  },
  deleteTool: async (name: string) => {
    tools.splice(tools.indexOf(find(name)), 1);
  },
};
