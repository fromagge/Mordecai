import type { ClientMsg, ServerMsg } from "@/types";
import { MOCK, mock } from "./client";
import { applyForced, reportRtt, startNetSpeed } from "@/lib/netSpeed";

type Handler = (serverMsg: ServerMsg) => void;
export interface Hub {
  /** since: -1 for live events only, n to get only what came after event n (0 = recent history). */
  subscribe(stream: string, handler: Handler, since?: number, histLimit?: number): () => void;
  send(clientMsg: ClientMsg): void;
  onStatus(cb: (connected: boolean) => void): () => void;
}
class WsHub implements Hub {
  private ws?: WebSocket;
  private subs = new Map<string, Set<Handler>>();
  // Per stream: what the first subscriber asked for, and the newest event seen,
  // so a reconnect only asks the hub for what was missed.
  private since = new Map<string, number>();
  private lastSeq = new Map<string, number>();
  private histLimit = new Map<string, number>();
  private pings = new Map<string, number>();
  private pingN = 0;
  private statusCbs = new Set<(flag: boolean) => void>();
  private queue: string[] = [];
  private retry = 0;
  private timer?: number;
  connected = false;

  constructor() {
    startNetSpeed();
    this.connect();
    // Round-trip time feeds the slow-network classifier.
    window.setInterval(() => this.ping(), 30000);
    // The hub sends web push only while no page is on screen.
    document.addEventListener("visibilitychange", () => this.sayVisible());
  }

  private ping() {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const id = `ping-${++this.pingN}`;
    this.pings.set(id, performance.now());
    this.ws.send(JSON.stringify({ type: "ping", id }));
  }

  private sayVisible() {
    if (this.ws?.readyState === WebSocket.OPEN)
      this.ws.send(JSON.stringify({ type: "visible", ok: !document.hidden }));
  }

  private connect() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/api/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.setConnected(true);
      this.sayVisible();
      this.pings.clear();
      this.ping();
      for (const stream of this.subs.keys()) {
        const seq = this.lastSeq.get(stream) ?? this.since.get(stream) ?? 0;
        const hist = this.histLimit.get(stream);
        ws.send(
          JSON.stringify({
            type: "sub",
            stream,
            seq,
            ...(seq === 0 && hist ? { hist_limit: hist } : {}),
          }),
        );
      }
      const queueItem = this.queue;
      this.queue = [];
      queueItem.forEach((text) => ws.send(text));
    };
    ws.onmessage = (event) => {
      let serverMsg: ServerMsg;
      try {
        serverMsg = JSON.parse(event.data);
      } catch {
        return;
      }
      const replyId = (serverMsg as { type: string; id?: string }).id;
      const sentAt = replyId ? this.pings.get(replyId) : undefined;
      if (replyId && sentAt != null) {
        this.pings.delete(replyId);
        reportRtt(performance.now() - sentAt);
        return;
      }
      const stream = streamOf(serverMsg);
      const seq = (serverMsg as { seq?: number }).seq;
      if (
        stream &&
        serverMsg.type === "session.event" &&
        typeof seq === "number" &&
        seq > (this.lastSeq.get(stream) ?? 0)
      )
        this.lastSeq.set(stream, seq);
      if (stream) this.subs.get(stream)?.forEach((handler) => handler(serverMsg));
    };
    ws.onclose = () => {
      this.setConnected(false);
      const delay = Math.min(10000, 500 * 2 ** this.retry++);
      this.timer = window.setTimeout(() => this.connect(), delay);
    };
    ws.onerror = () => ws.close();
  }

  private setConnected(flag: boolean) {
    this.connected = flag;
    this.statusCbs.forEach((cb) => cb(flag));
  }

  subscribe(stream: string, handler: Handler, since = 0, histLimit?: number) {
    let set = this.subs.get(stream);
    if (!set) {
      set = new Set();
      this.subs.set(stream, set);
      this.since.set(stream, since);
      this.lastSeq.delete(stream);
      if (histLimit && since === 0) this.histLimit.set(stream, histLimit);
      else this.histLimit.delete(stream);
      this.send({
        type: "sub",
        stream,
        seq: since,
        ...(histLimit && since === 0 ? { hist_limit: histLimit } : {}),
      });
    }
    set.add(handler);
    return () => {
      const uniqueItems = this.subs.get(stream);
      if (!uniqueItems) return;
      uniqueItems.delete(handler);
      if (uniqueItems.size === 0) {
        this.subs.delete(stream);
        this.send({ type: "unsub", stream });
      }
    };
  }

  send(clientMsg: ClientMsg) {
    const stringifyItem = JSON.stringify(clientMsg);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(stringifyItem);
    else if (clientMsg.type !== "sub" && clientMsg.type !== "unsub") this.queue.push(stringifyItem);
  }

  onStatus(cb: (flag: boolean) => void) {
    this.statusCbs.add(cb);
    cb(this.connected);
    return () => {
      this.statusCbs.delete(cb);
    };
  }
}
export function streamOf(serverMsg: ServerMsg): string | null {
  switch (serverMsg.type) {
    case "session.event":
    case "session.exit":
    case "session.history_truncated":
      return `session:${serverMsg.session_id}`;
    case "term.output":
    case "term.exit":
      return `term:${serverMsg.term_id}`;
    case "node.status":
    case "slack.unread":
    case "slack.notify":
    case "slack.read":
    case "slack.live":
    case "slack.change":
      return "nodes";
    case "session.updated":
    case "terminal.updated":
    case "session.deleted":
    case "terminal.deleted":
    case "job.updated":
    case "memory.updated":
    case "roles.updated":
    case "board.note":
    case "todo.updated":
    case "todo.deleted":
    case "work_ticket.updated":
    case "work_ticket.deleted":
    case "routine.updated":
    case "routine.deleted":
      return "sessions";
  }
  return null;
}
let hub: Hub | undefined;
export function getHub(): Hub {
  if (!hub) {
    if (MOCK) applyForced();
    hub = MOCK ? mock!.createHub() : new WsHub();
  }
  return hub;
}
