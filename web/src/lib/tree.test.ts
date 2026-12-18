import { describe, expect, it } from "vitest";
import type { Session, Terminal, Ticket, Workstream } from "@/types";
import { buildProjectTree, matchesFilter, shortAgo } from "@/lib/tree";

const NOW = Date.parse("2026-10-22T12:00:00Z");
const ago = (count: number) => new Date(NOW - count * 3600e3).toISOString();
let countItem = 0;
const callback = (partial: Partial<Session>): Session => ({
  id: `s${++countItem}`,
  project_id: "p",
  node_id: "n",
  agent: "claude",
  cwd: "/",
  title: `chat ${countItem}`,
  status: "sleeping",
  created_at: ago(1),
  updated_at: ago(1),
  ...partial,
});
const callbackItem = (id: string, name: string, sort: number): Workstream => ({
  id,
  project_id: "p",
  name,
  slug: id,
  color: "#fff",
  description: "",
  match_paths: [],
  keywords: [],
  sort,
});
const wss = [
  callbackItem("b", "Shipment", 1),
  callbackItem("a", "Sample", 0),
  { ...callbackItem("x", "Other project", 0), project_id: "q" },
];
const tickets = new Map<string, Ticket>([
  [
    "MP-724",
    {
      project_id: "p",
      key: "MP-724",
      summary: "Retention policy",
      status: "In Progress",
      workstream_id: "a",
    },
  ],
]);

describe("buildProjectTree", () => {
  const sessions = [
    callback({
      id: "t1",
      workstream_id: "a",
      ticket_keys: ["MP-724"],
      updated_at: ago(2),
      created_at: ago(2),
    }),
    callback({
      id: "t2",
      workstream_id: "a",
      ticket_keys: ["MP-724", "MP-1"],
      status: "running",
      updated_at: ago(1),
      created_at: ago(1),
    }),
    callback({ id: "n1", workstream_id: "a", ticket_keys: [] }),
    callback({ id: "u1", workstream_id: "" }),
    callback({ id: "u2", workstream_id: "gone" }),
    callback({ id: "old", workstream_id: "b", updated_at: ago(24 * 30) }),
    callback({ id: "arch", workstream_id: "b", archived: true }),
    callback({ id: "other", project_id: "q", workstream_id: "x" }),
  ];

  it(
    "groups sessions into workstream → primary ticket buckets, " +
      "ticketless chats directly under the workstream, the rest in Unsorted",
    () => {
      const projectTree = buildProjectTree("p", sessions, [], wss, {
        mode: "all",
        now: NOW,
        tickets,
      });
      expect(projectTree.flat).toBe(false);
      expect(projectTree.workstreams.map((workstream) => workstream.id)).toEqual(["a", "b"]);
      const workstreamsItem = projectTree.workstreams[0];
      expect(workstreamsItem.tickets.map((ticket) => ticket.key)).toEqual(["MP-724"]);
      expect(workstreamsItem.tickets[0].sessions.map((session) => session.id)).toEqual([
        "t2",
        "t1",
      ]);
      expect(workstreamsItem.tickets[0].ticket?.summary).toBe("Retention policy");
      expect(workstreamsItem.tickets[0].live).toBe(1);
      expect(workstreamsItem.sessions.map((session) => session.id)).toEqual(["n1"]);
      expect(workstreamsItem.count).toBe(3);
      expect(projectTree.unsorted.sessions.map((session) => session.id).sort()).toEqual([
        "u1",
        "u2",
      ]);
      expect(projectTree.workstreams[1].sessions.map((session) => session.id)).toEqual(["old"]);
      expect(projectTree.total).toBe(6);
    },
  );

  it("shows archived chats only when asked", () => {
    const projectTree = buildProjectTree("p", sessions, [], wss, {
      mode: "all",
      now: NOW,
      showArchived: true,
    });
    expect(projectTree.workstreams[1].sessions.map((session) => session.id)).toContain("arch");
  });

  it("recent and live modes hide empty workstreams; all mode keeps them", () => {
    const recent = buildProjectTree("p", sessions, [], wss, { mode: "recent", now: NOW });
    expect(recent.workstreams.map((workstream) => workstream.id)).toEqual(["a"]);
    expect(buildProjectTree("p", [], [], wss, { mode: "all", now: NOW }).workstreams).toHaveLength(
      2,
    );
    const live = buildProjectTree("p", sessions, [], wss, { mode: "live", now: NOW });
    expect(live.workstreams.map((workstream) => workstream.id)).toEqual(["a"]);
    expect(live.total).toBe(1);
    const pinned = buildProjectTree("p", sessions, [], wss, {
      mode: "live",
      now: NOW,
      pinned: (session) => session.id === "old",
    });
    expect(pinned.workstreams.map((workstream) => workstream.id)).toEqual(["a", "b"]);
  });

  it("filters by title, ticket key, ticket summary and analysis summary", () => {
    const xs = [
      callback({ id: "f1", title: "Fix scanner", workstream_id: "a" }),
      callback({ id: "f2", ticket_keys: ["MP-724"], workstream_id: "a" }),
      callback({ id: "f3", summary: "dedupe carrier events", workstream_id: "b" }),
    ];
    const ids = (text: string) => {
      const projectTree = buildProjectTree("p", xs, [], wss, { filter: text, now: NOW, tickets });
      return [
        ...projectTree.workstreams.flatMap((workstream) => [
          ...workstream.tickets.flatMap((ticket) => ticket.sessions),
          ...workstream.sessions,
        ]),
        ...projectTree.unsorted.sessions,
      ].map((session) => session.id);
    };
    expect(ids("scanner")).toEqual(["f1"]);
    expect(ids("mp-724")).toEqual(["f2"]);
    expect(ids("retention")).toEqual(["f2"]);
    expect(ids("carrier dedupe")).toEqual(["f3"]);
    expect(
      buildProjectTree("p", xs, [], wss, { filter: "scanner", now: NOW }).workstreams.map(
        (workstream) => workstream.id,
      ),
    ).toEqual(["a"]);
    expect(matchesFilter(xs[0], "", tickets)).toBe(true);
  });

  it("projects without workstreams render flat; terminals are listed open-first", () => {
    const terms: Terminal[] = [
      {
        id: "x",
        project_id: "p",
        node_id: "n",
        cwd: "/",
        title: "old",
        status: "exited",
        created_at: ago(1),
      },
      {
        id: "y",
        project_id: "p",
        node_id: "n",
        cwd: "/",
        title: "shell",
        status: "open",
        created_at: ago(5),
      },
    ];
    const projectTree = buildProjectTree("p", [callback({})], terms, [], { now: NOW });
    expect(projectTree.flat).toBe(true);
    expect(projectTree.unsorted.count).toBe(1);
    expect(projectTree.terminals.map((terminal) => terminal.id)).toEqual(["y", "x"]);
    expect(
      buildProjectTree("p", [], terms, [], { mode: "live", now: NOW }).terminals.map(
        (terminal) => terminal.id,
      ),
    ).toEqual(["y"]);
  });
});

describe("shortAgo", () => {
  it("is compact", () => {
    expect(shortAgo(NOW - 10e3, NOW)).toBe("now");
    expect(shortAgo(NOW - 5 * 60e3, NOW)).toBe("5m");
    expect(shortAgo(NOW - 3 * 3600e3, NOW)).toBe("3h");
    expect(shortAgo(NOW - 2 * 86400e3, NOW)).toBe("2d");
    expect(shortAgo(0, NOW)).toBe("");
  });
});

describe("continued chats", () => {
  const chain = [
    callback({ id: "root", created_at: ago(30), updated_at: ago(20), status: "idle" }),
    callback({ id: "kid", parent_id: "root", created_at: ago(20), updated_at: ago(10) }),
    callback({ id: "grand", parent_id: "kid", created_at: ago(10), updated_at: ago(1) }),
    callback({ id: "kid2", parent_id: "root", created_at: ago(15), updated_at: ago(12) }),
    callback({ id: "solo", updated_at: ago(2) }),
  ];
  const listed = (projectTree: ReturnType<typeof buildProjectTree>) =>
    projectTree.unsorted.sessions.map((session) => session.id);

  it("hangs children under the root, flattened, in creation order, numbered by depth", () => {
    const projectTree = buildProjectTree("p", chain, [], [], { mode: "all", now: NOW });
    expect(listed(projectTree).sort()).toEqual(["root", "solo"]);
    expect(projectTree.children.get("root")?.map((kid) => [kid.session.id, kid.part])).toEqual([
      ["kid", 2],
      ["kid2", 2],
      ["grand", 3],
    ]);
    expect(projectTree.children.has("kid")).toBe(false);
    expect(projectTree.unsorted.count).toBe(5);
  });

  it("never lists a child twice", () => {
    const projectTree = buildProjectTree("p", chain, [], [], { mode: "all", now: NOW });
    const seen = [
      ...listed(projectTree),
      ...[...projectTree.children.values()].flat().map((kid) => kid.session.id),
    ];
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toHaveLength(5);
  });

  it("shows a child normally when its parent is hidden by the filter", () => {
    const named = chain.map((session) =>
      session.id === "root" ? { ...session, title: "other" } : { ...session, title: "kid chat" },
    );
    const filtered = buildProjectTree("p", named, [], [], { filter: "kid", now: NOW });
    expect(listed(filtered)).toContain("kid");
    expect(listed(filtered)).not.toContain("root");
    expect(filtered.children.get("kid")?.map((kid) => kid.session.id)).toEqual(["grand"]);
  });

  it("survives a parent cycle", () => {
    const loop = [callback({ id: "a", parent_id: "b" }), callback({ id: "b", parent_id: "a" })];
    const projectTree = buildProjectTree("p", loop, [], [], { mode: "all", now: NOW });
    expect(listed(projectTree).length + [...projectTree.children.values()].flat().length).toBe(2);
  });
});
