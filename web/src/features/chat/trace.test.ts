import { describe, expect, it } from "vitest";
import type { StoredEvent } from "@/types";
import { buildBlocks } from "./trace";
import { ATTACHED_FILES_NOTE, userText } from "./userMessages";
import { relPath } from "./traceUtil";
import { summarizeTool } from "./toolSummary";
import { type Block, type ToolCall } from "@/types/trace";

const ev = (event: any, seq = 0): StoredEvent => ({ seq, event });
const frames = import.meta.glob("../api/fixtures/real-*.json", {
  eager: true,
  import: "default",
}) as Record<string, any[]>;
const real = Object.entries(frames);

describe("real transcripts", () => {
  it.skipIf(real.length === 0).each(real)("%s parses without throwing", (_path, fr) => {
    const blocksItem = buildBlocks(fr.map((value) => ({ seq: value.seq, event: value.event })));
    expect(blocksItem.blocks.length).toBeGreaterThan(0);
    expect(blocksItem.blocks.some((block) => block.kind === "user")).toBe(true);
    expect(blocksItem.blocks.filter((block) => block.kind === "init")).toHaveLength(0);
    expect(blocksItem.header.cwd).toBeTruthy();
    expect(blocksItem.blocks.filter((block) => block.kind === "raw")).toHaveLength(0);
    for (const block of blocksItem.blocks)
      if (block.kind === "thinking") expect(block.text.trim()).not.toBe("");
    expect(blocksItem.warning).toBeUndefined();
  });

  it.skipIf(real.length === 0)(
    "pairs tool results with tool calls (string content, caller field)",
    () => {
      const tools = real.flatMap(([, fr]) =>
        buildBlocks(fr.map((value) => ({ seq: value.seq, event: value.event }))).blocks.filter(
          (block): block is ToolCall => block.kind === "tool",
        ),
      );
      expect(tools.length).toBeGreaterThan(0);
      for (const toolCall of tools) expect(toolCall.result).toBeDefined();
    },
  );
});

describe("defensive parsing", () => {
  const junk = [
    null,
    1,
    "x",
    [],
    {},
    { type: null },
    { type: "assistant" },
    { type: "assistant", message: null },
    {
      type: "assistant",
      message: {
        content: [
          null,
          3,
          { type: "tool_use" },
          { type: "tool_use", input: null, name: null },
          { type: "thinking" },
          { type: "weird" },
        ],
      },
    },
    {
      type: "user",
      message: {
        content: [
          { type: "tool_result" },
          { type: "tool_result", tool_use_id: null, content: null },
          null,
        ],
      },
    },
    { type: "result", usage: null, total_cost_usd: "NaN" },
    { type: "permission_request" },
    { type: "permission_response", request_id: 7 },
    { type: "rate_limit_event" },
    { type: "system" },
    { type: "system", subtype: "init", model: 5 },
    { type: "brand_new_event", a: 1 },
  ];

  it("never throws on malformed events", () => {
    expect(() => buildBlocks(junk.map((value) => ev(value)))).not.toThrow();
    expect(() => buildBlocks(null as any)).not.toThrow();
    expect(() => buildBlocks([null as any, { seq: 1 } as any])).not.toThrow();
  });

  it("shows unknown events as raw rows", () => {
    const { blocks } = buildBlocks([ev({ type: "brand_new_event", a: 1 })]);
    expect(blocks).toEqual([
      { kind: "raw", label: "brand_new_event", json: expect.stringContaining("brand_new_event") },
    ]);
  });

  it("turns background task events into short notes", () => {
    const sys = (subtype: string, extra: object = {}) =>
      ev({ type: "system", subtype, task_id: "t1", ...extra });
    const { blocks } = buildBlocks([
      sys("task_started", { description: "Run tests" }),
      sys("task_progress", { description: "Run tests" }),
      sys("task_updated"),
      sys("background_tasks_changed"),
      sys("task_notification", { status: "completed", summary: "All green" }),
    ]);
    expect(blocks).toEqual([
      { kind: "note", icon: "agent", text: "Background task started", detail: "Run tests" },
      { kind: "note", icon: "agent", text: "Background task finished", detail: "All green" },
    ]);
  });

  it("summarizes any tool input", () => {
    expect(summarizeTool({ name: "TaskUpdate", input: { taskId: "3", status: "completed" } })).toBe(
      "taskId=3 status=completed",
    );
    expect(
      summarizeTool({ name: "TaskCreate", input: { subject: "Write tests", description: "x" } }),
    ).toBe("Write tests");
    expect(summarizeTool({ name: "X", input: null as any })).toBe("");
  });
});

describe("init / header", () => {
  const init = (model: string, cwd = "/a") =>
    ev({ type: "system", subtype: "init", model, cwd, permissionMode: "default" });
  it("emits an inline init only when model or cwd changes", () => {
    const { blocks, header } = buildBlocks([
      init("m1"),
      init("m1"),
      init("m1", "/b"),
      init("m2", "/b"),
    ]);
    expect(header).toMatchObject({ model: "m2", cwd: "/b" });
    expect(blocks.filter((block) => block.kind === "init")).toEqual([
      { kind: "init", model: "m1", cwd: "/b", permissionMode: "default" },
      { kind: "init", model: "m2", cwd: "/b", permissionMode: "default" },
    ]);
  });
});

describe("rate limit", () => {
  const rl = (status: string) =>
    ev({ type: "rate_limit_event", rate_limit_info: { status, rateLimitType: "five_hour" } });
  it("warns only when not allowed, and clears afterwards", () => {
    expect(buildBlocks([rl("allowed")]).warning).toBeUndefined();
    expect(buildBlocks([rl("allowed"), rl("rejected")]).warning).toEqual({
      status: "rejected",
      window: "five_hour",
      resetsAt: undefined,
    });
    expect(buildBlocks([rl("rejected"), rl("allowed")]).warning).toBeUndefined();
  });
});

describe("thinking", () => {
  it("hides empty, keeps non-empty", () => {
    const mk = (thinking: string) =>
      ev({ type: "assistant", message: { content: [{ type: "thinking", thinking }] } });
    expect(buildBlocks([mk("")]).blocks).toHaveLength(0);
    expect(buildBlocks([mk("hmm")]).blocks).toEqual([{ kind: "thinking", text: "hmm" }]);
  });
});

describe("subagents", () => {
  it("nests events under their parent_tool_use_id", () => {
    const { blocks } = buildBlocks([
      ev({
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", id: "T1", name: "Task", input: { description: "d", prompt: "p" } },
          ],
        },
      }),
      ev({
        type: "assistant",
        parent_tool_use_id: "T1",
        message: {
          content: [{ type: "tool_use", id: "T2", name: "Bash", input: { command: "ls" } }],
        },
      }),
      ev({
        type: "user",
        parent_tool_use_id: "T1",
        message: { content: [{ type: "tool_result", tool_use_id: "T2", content: "out" }] },
      }),
      ev({
        type: "user",
        message: {
          content: [
            { type: "tool_result", tool_use_id: "T1", content: [{ type: "text", text: "done" }] },
          ],
        },
      }),
    ]);
    expect(blocks).toHaveLength(1);
    const blocksItem = blocks[0] as ToolCall;
    expect(blocksItem.result?.text).toBe("done");
    expect((blocksItem.children[0] as ToolCall).result?.text).toBe("out");
  });
});

describe("permissions", () => {
  const req = ev({
    type: "permission_request",
    request_id: "r1",
    tool_name: "Edit",
    input: { file_path: "/x" },
  });
  it("tracks pending vs answered", () => {
    expect(buildBlocks([req]).pendingPermissions).toEqual(["r1"]);
    const blocksItem = buildBlocks([
      req,
      ev({ type: "permission_response", request_id: "r1", behavior: "deny", message: "no" }),
    ]);
    expect(blocksItem.pendingPermissions).toEqual([]);
    const currentBlocks = blocksItem.blocks[0] as Extract<Block, { kind: "permission" }>;
    expect(currentBlocks.response).toEqual({ behavior: "deny", message: "no" });
  });

  const toolUse = (id: string) =>
    ev({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id,
            name: "Edit",
            input: { file_path: "/x", old_string: "a", new_string: "b" },
          },
        ],
      },
    });
  const reqFor = (toolUseId?: string) =>
    ev({
      type: "permission_request",
      request_id: "r1",
      tool_name: "Edit",
      tool_use_id: toolUseId,
      input: { file_path: "/x" },
    });

  it("merges a request into the matching tool card", () => {
    const blocksItem = buildBlocks([toolUse("tu1"), reqFor("tu1")]);
    expect(blocksItem.blocks.map((block) => block.kind)).toEqual(["tool"]);
    const call = blocksItem.blocks[0] as ToolCall;
    expect(call.permission?.requestId).toBe("r1");
    expect(blocksItem.pendingPermissions).toEqual(["r1"]);
    const done = buildBlocks([
      toolUse("tu1"),
      reqFor("tu1"),
      ev({ type: "permission_response", request_id: "r1", behavior: "allow" }),
    ]);
    expect((done.blocks[0] as ToolCall).permission?.response?.behavior).toBe("allow");
    expect(done.pendingPermissions).toEqual([]);
  });

  it("keeps a standalone card when there is no matching tool call", () => {
    for (const id of [undefined, "missing"]) {
      const blocksItem = buildBlocks([toolUse("tu1"), reqFor(id)]);
      expect(blocksItem.blocks.map((block) => block.kind)).toEqual(["tool", "permission"]);
      expect((blocksItem.blocks[0] as ToolCall).permission).toBeUndefined();
    }
  });
});

describe("relPath", () => {
  it("shortens paths inside cwd only", () => {
    expect(relPath("/a/b/c.go", "/a/b")).toBe("c.go");
    expect(relPath("/a/b/c.go", "/a/b/")).toBe("c.go");
    expect(relPath("/a/bc/c.go", "/a/b")).toBe("/a/bc/c.go");
    expect(relPath("/z/c.go", "/a/b")).toBe("/z/c.go");
    expect(relPath("/z/c.go")).toBe("/z/c.go");
    expect(summarizeTool({ name: "Write", input: { file_path: "/a/b/d/e.ts" } }, "/a/b")).toBe(
      "d/e.ts",
    );
  });
});

describe("user images", () => {
  it("renders stored and optimistic images on user blocks", () => {
    const ev = {
      seq: 1,
      event: {
        type: "user",
        message: {
          role: "user",
          content: [
            { type: "image", source: { type: "stored", id: "abc" } },
            { type: "text", text: "look" },
          ],
        },
      },
    };
    const blocksItem = buildBlocks([ev], [{ text: "next", images: ["blob:x"] }]);
    expect(blocksItem.blocks[0]).toMatchObject({
      kind: "user",
      text: "look",
      images: ["/api/images/abc"],
    });
    expect(blocksItem.blocks[1]).toMatchObject({
      kind: "user",
      text: "next",
      images: ["blob:x"],
      pending: true,
    });
  });
  it("shows image-only prompts", () => {
    const blocksItem = buildBlocks([
      {
        seq: 1,
        event: {
          type: "user",
          message: { content: [{ type: "image", source: { type: "stored", id: "z" } }] },
        },
      },
    ]);
    expect(blocksItem.blocks).toEqual([{ kind: "user", text: "", images: ["/api/images/z"] }]);
  });
});

describe("v2 events", () => {
  it("renders switchboard_context notes and the imported divider", () => {
    const blocksItem = buildBlocks([
      ev(
        {
          type: "system",
          subtype: "imported",
          cwd: "/w/sample-tracker-svc",
          git_branch: "MP-724-retention",
          timestamp: "2026-10-01T10:00:00Z",
        },
        1,
      ),
      ev(
        {
          type: "switchboard_context",
          notes: [
            { id: 3, author_title: "Shipment API", body_md: "Renamed `eta` to `eta_at`" },
            null,
          ],
        },
        2,
      ),
    ]);
    expect(blocksItem.blocks).toEqual([
      {
        kind: "imported",
        cwd: "/w/sample-tracker-svc",
        branch: "MP-724-retention",
        timestamp: "2026-10-01T10:00:00Z",
      },
      {
        kind: "context",
        notes: [{ id: 3, author_title: "Shipment API", body_md: "Renamed `eta` to `eta_at`" }],
      },
    ]);
  });
});

describe("notes from other tabs", () => {
  const notes = [{ id: 4, author_title: "User", body_md: "Deployed" }];
  const echo = (text: string, seq: number) =>
    ev({ type: "user", message: { role: "user", content: [{ type: "text", text }] } }, seq);
  it("hides the injected block and shows the notes under the message", () => {
    const blocksItem = buildBlocks([
      ev({ type: "switchboard_context", notes }, 1),
      echo(
        "<switchboard-context>\nNotes from other tabs:\nDeployed\n</switchboard-context>\n\ngo",
        2,
      ),
    ]);
    expect(blocksItem.blocks).toEqual([
      { kind: "user", text: "go" },
      { kind: "context", notes },
    ]);
    expect(
      userText({
        type: "user",
        message: { content: "<switchboard-context>\nx\n</switchboard-context>\n\ngo" },
      }),
    ).toBe("go");
  });
  it("shows injecting under a pending message sent with notes waiting", () => {
    const blocksItem = buildBlocks([], [{ text: "go", notes: 5 }]);
    expect(blocksItem.blocks).toEqual([
      { kind: "user", text: "go", pending: true, images: undefined, files: undefined },
      { kind: "context", notes: [], injecting: 5 },
    ]);
  });
});

it("renders a persisted MCP init warning while preserving the chat header", () => {
  const trace = buildBlocks([
    ev(
      {
        type: "system",
        subtype: "init",
        model: "claude",
        warning: { type: "stderr", text: "Warning: switchboard MCP server is failed" },
      },
      1,
    ),
  ]);
  expect(trace.header.model).toBe("claude");
  expect(trace.blocks).toContainEqual({
    kind: "plain",
    level: "stderr",
    text: "Warning: switchboard MCP server is failed",
  });
});

describe("hook events", () => {
  it("hides hook lifecycle noise but keeps failed hooks as a note", () => {
    const blocksItem = buildBlocks([
      ev({ type: "system", subtype: "hook_started", hook_name: "SessionStart" }, 1),
      ev(
        {
          type: "system",
          subtype: "hook_response",
          hook_name: "SessionStart",
          exit_code: 0,
          outcome: "success",
        },
        2,
      ),
      ev(
        {
          type: "system",
          subtype: "hook_response",
          hook_name: "PreToolUse",
          exit_code: 2,
          outcome: "error",
          stderr: "blocked by policy",
        },
        3,
      ),
    ]);
    expect(blocksItem.blocks.filter((block) => block.kind === "raw")).toHaveLength(0);
    expect(blocksItem.blocks).toEqual([
      expect.objectContaining({ kind: "note", text: expect.stringContaining("blocked by policy") }),
    ]);
  });
});

describe("stalls", () => {
  const stalled = ev(
    {
      type: "stalled",
      seconds: 300,
      waiting_on: ["Bash: find ~ -name x"],
      host: "mac",
      kill_after: 600,
    },
    2,
  );
  it("reports a stall with what it waits on, as a note and as live state", () => {
    const blocksItem = buildBlocks([ev({ type: "user", message: { content: "go" } }, 1), stalled]);
    expect(blocksItem.stall).toEqual({
      seconds: 300,
      waitingOn: ["Bash: find ~ -name x"],
      host: "mac",
      killAfter: 600,
    });
    expect(blocksItem.blocks).toContainEqual({
      kind: "note",
      icon: "stall",
      text: "No output for 5 min — waiting on Bash: find ~ -name x",
    });
  });
  it("clears when output resumes", () => {
    expect(
      buildBlocks([stalled, ev({ type: "stalled", resolved: true }, 3)]).stall,
    ).toBeUndefined();
    expect(buildBlocks([stalled, ev({ type: "result" }, 3)]).stall).toBeUndefined();
    expect(
      buildBlocks([stalled, ev({ type: "stalled", resolved: true }, 3)]).blocks.filter(
        (block) => block.kind === "raw",
      ),
    ).toHaveLength(0);
  });
});

describe("loop guard", () => {
  it("shows the steer and the stop as notes", () => {
    const { blocks } = buildBlocks([
      ev({ type: "loop", level: "steer", reason: "6 tool errors in a row" }, 1),
      ev({ type: "loop", level: "stopped", reason: "12 tool errors in a row" }, 2),
    ]);
    expect(blocks.map((block) => (block.kind === "note" ? block.text : ""))).toEqual([
      "Loop guard: 6 tool errors in a row",
      "Loop guard stopped the turn: 12 tool errors in a row",
    ]);
  });
});

describe("shared media", () => {
  const id = "a".repeat(64);
  it("renders stored screenshots and videos with their caption", () => {
    const blocksItem = buildBlocks([
      ev(
        {
          type: "switchboard_media",
          caption: "Login page",
          name: "shot.png",
          media: [
            { type: "image", source: { type: "stored", id, media_type: "image/png" } },
            { type: "video", source: { type: "stored", id, media_type: "video/mp4" } },
          ],
        },
        3,
      ),
    ]);
    expect(blocksItem.blocks).toEqual([
      {
        kind: "media",
        caption: "Login page",
        name: "shot.png",
        items: [
          { kind: "image", src: `/api/images/${id}`, mediaType: "image/png" },
          { kind: "video", src: `/api/images/${id}`, mediaType: "video/mp4" },
        ],
      },
    ]);
  });
  it("shows an STL file as a 3D model", () => {
    const { blocks } = buildBlocks([
      ev(
        {
          type: "switchboard_media",
          name: "part.STL",
          media: [
            { type: "file", name: "part.STL", size: 9, source: { type: "stored", id } },
            { type: "file", name: "a.txt", size: 1, source: { type: "stored", id } },
          ],
        },
        1,
      ),
    ]);
    const items = blocks[0]?.kind === "media" ? blocks[0].items.map((item) => item.kind) : [];
    expect(items).toEqual(["model", "file"]);
  });
  it("drops items it cannot show safely", () => {
    const blocksItem = buildBlocks([
      ev(
        {
          type: "switchboard_media",
          media: [
            { type: "image", source: { type: "stored", id: "../etc/passwd" } },
            { type: "script", source: { type: "stored", id } },
            null,
          ],
        },
        1,
      ),
    ]);
    expect(blocksItem.blocks).toEqual([
      { kind: "media", caption: undefined, name: undefined, items: [] },
    ]);
  });
});

describe("attached files", () => {
  const id = "a".repeat(64);
  const files = {
    type: "switchboard_files",
    files: [
      {
        name: "Q3 report.xlsx",
        id,
        media_type: "application/vnd.ms-excel",
        size: 2048,
        path: "/x/Q3 report.xlsx",
      },
    ],
  };
  const note = (text: string) =>
    `${text}\n\n${ATTACHED_FILES_NOTE}\n- /x/Q3 report.xlsx (application/vnd.ms-excel, 2 KB)`;
  it("shows files as chips on the message and hides the path list", () => {
    const blocksItem = buildBlocks([
      { seq: 1, event: files },
      {
        seq: 2,
        event: { type: "user", message: { content: [{ type: "text", text: note("sum it") }] } },
      },
    ] as StoredEvent[]);
    expect(blocksItem.blocks).toEqual([
      {
        kind: "user",
        text: "sum it",
        files: [
          {
            name: "Q3 report.xlsx",
            size: 2048,
            mediaType: "application/vnd.ms-excel",
            href: `/api/images/${id}?name=Q3%20report.xlsx`,
          },
        ],
      },
    ]);
  });
  it("matches the pending message and handles files alone", () => {
    expect(userText({ type: "user", message: { content: note("sum it") } })).toBe("sum it");
    const blocksItem = buildBlocks([
      { seq: 1, event: files },
      { seq: 2, event: { type: "user", message: { content: note("").trimStart() } } },
    ] as StoredEvent[]);
    expect(blocksItem.blocks).toMatchObject([
      { kind: "user", text: "", files: [{ name: "Q3 report.xlsx" }] },
    ]);
  });
});

describe("expired agent login", () => {
  const ev = (seq: number, event: { type: string; [text: string]: unknown }) => ({ seq, event });
  const ask = ev(1, {
    type: "user",
    message: { role: "user", content: "build the reconciliation job" },
  });
  const expired = ev(2, {
    type: "auth_required",
    agent: "codex",
    host: "acme-pc",
    login: "codex logout && codex login",
    detail: "refresh token was already used",
  });
  it("asks to sign in once and notes the turn was paused", () => {
    const blocksItem = buildBlocks([ask, expired]);
    expect(blocksItem.signIn).toEqual({
      agent: "codex",
      host: "acme-pc",
      login: "codex logout && codex login",
      detail: "refresh token was already used",
    });
    expect(
      blocksItem.blocks.filter(
        (block) =>
          block.kind === "note" &&
          block.text.includes("Codex needs you to sign in again on acme-pc"),
      ),
    ).toHaveLength(1);
  });
  it("clears once the agent answers again after signing in", () => {
    const blocks = buildBlocks([
      ask,
      expired,
      ev(3, { type: "user", message: { role: "user", content: "build the reconciliation job" } }),
      ev(4, {
        type: "assistant",
        message: { role: "assistant", content: [{ type: "text", text: "On it." }] },
      }),
    ]);
    expect(blocks.signIn).toBeUndefined();
  });
});

describe("interrupted turns", () => {
  const user = (text: string) => ev({ type: "user", message: { role: "user", content: text } });
  const result = (extra: any = {}) =>
    ev({ type: "result", subtype: "error_during_execution", is_error: true, ...extra });
  it("hides the interrupt marker and flags the result as stopped", () => {
    const { blocks } = buildBlocks([
      user("hi"),
      user("[Request interrupted by user]"),
      result({ duration_ms: 1000 }),
    ]);
    expect(blocks.filter((block) => block.kind === "user")).toHaveLength(1);
    const res = blocks.find((block) => block.kind === "result") as any;
    expect(res.stopped).toBe(true);
    expect(res.isError).toBe(false);
  });
  it("handles the tool-use variant in content parts", () => {
    const { blocks } = buildBlocks([
      ev({
        type: "user",
        message: {
          role: "user",
          content: [{ type: "text", text: "[Request interrupted by user for tool use]" }],
        },
      }),
      result(),
    ]);
    expect(blocks.some((block) => block.kind === "user")).toBe(false);
    expect((blocks.find((block) => block.kind === "result") as any).stopped).toBe(true);
  });
  it("keeps real failures red and does not leak the flag to the next turn", () => {
    const { blocks } = buildBlocks([
      user("[Request interrupted by user]"),
      result(),
      user("again"),
      result({ result: "API error" }),
    ]);
    const res = blocks.filter((block) => block.kind === "result") as any[];
    expect(res[0].stopped).toBe(true);
    expect(res[1].stopped).toBeUndefined();
    expect(res[1].isError).toBe(true);
  });
});

describe("usage limit turn", () => {
  it("shows the limit once and hides the backup's resend", () => {
    const msg = "You've hit your 5-hour limit · resets 4:40pm (UTC)";
    const { blocks } = buildBlocks([
      ev({ type: "user", message: { content: "Go" } }, 1),
      ev({ type: "assistant", message: { content: [{ type: "text", text: msg }] } }, 2),
      ev({ type: "result", is_error: true, result: msg, timestamp: Date.now() }, 3),
      ev(
        {
          type: "user",
          message: {
            content: `↪ Claude hit its usage limit (back 4:40 PM). Continuing on Codex.\n\nGo`,
          },
        },
        4,
      ),
    ]);
    expect(blocks.map((block) => block.kind)).toEqual(["user", "result"]);
    const result = blocks[1] as Extract<Block, { kind: "result" }>;
    expect(result.text).not.toContain("UTC");
  });
});

describe("live views", () => {
  const id = "a".repeat(64);
  const shared = (seq: number): StoredEvent =>
    ({
      seq,
      event: {
        type: "switchboard_media",
        caption: "Flights",
        media: [
          {
            type: "view",
            view: "flights",
            name: "flights.html",
            source: { type: "stored", id, media_type: "text/html" },
          },
        ],
      },
    }) as StoredEvent;
  it("numbers versions and marks only the newest as latest", () => {
    const { blocks } = buildBlocks([shared(1), shared(2)]);
    const items = blocks.flatMap((block) => (block.kind === "media" ? block.items : []));
    expect(items.map((item) => [item.version, item.latest])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(items[0].src).toBe(`/api/views/${id}`);
  });
});
