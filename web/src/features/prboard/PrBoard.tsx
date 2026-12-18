import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import { api } from "@/api/client";
import type { BoardEdge, Check, BoardEvent, BoardNode, BoardSnapshot, StepStatus } from "./types";
import "./prboard.css";

const POLL_MS = 60_000;
const ONLY_MINE_KEY = "prboard.onlyMine";
const DISMISSED_KEY = "prboard.dismissed";
const LINKABLE = new Set(["build", "unit_tests", "pr_env_deploy", "smoke_tests"]);
const OFFLINE = "offline";
const OUTDATED = "outdated";
const POS_KEY = "prboard.pos.";
const DRAG_THRESHOLD = 4;

type Offsets = Record<string, { dx: number; dy: number }>;

function readOffsets(nodeId: string): Offsets {
  const raw = readStored<unknown>(POS_KEY + nodeId, {});
  const out: Offsets = {};
  if (raw && typeof raw === "object")
    for (const [id, value] of Object.entries(raw as Record<string, any>))
      if (Number.isFinite(value?.dx) && Number.isFinite(value?.dy) && (value.dx || value.dy))
        out[id] = { dx: value.dx, dy: value.dy };
  return out;
}

const evKey = (event: BoardEvent) =>
  `${event.at}|${event.id}|${event.type}|${event.from ?? ""}|${event.to ?? ""}`;

function ago(iso?: string | null): string {
  if (!iso) return "";
  const secs = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 60) return "just now";
  const mins = secs / 60;
  if (mins < 60) return `${Math.floor(mins)} min ago`;
  const hours = mins / 60;
  if (hours < 24) return `${Math.floor(hours)} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

function initials(login: string): string {
  const base = String(login).replace(/-(gamma)$/i, "");
  const parts = base.split(/[-_.]/).filter(Boolean);
  if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
  return base.slice(0, 2).toUpperCase();
}

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function visibleIds(snap: BoardSnapshot, onlyMine: boolean): Set<string> {
  const byId = new Map(snap.nodes.map((node) => [node.id, node]));
  const visible = new Set<string>();
  for (const group of snap.groups ?? []) {
    const nodes = group.nodes.map((id) => byId.get(id)).filter((node): node is BoardNode => !!node);
    // "Only mine" keeps whole lanes that hold one of my PRs, so their dependencies stay visible.
    if (onlyMine && !nodes.some((node) => node.is_mine)) continue;
    // Merged PRs are never shown: the board only covers the path up to the merge.
    const kept = nodes.filter((node) => node.state !== "merged");
    if (!kept.some((node) => node.kind === "pr")) continue;
    kept.forEach((node) => visible.add(node.id));
  }
  return visible;
}

interface Rect {
  l: number;
  r: number;
  t: number;
  b: number;
}
type Side = "l" | "r" | "t" | "b";
interface Anchor {
  side: Side;
  v: number;
}
// Whether the horizontal-ended cubic curve (x1,y1) -> (x2,y2) with control x-values cx1 and cx2
// passes through card c (inset a little, so grazing a corner doesn't count).
function curveHits(
  x1: number,
  y1: number,
  cx1: number,
  cx2: number,
  x2: number,
  y2: number,
  c: Rect,
): boolean {
  const pad = 4;
  for (let i = 1; i < 24; i++) {
    const t = i / 24;
    const u = 1 - t;
    const x = u * u * u * x1 + 3 * u * u * t * cx1 + 3 * u * t * t * cx2 + t * t * t * x2;
    const y = u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2;
    if (x > c.l + pad && x < c.r - pad && y > c.t + pad && y < c.b - pad) return true;
  }
  return false;
}

interface Laid {
  e: BoardEdge;
  src: Rect;
  dst: Rect;
  mode: "r" | "l" | "dn" | "up" | "ov";
  so: Anchor;
  de: Anchor;
}

const GAP = 16;

const escAttr = (value: string) => value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

function drawLane(lane: HTMLElement, allEdges: BoardEdge[], store: WeakMap<Element, BoardEdge[]>) {
  const svg = lane.querySelector("svg.prb-edges") as SVGSVGElement | null;
  const inner = lane.querySelector(".prb-lane-in") as HTMLElement | null;
  if (!svg || !inner) return;
  lane.style.paddingBottom = "";
  const base = inner.getBoundingClientRect();
  const toRect = (el: Element): Rect => {
    const r = el.getBoundingClientRect();
    return {
      l: r.left - base.left,
      r: r.right - base.left,
      t: r.top - base.top,
      b: r.bottom - base.top,
    };
  };
  const cardEls = [...lane.querySelectorAll(".prb-card")];
  const cards = cardEls.map(toRect);
  // Grow the lane to hold cards dragged right/down (the SVG follows the inner wrapper's size).
  const cols = lane.querySelector(".prb-cols");
  const maxR = Math.max(0, ...cards.map((c) => c.r));
  const maxB = Math.max(0, ...cards.map((c) => c.b));
  inner.style.minWidth = `${Math.ceil(maxR)}px`;
  inner.style.minHeight = `${Math.ceil(maxB)}px`;
  const innerHeight = Math.max(maxB, cols ? toRect(cols).b : 0);
  // Same Rect objects as `cards`, so the detour check can skip an edge's own two cards.
  const byId = new Map(cardEls.map((el, i) => [(el as HTMLElement).dataset.id!, cards[i]]));
  let detours = 0;
  let lowest = 0;
  const edges: Laid[] = [];
  for (const e of allEdges) {
    const src = byId.get(e.to);
    const dst = byId.get(e.from);
    if (src && dst) {
      // Pick the sides from the cards' actual geometry: they can sit anywhere in the lane.
      const mode: Laid["mode"] =
        dst.l >= src.r + GAP
          ? "r"
          : src.l >= dst.r + GAP
            ? "l"
            : dst.t >= src.b
              ? "dn"
              : dst.b <= src.t
                ? "up"
                : dst.l >= src.r
                  ? "r"
                  : src.l >= dst.r
                    ? "l"
                    : "ov";
      const sides: Record<Laid["mode"], [Side, Side]> = {
        r: ["r", "l"],
        l: ["l", "r"],
        dn: ["b", "t"],
        up: ["t", "b"],
        ov: ["r", "l"],
      };
      edges.push({
        e,
        src,
        dst,
        mode,
        so: { side: sides[mode][0], v: 0 },
        de: { side: sides[mode][1], v: 0 },
      });
    }
  }

  // Spread the anchor points so several arrows on one side of a card don't overlap.
  const spread = (end: "so" | "de") => {
    const groups = new Map<string, Laid[]>();
    for (const x of edges) {
      if (x.mode === "ov") continue;
      const id = end === "so" ? x.e.to : x.e.from;
      const key = `${id}|${x[end].side}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(x);
    }
    for (const arr of groups.values()) {
      const side = arr[0][end].side;
      const own = (x: Laid) => (end === "so" ? x.src : x.dst);
      const other = (x: Laid) => (end === "so" ? x.dst : x.src);
      if (side === "t" || side === "b") {
        arr.sort((a, b) => other(a).l + other(a).r - (other(b).l + other(b).r));
        arr.forEach((x, i) => {
          const r = own(x);
          x[end].v = r.l + ((r.r - r.l) * (i + 1)) / (arr.length + 1);
        });
      } else {
        arr.sort((a, b) => other(a).t - other(b).t);
        arr.forEach((x, i) => {
          const r = own(x);
          const span = Math.min(r.b - r.t - 50, 30 * (arr.length - 1));
          const start = r.t + 46 + Math.max(0, (r.b - r.t - 50 - span) / 6);
          x[end].v = arr.length === 1 ? r.t + 46 : start + (span * i) / (arr.length - 1);
        });
      }
    }
  };
  spread("so");
  spread("de");

  let html =
    "<defs>" +
    '<marker id="prb-ah-ok" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#6e7681"/></marker>' +
    '<marker id="prb-ah-no" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#f0883e"/></marker>' +
    "</defs>";
  edges.forEach((x, i) => {
    const ok = !!x.e.satisfied;
    const type = x.e.type || "depends_on";
    const w = type.length * 5.6 + 8;
    let d = "";
    let lx = 0;
    let ly = 0;
    if (x.mode === "r") {
      const x1 = x.src.r;
      const y1 = x.so.v;
      const x2 = x.dst.l - 2;
      const y2 = x.de.v;
      const dx = x2 - x1 >= GAP ? Math.max(50, (x2 - x1) * 0.45) : 10 + Math.max(0, x2 - x1) * 0.45;
      // Detour only when the plain curve would actually run behind another card.
      const between = cards.filter(
        (c) => c !== x.src && c !== x.dst && curveHits(x1, y1, x1 + dx, x2 - dx, x2, y2, c),
      );
      if (between.length) {
        // Route under the cards in between: right, down, across, up, into the target.
        const r = 6;
        const off = detours++ * 8;
        const D = Math.max(...between.map((c) => c.b), y1, y2) + 18 + off;
        lowest = Math.max(lowest, D);
        const colRight = Math.max(
          x.src.r,
          ...cards.filter((c) => c.l < x.src.r && c.r > x.src.l).map((c) => c.r),
        );
        const g1 = Math.min(colRight + 24 + off, x2 - 2 * r - 8);
        const g2 = Math.max(g1 + 2 * r + 2, x2 - 96 + off);
        d =
          `M${x1},${y1} H${g1 - r} Q${g1},${y1} ${g1},${y1 + r} V${D - r} Q${g1},${D} ${g1 + r},${D}` +
          ` H${g2 - r} Q${g2},${D} ${g2},${D - r} V${y2 + r} Q${g2},${y2} ${g2 + r},${y2} H${x2}`;
      } else {
        d = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
      }
      lx = x2 - 10;
      ly = y2 - 7;
    } else if (x.mode === "l") {
      const x1 = x.src.l;
      const y1 = x.so.v;
      const x2 = x.dst.r + 2;
      const y2 = x.de.v;
      const dx = x1 - x2 >= GAP ? Math.max(50, (x1 - x2) * 0.45) : 10 + Math.max(0, x1 - x2) * 0.45;
      d = `M${x1},${y1} C${x1 - dx},${y1} ${x2 + dx},${y2} ${x2},${y2}`;
      lx = x2 + 10 + w;
      ly = y2 - 7;
    } else if (x.mode === "dn" || x.mode === "up") {
      const s = x.mode === "dn" ? 1 : -1;
      const x1 = x.so.v;
      const y1 = s > 0 ? x.src.b : x.src.t;
      const x2 = x.de.v;
      const y2 = s > 0 ? x.dst.t - 2 : x.dst.b + 2;
      const dy = Math.max(40, Math.abs(y2 - y1) * 0.45);
      d = `M${x1},${y1} C${x1},${y1 + s * dy} ${x2},${y2 - s * dy} ${x2},${y2}`;
      lx = x2 - 8;
      ly = y2 - s * 16;
    } else {
      // One card dropped on another: a short straight segment between the centres, clipped to
      // the borders; nothing is drawn if they cover each other's centres.
      const cs = { x: (x.src.l + x.src.r) / 2, y: (x.src.t + x.src.b) / 2 };
      const cd = { x: (x.dst.l + x.dst.r) / 2, y: (x.dst.t + x.dst.b) / 2 };
      const len = Math.hypot(cd.x - cs.x, cd.y - cs.y);
      if (len > 1) {
        const ux = (cd.x - cs.x) / len;
        const uy = (cd.y - cs.y) / len;
        const clip = (r: Rect) =>
          Math.min(
            ux ? (r.r - r.l) / 2 / Math.abs(ux) : Infinity,
            uy ? (r.b - r.t) / 2 / Math.abs(uy) : Infinity,
          );
        const t0 = clip(x.src);
        const t1 = len - clip(x.dst);
        if (t1 - t0 > 6) {
          d = `M${cs.x + ux * t0},${cs.y + uy * t0} L${cs.x + ux * t1},${cs.y + uy * t1}`;
          lx = cs.x + ux * t1 - 10;
          ly = cs.y + uy * t1 - 7;
        }
      }
    }
    if (!d) return;
    const cls = ok ? "ok" : "no";
    html += `<path class="ln ${cls}" d="${d}" marker-end="url(#prb-ah-${cls})"/>`;
    html += `<path class="hit" d="${d}" data-edge="${i}"/>`;
    html += `<g class="lbl ${cls}" data-edge="${i}" transform="translate(${lx},${ly})">
        <rect x="${-w}" y="-9" width="${w}" height="13" rx="3"/>
        <text x="-4" y="1" text-anchor="end">${escAttr(type)}</text></g>`;
  });
  svg.innerHTML = html;
  // Make room inside the lane for arrows routed under the cards.
  const extra = lowest + 16 - innerHeight;
  if (extra > 0) lane.style.paddingBottom = `${16 + extra}px`;
  store.set(
    svg,
    edges.map((x) => x.e),
  );
}

const STEP_ICON: Record<StepStatus, ReactNode> = {
  passed: <span className="prb-ic passed">✓</span>,
  failed: <span className="prb-ic failed">✗</span>,
  running: (
    <span className="prb-ic running">
      <span className="prb-spinner" />
    </span>
  ),
  pending: <span className="prb-ic pending">○</span>,
  blocked: <span className="prb-ic blocked">🔒︎</span>,
  skipped: <span className="prb-ic skipped">–</span>,
};

const offsetStyle = (offset?: { dx: number; dy: number }) =>
  offset && (offset.dx || offset.dy)
    ? { transform: `translate(${offset.dx}px, ${offset.dy}px)` }
    : undefined;

// What Jira says about a ticket that has no PR yet (looked up through the node's Jira).
interface TicketInfo {
  assignee?: string;
  status?: string;
  url?: string;
}
type TicketMap = Record<string, TicketInfo | null>;

const ticketKey = (node: BoardNode) => node.ticket || node.id;
const assignedText = (info: TicketInfo) =>
  info.assignee ? `Assigned to ${info.assignee}` : "Unassigned";

// One thing a PR waits on, resolved for the card's Dependencies step.
interface Dep {
  id: string;
  label: string;
  stage?: string;
  url?: string;
  ready: boolean;
}

function resolveDeps(node: BoardNode, snap: BoardSnapshot, tickets: TicketMap): Dep[] {
  const byId = new Map(snap.nodes.map((n) => [n.id, n]));
  const unmet = new Set(node.unmet_dependencies ?? []);
  return (node.depends_on ?? []).map((id) => {
    const dep = byId.get(id);
    const edge = (snap.edges ?? []).find((e) => e.from === node.id && e.to === id);
    const label =
      dep?.kind === "pr" ? `${dep.repo_label || dep.repo} #${dep.number}` : dep?.ticket || id;
    const info = dep && dep.kind !== "pr" ? tickets[ticketKey(dep)] : undefined;
    const stage =
      dep?.kind === "pr" && dep.state === "merged"
        ? "Merged"
        : info
          ? `No PR · ${info.assignee ?? "Unassigned"}`
          : dep?.stage_label;
    return {
      id,
      label,
      stage,
      url: dep?.kind === "pr" ? dep.url : undefined,
      ready: edge ? !!edge.satisfied : !unmet.has(id),
    };
  });
}

function Card({
  node,
  offset,
  deps,
  ticket,
}: {
  node: BoardNode;
  offset?: { dx: number; dy: number };
  deps: Dep[];
  ticket?: TicketInfo | null;
}) {
  const health = node.health || "neutral";
  if (node.kind !== "pr") {
    return (
      <div className={`prb-card ph h-${health}`} data-id={node.id} style={offsetStyle(offset)}>
        <div className="prb-head">
          <div className="prb-meta">
            <span className="prb-repo">{node.kind === "ticket" ? "TICKET" : "?"}</span>
            {ticket?.url && /^https?:\/\//i.test(ticket.url) ? (
              <a className="prb-ticket" href={ticket.url} target="_blank" rel="noopener noreferrer">
                {ticketKey(node)}
              </a>
            ) : (
              <span className="prb-ticket">{ticketKey(node)}</span>
            )}
            {ticket?.status && <span className="prb-ticket-status">{ticket.status}</span>}
          </div>
          <div className="prb-title">No PR yet</div>
          {ticket && (
            <div className={`prb-assignee${ticket.assignee ? "" : " none"}`}>
              {assignedText(ticket)}
            </div>
          )}
          {node.title && <div className="prb-author">{node.title}</div>}
        </div>
      </div>
    );
  }
  // Only the path up to the merge matters: nothing after the "merged" step is shown.
  const all = node.steps ?? [];
  const mergedAt = all.findIndex((step) => step.key === "merged");
  const steps = mergedAt >= 0 ? all.slice(0, mergedAt + 1) : all;
  const review = node.review ?? {};
  const reviewers = review.reviewers ?? [];
  const requested = (review.requested ?? []).filter(
    (login) => !reviewers.some((rev) => rev.login === login),
  );
  const dnm = node.do_not_merge_commits ?? [];
  const last = node.last_comment;
  const safeUrl = (url?: string) => (url && /^https?:\/\//i.test(url) ? url : undefined);
  return (
    <div
      className={`prb-card h-${health}${node.is_mine ? " mine" : ""}${node.is_draft ? " draft" : ""}`}
      data-id={node.id}
      style={offsetStyle(offset)}
    >
      <div className="prb-head">
        <div className="prb-meta">
          <span className="prb-repo">{node.repo_label || node.repo}</span>
          <span className="prb-num">#{node.number}</span>
          <span className="prb-ticket">{node.ticket || ""}</span>
          {node.is_mine && <span className="prb-tag you">YOU</span>}
          {node.is_draft && <span className="prb-tag draft">Draft</span>}
          {node.state === "closed" && <span className="prb-tag closed">Closed</span>}
        </div>
        <a
          className="prb-title"
          href={safeUrl(node.url)}
          target="_blank"
          rel="noopener noreferrer"
          title={node.title}
        >
          {node.short_title || node.title}
        </a>
        <div className="prb-author">by {node.author}</div>
      </div>
      <div className="prb-stage">
        <span className={`prb-pill h-${health}`}>{node.stage_label || node.stage}</span>
        {node.next_action && <div className="prb-next">{node.next_action}</div>}
      </div>
      <ul className="prb-steps">
        {steps.map((step) => {
          const url = LINKABLE.has(step.key)
            ? safeUrl(
                (node.checks as Record<string, Check | undefined> | undefined)?.[step.key]?.url,
              )
            : undefined;
          const row = (
            <li key={step.key} className={`s-${step.status}`} title={step.status}>
              {STEP_ICON[step.status] ?? STEP_ICON.pending}
              {url ? (
                <a href={url} target="_blank" rel="noopener noreferrer">
                  {step.label}
                </a>
              ) : (
                step.label
              )}
            </li>
          );
          if (step.key !== "dependencies" || !deps.length) return row;
          // Name what the PR waits on, one row each, under the Dependencies step.
          return [
            row,
            ...deps.map((dep) => {
              const href = safeUrl(dep.url);
              return (
                <li
                  key={`dep:${dep.id}`}
                  className={`prb-dep ${dep.ready ? "s-passed" : "s-blocked"}`}
                  title={dep.ready ? "Ready" : "Not ready yet"}
                >
                  {dep.ready ? STEP_ICON.passed : STEP_ICON.blocked}
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer">
                      {dep.label}
                    </a>
                  ) : (
                    <span>{dep.label}</span>
                  )}
                  {dep.stage && <span className="prb-dep-stage">{dep.stage}</span>}
                </li>
              );
            }),
          ];
        })}
      </ul>
      <div className="prb-foot">
        <span className="prb-appr">
          ✔ <b>{review.approvals ?? 0}</b> approval{review.approvals === 1 ? "" : "s"}
        </span>
        <span className="prb-revs">
          {reviewers.map((rev) => (
            <span
              key={rev.login}
              className={`prb-av ${rev.state}`}
              title={`${rev.login}: ${rev.state}${rev.at ? " · " + ago(rev.at) : ""}`}
            >
              {initials(rev.login)}
            </span>
          ))}
          {requested.map((login) => (
            <span key={login} className="prb-av requested" title={`${login}: review requested`}>
              {initials(login)}
            </span>
          ))}
        </span>
        {dnm.length > 0 && (
          <span className="prb-dnm" title={dnm.map((c) => `${c.sha} ${c.message}`).join("\n")}>
            ⚠
          </span>
        )}
        {last && (
          <a
            className="prb-lastc"
            href={safeUrl(last.url) ?? safeUrl(node.url)}
            target="_blank"
            rel="noopener noreferrer"
            title={last.at}
          >
            💬 {last.author} · {ago(last.at)}
          </a>
        )}
      </div>
    </div>
  );
}

export default function PrBoard({ nodeId }: { nodeId: string }) {
  const [snap, setSnap] = useState<BoardSnapshot | null>(null);
  const [problem, setProblem] = useState<"" | typeof OFFLINE | typeof OUTDATED>("");
  const [refreshing, setRefreshing] = useState(false);
  const [onlyMine, setOnlyMine] = useState(
    () => readStored<boolean>(ONLY_MINE_KEY, false) === true,
  );
  const [dismissed, setDismissed] = useState<string[]>(() => readStored(DISMISSED_KEY, []));
  const [, setTick] = useState(0);
  const [tip, setTip] = useState<{ x: number; y: number; edge: BoardEdge } | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const pendingFlash = useRef<Set<string> | null>(null);
  const refreshingRef = useRef(false);
  const alive = useRef(true);
  const edgeStore = useRef(new WeakMap<Element, BoardEdge[]>());
  const [tickets, setTickets] = useState<TicketMap>({});
  const [offsets, setOffsets] = useState<Offsets>(() => readOffsets(nodeId));
  const offsetsRef = useRef(offsets);
  offsetsRef.current = offsets;
  const snapRef = useRef<BoardSnapshot | null>(null);
  snapRef.current = snap;
  const drag = useRef<{
    id: string;
    card: HTMLElement;
    head: HTMLElement;
    lane: HTMLElement;
    pointerId: number;
    x: number;
    y: number;
    start: { dx: number; dy: number };
    min: { dx: number; dy: number };
    cur: { dx: number; dy: number };
    active: boolean;
  } | null>(null);
  const dragFrame = useRef(0);
  const suppressClick = useRef(false);

  // Save offsets for cards that still exist; nothing is pruned before the first snapshot.
  const commitOffsets = useCallback(
    (next: Offsets) => {
      const ids = snapRef.current ? new Set(snapRef.current.nodes.map((node) => node.id)) : null;
      const kept: Offsets = {};
      for (const [id, value] of Object.entries(next))
        if ((value.dx || value.dy) && (!ids || ids.has(id))) kept[id] = value;
      setOffsets(kept);
      try {
        if (Object.keys(kept).length) localStorage.setItem(POS_KEY + nodeId, JSON.stringify(kept));
        else localStorage.removeItem(POS_KEY + nodeId);
      } catch {}
    },
    [nodeId],
  );

  const accept = useCallback((next: BoardSnapshot) => {
    const events = next.events ?? [];
    if (seen.current === null) {
      seen.current = new Set(events.map(evKey));
    } else {
      const ids = new Set<string>();
      for (const event of events) {
        const key = evKey(event);
        if (!seen.current.has(key)) {
          seen.current.add(key);
          if (event.id) ids.add(event.id);
        }
      }
      pendingFlash.current = ids;
    }
    setProblem("");
    setSnap(next);
  }, []);

  const fail = useCallback((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    setProblem(/unknown RPC method/i.test(message) ? OUTDATED : OFFLINE);
  }, []);

  // Who a no-PR ticket is assigned to comes from the node's Jira, not the board service.
  // Looked up again for each new snapshot; the hub caches jira.issue for a few minutes.
  const generatedAt = snap?.generated_at;
  useEffect(() => {
    const keys = [
      ...new Set(
        (snapRef.current?.nodes ?? []).filter((n) => n.kind !== "pr").map((n) => ticketKey(n)),
      ),
    ].filter((key) => /^[A-Z][A-Z0-9]+-\d+$/.test(key));
    for (const key of keys) {
      api
        .rpc<{ assignee?: string; status?: string; url?: string }>(nodeId, "jira.issue", { key })
        .then((issue) => {
          if (!alive.current) return;
          const info = issue
            ? { assignee: issue.assignee, status: issue.status, url: issue.url }
            : null;
          setTickets((prev) => ({ ...prev, [key]: info }));
        })
        .catch(() => {
          if (alive.current) setTickets((prev) => (key in prev ? prev : { ...prev, [key]: null }));
        });
    }
  }, [nodeId, generatedAt]);

  const load = useCallback(async () => {
    try {
      const data = (await api.rpc(nodeId, "prboard.status", {}, { fresh: true })) as BoardSnapshot;
      if (alive.current) accept(data);
    } catch (error) {
      if (alive.current) fail(error);
    }
  }, [nodeId, accept, fail]);

  const refresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      const data = (await api.rpc(nodeId, "prboard.refresh", {}, { fresh: true })) as BoardSnapshot;
      if (alive.current) accept(data);
    } catch {
      // A failed refresh might still leave the service up; check before calling it offline.
      await load();
    } finally {
      refreshingRef.current = false;
      if (alive.current) setRefreshing(false);
    }
  }, [nodeId, accept, load]);

  useEffect(() => {
    alive.current = true;
    seen.current = null;
    setSnap(null);
    load();
    const poll = setInterval(() => {
      if (!refreshingRef.current) load();
    }, POLL_MS);
    const clock = setInterval(() => setTick((value) => value + 1), 30_000);
    return () => {
      alive.current = false;
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [load]);

  const visible = useMemo(
    () => (snap ? visibleIds(snap, onlyMine) : new Set<string>()),
    [snap, onlyMine],
  );
  const lanes = useMemo(() => {
    if (!snap) return [];
    const byId = new Map(snap.nodes.map((node) => [node.id, node]));
    const out: { index: number; cols: BoardNode[][]; count: number; mine: number }[] = [];
    for (const group of snap.groups ?? []) {
      const nodes = group.nodes
        .map((id) => byId.get(id))
        .filter((node): node is BoardNode => !!node && visible.has(node.id));
      if (!nodes.length) continue;
      const cols = new Map<number, BoardNode[]>();
      for (const node of nodes) {
        const column = node.layout?.column ?? 0;
        if (!cols.has(column)) cols.set(column, []);
        cols.get(column)!.push(node);
      }
      out.push({
        index: group.index,
        cols: [...cols.keys()]
          .sort((a, b) => a - b)
          .map((column) =>
            cols.get(column)!.sort((a, b) => (a.layout?.row ?? 0) - (b.layout?.row ?? 0)),
          ),
        count: nodes.length,
        mine: nodes.filter((node) => node.is_mine).length,
      });
    }
    return out;
  }, [snap, visible]);

  const draw = useCallback(() => {
    const board = boardRef.current;
    if (!board || !snap) return;
    board
      .querySelectorAll<HTMLElement>(".prb-lane")
      .forEach((lane) => drawLane(lane, snap.edges ?? [], edgeStore.current));
  }, [snap]);

  // Redraw after every render: card heights depend on content.
  useLayoutEffect(() => {
    draw();
    const ids = pendingFlash.current;
    pendingFlash.current = null;
    if (ids?.size && boardRef.current) {
      for (const id of ids) {
        const el = [...boardRef.current.querySelectorAll<HTMLElement>(".prb-card")].find(
          (card) => card.dataset.id === id,
        );
        if (el) {
          el.classList.remove("flash");
          void el.offsetWidth;
          el.classList.add("flash");
        }
      }
    }
  });

  useEffect(() => {
    const board = boardRef.current;
    if (!board || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => draw());
    observer.observe(board);
    return () => observer.disconnect();
  }, [draw, snap]);

  useEffect(() => {
    if (snap && Object.keys(offsetsRef.current).some((id) => !snap.nodes.some((n) => n.id === id)))
      commitOffsets(offsetsRef.current);
  }, [snap, commitOffsets]);
  useEffect(() => () => cancelAnimationFrame(dragFrame.current), []);

  const onDragDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current || (event.pointerType === "mouse" && event.button !== 0)) return;
    const target = event.target as Element;
    const head = target.closest<HTMLElement>(".prb-head");
    if (!head || target.closest("a, button")) return;
    const card = head.closest<HTMLElement>(".prb-card");
    const lane = head.closest<HTMLElement>(".prb-lane");
    const inner = lane?.querySelector<HTMLElement>(".prb-lane-in");
    if (!card?.dataset.id || !lane || !inner) return;
    const start = offsetsRef.current[card.dataset.id] ?? { dx: 0, dy: 0 };
    const rect = card.getBoundingClientRect();
    const base = inner.getBoundingClientRect();
    drag.current = {
      id: card.dataset.id,
      card,
      head,
      lane,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      start,
      // The card's rect may not leave the lane's content origin (top-left of the inner wrapper).
      min: { dx: base.left - rect.left + start.dx, dy: base.top - rect.top + start.dy },
      cur: start,
      active: false,
    };
  };
  const onDragMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointerId) return;
    const mx = event.clientX - state.x;
    const my = event.clientY - state.y;
    if (!state.active) {
      if (Math.hypot(mx, my) < DRAG_THRESHOLD) return;
      state.active = true;
      try {
        state.head.setPointerCapture(event.pointerId);
      } catch {}
      state.card.classList.add("dragging");
    }
    state.cur = {
      dx: Math.round(Math.max(state.min.dx, state.start.dx + mx)),
      dy: Math.round(Math.max(state.min.dy, state.start.dy + my)),
    };
    state.card.style.transform = `translate(${state.cur.dx}px, ${state.cur.dy}px)`;
    if (!dragFrame.current)
      dragFrame.current = requestAnimationFrame(() => {
        dragFrame.current = 0;
        const edges = snapRef.current?.edges;
        if (drag.current && edges) drawLane(drag.current.lane, edges, edgeStore.current);
      });
  };
  const onDragEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(dragFrame.current);
    dragFrame.current = 0;
    if (!state.active) return;
    state.card.classList.remove("dragging");
    try {
      state.head.releasePointerCapture(event.pointerId);
    } catch {}
    // The click that follows a real drag must not open the title link.
    suppressClick.current = true;
    setTimeout(() => (suppressClick.current = false), 60);
    if (event.type === "pointercancel") state.cur = state.start;
    state.card.style.transform = offsetStyle(state.cur)?.transform ?? "";
    commitOffsets({ ...offsetsRef.current, [state.id]: state.cur });
    if (snapRef.current?.edges) drawLane(state.lane, snapRef.current.edges, edgeStore.current);
  };
  const movedCount = [...visible].filter((id) => offsets[id]).length;

  const nodeName = (id: string) => {
    const node = snap?.nodes.find((item) => item.id === id);
    return node && node.kind === "pr" ? `${node.repo_label} #${node.number}` : id;
  };
  const edgeFromEvent = (event: ReactMouseEvent): BoardEdge | undefined => {
    const target = (event.target as Element).closest?.("[data-edge]");
    const svg = target?.closest("svg");
    return svg
      ? edgeStore.current.get(svg)?.[Number((target as HTMLElement).dataset.edge)]
      : undefined;
  };

  const messages: string[] = [];
  if (snap?.last_error) messages.push(String(snap.last_error));
  for (const err of snap?.errors ?? [])
    messages.push(typeof err === "string" ? err : JSON.stringify(err));
  const errorText = messages.join("\n");
  const summary = snap?.summary ?? {};
  const chip = (count: number | undefined, label: string, cls = "") => (
    <div className={`prb-chip ${(count ?? 0) > 0 ? cls : ""}`} key={label}>
      <b>{count ?? 0}</b>
      <span>{label}</span>
    </div>
  );
  const ageMin = snap ? (Date.now() - new Date(snap.generated_at).getTime()) / 60000 : 0;
  const stale = snap ? ageMin > (2 * (snap.refresh_interval_seconds || 600)) / 60 : false;
  const setMine = (value: boolean) => {
    setOnlyMine(value);
    try {
      localStorage.setItem(ONLY_MINE_KEY, JSON.stringify(value));
    } catch {}
  };
  const dismiss = () => {
    const next = [...dismissed, errorText].slice(-20);
    setDismissed(next);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {}
  };

  return (
    <div className="prb" data-testid="prboard">
      <div className="prb-top">
        <h2>
          PR board{" "}
          <span>{snap ? `· ${snap.org ?? ""}${snap.viewer ? ` · ${snap.viewer}` : ""}` : ""}</span>
        </h2>
        {snap && (
          <div className="prb-chips">
            {chip(summary.my_open, "my open")}
            {chip(summary.my_ready_to_merge, "ready to merge", "hot")}
            {chip(summary.my_waiting_on_dependency, "waiting on dependency", "warn")}
            {chip(summary.my_recently_merged, "recently merged")}
          </div>
        )}
        <div className="prb-spacer" />
        <div className="prb-seg">
          <button className={onlyMine ? "on" : ""} onClick={() => setMine(true)}>
            Only mine
          </button>
          <button className={onlyMine ? "" : "on"} onClick={() => setMine(false)}>
            All
          </button>
        </div>
        <span
          className={`prb-updated${stale && !refreshing ? " stale" : ""}`}
          title={snap?.generated_at}
        >
          {refreshing ? (
            <>
              <span className="prb-spinner" /> Refreshing (about 20s)…
            </>
          ) : snap ? (
            `Last updated ${ago(snap.generated_at)}`
          ) : (
            ""
          )}
        </span>
        {movedCount > 0 && (
          <div className="prb-seg">
            <button
              title="Put all cards back in their default positions"
              onClick={() => commitOffsets({})}
            >
              Reset layout
            </button>
          </div>
        )}
        <button
          className="btn"
          style={{ background: "#21262d", borderColor: "#30363d", color: "#e6edf3" }}
          disabled={refreshing || problem === OFFLINE || problem === OUTDATED}
          onClick={refresh}
        >
          {refreshing ? (
            <>
              <span className="prb-spinner" /> Refreshing
            </>
          ) : (
            "Refresh"
          )}
        </button>
      </div>
      {problem === OFFLINE && (
        <div className="prb-banner off">
          <div className="msg">
            Board service offline. Run <code>./install.sh</code> in{" "}
            <code>~/projects/delta/delta-pr-board</code>
            {snap ? " (showing the last snapshot)" : ""}.
          </div>
        </div>
      )}
      {problem === OUTDATED && (
        <div className="prb-banner off">
          <div className="msg">This node needs a Switchboard update to show the board.</div>
        </div>
      )}
      {errorText && !dismissed.includes(errorText) && (
        <div className="prb-banner err">
          <div className="msg">{errorText}</div>
          <button title="Dismiss" aria-label="Dismiss" onClick={dismiss}>
            ×
          </button>
        </div>
      )}
      <div
        ref={boardRef}
        className="prb-board"
        onPointerDown={onDragDown}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        onClickCapture={(event) => {
          if (!suppressClick.current) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onMouseOver={(event) => {
          const edge = edgeFromEvent(event);
          if (edge) setTip({ x: event.clientX, y: event.clientY, edge });
        }}
        onMouseMove={(event) => {
          if (tip) setTip({ ...tip, x: event.clientX, y: event.clientY });
        }}
        onMouseOut={(event) => {
          if ((event.target as Element).closest?.("[data-edge]")) setTip(null);
        }}
      >
        {!snap && !problem && (
          <div className="prb-empty">
            <span className="prb-spinner" /> Loading board…
          </div>
        )}
        {snap && lanes.length === 0 && (
          <div className="prb-empty">Nothing matches these filters.</div>
        )}
        {lanes.map((lane) => (
          <section className="prb-lane" key={lane.index} data-group={lane.index}>
            <div className="prb-lane-in">
              <div className="prb-lane-title">
                Group {lane.index + 1} · {lane.count} item{lane.count > 1 ? "s" : ""}
                {lane.mine ? ` · ${lane.mine} mine` : ""}
              </div>
              <svg className="prb-edges" />
              <div className="prb-cols">
                {lane.cols.map((items, i) => (
                  <div className="prb-col" key={i}>
                    {items.map((node) => (
                      <Card
                        key={node.id}
                        node={node}
                        offset={offsets[node.id]}
                        deps={snap ? resolveDeps(node, snap, tickets) : []}
                        ticket={node.kind === "pr" ? undefined : tickets[ticketKey(node)]}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </section>
        ))}
      </div>
      {tip && (
        <div
          className="prb-tip"
          style={{
            left: tip.x + 14 + 420 > window.innerWidth ? Math.max(8, tip.x - 434) : tip.x + 14,
            top: tip.y + 14,
          }}
        >
          <div className="h">
            {nodeName(tip.edge.from)} {tip.edge.type} {nodeName(tip.edge.to)} ·{" "}
            {tip.edge.satisfied ? "satisfied" : "not satisfied"}
          </div>
          {(tip.edge.evidence ?? []).map((item, i) => (
            <div className="ev" key={i}>
              <i>{item.source}</i>
              {item.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
