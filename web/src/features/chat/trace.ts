import type { StoredEvent } from "@/types";

// The tool name of delete_chats' confirmation card. It is never auto-approved.
export const DELETE_CHATS = "mcp__switchboard__delete_chats";
// compress's confirmation card (agent-initiated compress). Never auto-approved either.
export const COMPRESS = "mcp__switchboard__compress";
import {
  type PendingMsg,
  type Trace,
  type Block,
  type ToolCall,
  type PermissionBlock,
  type Header,
  type RateLimit,
  type Stall,
  type SignIn,
  type AttachedFile,
  type SharedMedia,
} from "@/types/trace";
import {
  isRecord,
  str,
  safeJson,
  agentName,
  num,
  stamp,
  hidden,
  plainText,
  QUIET_SYSTEM,
  resultText,
} from "./traceUtil";
import { fmtMinutes } from "./traceFormat";
import { stripContext, stripFilesNote, imageParts, isHandoffResend } from "./userMessages";
import { localizeResets } from "./limitText";
import { parseDisplay } from "./toolSummary";

/** Claude writes this user message into the stream when the user presses Stop. */
export function isInterruptMarker(text: string): boolean {
  return /^\[Request interrupted by user( for tool use)?\]$/.test(text.trim());
}

/** Files the chat can show in the 3D viewer (STL only for now). */
export const isModelName = (name: string) => /\.stl$/i.test(name);

// Sharing the same view id again replaces it in place: number each event's
// version and flag the newest, which is the only one that renders the page.
function markViews(blocks: Block[]) {
  const seen = new Map<string, SharedMedia[]>();
  for (const block of blocks)
    if (block.kind === "media")
      for (const item of block.items)
        if (item.kind === "view" && item.view) {
          const list = seen.get(item.view) ?? [];
          list.push(item);
          seen.set(item.view, list);
        }
  for (const list of seen.values())
    list.forEach((item, i) => {
      item.version = i + 1;
      item.versions = list.length;
      item.latest = i === list.length - 1;
    });
}

export function buildBlocks(events: StoredEvent[], pending: PendingMsg[] = []): Trace {
  const blocks: Block[] = [];
  const tools = new Map<string, ToolCall>();
  const perms = new Map<string, PermissionBlock>();
  const header: Header = {};
  const seqs = new Map<Block, number>();
  let seenInit = false;
  let warning: RateLimit | undefined;
  let stall: Stall | undefined;
  let signIn: SignIn | undefined;
  let streaming = "";
  let streamingId: string | undefined;
  let thought: { b: Extract<Block, { kind: "thinking" }>; at: number } | undefined;
  // Files arrive in their own event just before the message they belong to.
  let attached: AttachedFile[] | undefined;
  const takeFiles = (): { files?: AttachedFile[] } => {
    const files = attached;
    attached = undefined;
    return files?.length ? { files } : {};
  };

  const raw = (target: Block[], data: unknown, label?: string) => {
    const record = isRecord(data) ? data : {};
    target.push({
      kind: "raw",
      label:
        label ?? ([str(record.type), str(record.subtype)].filter(Boolean).join("/") || "event"),
      json: safeJson(data),
    });
  };

  // Notes from other tabs arrive just before the message they ride with; show them under it.
  let heldContext: Block | undefined;
  const pushUser = (target: Block[], block: Block) => {
    target.push(block);
    if (heldContext) target.push(heldContext);
    heldContext = undefined;
  };
  let interrupted = false;
  const handle = (record: Record<string, any>) => {
    if (record.type === "stream_delta") {
      if (str(record.message_id) !== streamingId) {
        streaming = "";
        streamingId = str(record.message_id);
      }
      streaming += str(record.text) ?? "";
      return;
    }
    if (record.type === "tool_output_delta") {
      const toolCall = tools.get(String(record.tool_use_id));
      if (toolCall && !toolCall.result)
        toolCall.liveOutput = (toolCall.liveOutput ?? "") + (str(record.text) ?? "");
      return;
    }
    if (record.type === "assistant" || record.type === "result") {
      streaming = "";
      streamingId = undefined;
    }
    if (record.type === "assistant" || record.type === "user" || record.type === "result")
      stall = undefined;
    if (record.type === "assistant" || (record.type === "result" && !record.is_error))
      signIn = undefined;
    if (record.type === "auth_required") {
      signIn = {
        agent: str(record.agent) ?? "The agent",
        host: str(record.host),
        login: str(record.login) ?? "",
        detail: str(record.detail),
      };
      blocks.push({
        kind: "note",
        icon: "stall",
        text:
          `${agentName(signIn.agent)} needs you to sign in again` +
          `${signIn.host ? ` on ${signIn.host}` : ""} — the turn was paused, not lost`,
      });
      return;
    }
    if (record.type === "loop") {
      const reason = str(record.reason) ?? "the agent is repeating itself";
      blocks.push({
        kind: "note",
        icon: "stall",
        text:
          record.level === "stopped"
            ? `Loop guard stopped the turn: ${reason}`
            : `Loop guard: ${reason}`,
      });
      return;
    }
    if (record.type === "stalled") {
      if (record.resolved) {
        stall = undefined;
        return;
      }
      const waitingOn = (Array.isArray(record.waiting_on) ? record.waiting_on : []).filter(
        (data: unknown): data is string => typeof data === "string",
      );
      stall = {
        seconds: num(record.seconds) ?? 0,
        waitingOn,
        host: str(record.host),
        killAfter: num(record.kill_after),
      };
      blocks.push({
        kind: "note",
        icon: "stall",
        text:
          `No output for ${fmtMinutes(stall.seconds)}` +
          (waitingOn.length
            ? ` — waiting on ${waitingOn.join(", ")}`
            : " — the model's response stopped arriving"),
      });
      return;
    }
    const at = stamp(record);
    if (thought && at != null) {
      if (at > thought.at) thought.b.durationMs = at - thought.at;
      thought = undefined;
    }
    if (hidden(record)) {
      if (record.type === "rate_limit_event") {
        const info = isRecord(record.rate_limit_info) ? record.rate_limit_info : {};
        const status = str(info.status);
        warning =
          status && status !== "allowed"
            ? {
                status,
                window: str(info.rateLimitType),
                resetsAt: num(info.resetsAt) ? (info.resetsAt as number) : undefined,
              }
            : undefined;
      }
      return;
    }
    const parentId = str(record.parent_tool_use_id);
    const parent = parentId ? tools.get(parentId) : undefined;
    const target = parent ? parent.children : blocks;

    switch (record.type) {
      case "system": {
        if (isRecord(record.warning) && record.warning.type === "stderr")
          target.push({ kind: "plain", level: "stderr", text: plainText(record.warning) });
        if (record.subtype === "imported") {
          target.push({
            kind: "imported",
            cwd: str(record.cwd),
            branch: str(record.git_branch) ?? str(record.branch),
            timestamp: str(record.timestamp),
          });
          break;
        }
        if (record.subtype === "subagent") {
          const what =
            { started: "started", completed: "finished", failed: "failed" }[
              str(record.event) ?? ""
            ] ??
            str(record.event) ??
            "";
          target.push({
            kind: "note",
            icon: "agent",
            text:
              ["Sub-agent", str(record.agent_name), what].filter(Boolean).join(" ") +
              `${str(record.description) ? ` — ${record.description}` : ""}` +
              `${str(record.model) ? ` (${record.model})` : ""}`,
          });
          break;
        }
        if (record.subtype === "skill") {
          target.push({
            kind: "note",
            icon: "skill",
            text: `Skill ${str(record.skill) ?? ""} invoked`,
          });
          break;
        }
        if (record.subtype === "task_started") {
          // A sub-agent already has its own tool card, so only note the others.
          if (tools.has(str(record.tool_use_id) ?? "")) break;
          const what = str(record.description) ?? str(record.task_type);
          target.push({
            kind: "note",
            icon: "agent",
            text: "Background task started",
            ...(what ? { detail: what.slice(0, 4000) } : {}),
          });
          break;
        }
        if (record.subtype === "task_notification") {
          const status = str(record.status) ?? "";
          const what =
            { completed: "finished", failed: "failed", stopped: "stopped" }[status] ??
            (status || "updated");
          const summary = str(record.summary)?.trim();
          target.push({
            kind: "note",
            icon: "agent",
            text: `Background task ${what}`,
            ...(summary ? { detail: summary.slice(0, 4000) } : {}),
          });
          break;
        }
        if (QUIET_SYSTEM.has(str(record.subtype) ?? "")) break;
        if (record.subtype === "hook_response") {
          const failed =
            (num(record.exit_code) ?? 0) !== 0 ||
            ["error", "blocked", "cancelled"].includes(str(record.outcome) ?? "");
          if (failed)
            target.push({
              kind: "note",
              icon: "skill",
              text:
                `Hook ${str(record.hook_name) ?? str(record.hook_event) ?? ""} ` +
                `${str(record.outcome) ?? `exited ${record.exit_code}`}` +
                `${str(record.stderr)?.trim() ? ` — ${str(record.stderr)!.trim().slice(0, 200)}` : ""}`,
            });
          break;
        }
        if (record.subtype !== "init") {
          raw(target, record);
          break;
        }
        const next: Header = {
          model: str(record.model),
          cwd: str(record.cwd),
          permissionMode: str(record.permissionMode) ?? str(record.permission_mode),
        };
        if (!seenInit) {
          seenInit = true;
          Object.assign(header, next);
          break;
        }
        const changed =
          (next.model && next.model !== header.model) || (next.cwd && next.cwd !== header.cwd);
        if (changed) target.push({ kind: "init", ...next });
        if (next.model) header.model = next.model;
        if (next.cwd) header.cwd = next.cwd;
        if (next.permissionMode) header.permissionMode = next.permissionMode;
        break;
      }
      case "user": {
        // Agent-injected context (skill bodies, etc.) is for the model, not the chat.
        if (record.isMeta === true || record.isSynthetic === true) break;
        const content = isRecord(record.message) ? record.message.content : undefined;
        if (typeof content === "string") {
          if (!parent && isInterruptMarker(content)) {
            interrupted = true;
            break;
          }
          if (!parent && isHandoffResend(content)) break;
          if (!parent && content)
            pushUser(target, {
              kind: "user",
              text: stripFilesNote(stripContext(content)),
              ...takeFiles(),
            });
          break;
        }
        const imgs = parent ? [] : imageParts(content);
        const firstUser = target.length;
        for (const part of Array.isArray(content) ? content : []) {
          if (!isRecord(part)) continue;
          if (part.type === "image") {
            if (parent) raw(target, part, "user/image");
          } else if (part.type === "text") {
            if (!parent && typeof part.text === "string" && isInterruptMarker(part.text)) {
              interrupted = true;
              continue;
            }
            if (!parent && typeof part.text === "string" && isHandoffResend(part.text)) continue;
            if (!parent && typeof part.text === "string" && part.text)
              pushUser(target, {
                kind: "user",
                text: stripFilesNote(stripContext(part.text)),
                ...takeFiles(),
              });
          } else if (part.type === "tool_result") {
            const toolCall = tools.get(String(part.tool_use_id));
            const res = { text: resultText(part.content), isError: !!part.is_error };
            if (toolCall) {
              toolCall.result = res;
              if (at != null) toolCall.endedAt = at;
            } else if (res.text) target.push({ kind: "plain", level: "text", text: res.text });
          } else raw(target, part, `user/${str(part.type) ?? "part"}`);
        }
        if (imgs.length) {
          const ub = target.slice(firstUser).find((block) => block.kind === "user");
          if (ub && ub.kind === "user") ub.images = imgs;
          else pushUser(target, { kind: "user", text: "", images: imgs, ...takeFiles() });
        }
        break;
      }
      case "assistant": {
        const content = isRecord(record.message) ? record.message.content : undefined;
        if (typeof content === "string") {
          if (content) target.push({ kind: "assistant", text: content });
          break;
        }
        for (const part of Array.isArray(content) ? content : []) {
          if (!isRecord(part)) continue;
          if (part.type === "text") {
            if (typeof part.text === "string" && part.text)
              target.push({ kind: "assistant", text: part.text });
          } else if (part.type === "thinking") {
            if (typeof part.thinking === "string" && part.thinking.trim()) {
              const data: Extract<Block, { kind: "thinking" }> = {
                kind: "thinking",
                text: part.thinking,
              };
              target.push(data);
              if (at != null) thought = { b: data, at };
            }
          } else if (part.type === "redacted_thinking") continue;
          else if (part.type === "tool_use") {
            const toolCall: ToolCall = {
              kind: "tool",
              id: String(part.id ?? `anon-${tools.size}`),
              name: str(part.name) ?? "tool",
              input: isRecord(part.input) ? part.input : {},
              children: [],
            };
            const parseDisplayItem = parseDisplay(part.display);
            if (parseDisplayItem) toolCall.display = parseDisplayItem;
            if (at != null) toolCall.startedAt = at;
            tools.set(toolCall.id, toolCall);
            target.push(toolCall);
          } else raw(target, part, `assistant/${str(part.type) ?? "part"}`);
        }
        break;
      }
      case "result": {
        const recordItem = isRecord(record.usage) ? record.usage : {};
        const failed = !!record.is_error || (!!record.subtype && record.subtype !== "success");
        const stopped = interrupted;
        interrupted = false;
        const errorText = record.is_error ? str(record.result) : undefined;
        // The CLI also posts a failure like a usage limit as the turn's reply; show it once.
        const last = target[target.length - 1];
        if (
          errorText &&
          (last?.kind === "assistant" || last?.kind === "plain") &&
          last.text.trim() === errorText.trim()
        )
          target.pop();
        target.push({
          kind: "result",
          isError: failed && !stopped,
          stopped: stopped || undefined,
          costUsd: num(record.total_cost_usd) ?? num(record.cost_usd),
          durationMs: num(record.duration_ms),
          inputTokens:
            (num(recordItem.input_tokens) ?? 0) +
            (num(recordItem.cache_read_input_tokens) ?? 0) +
            (num(recordItem.cache_creation_input_tokens) ?? 0),
          outputTokens: num(recordItem.output_tokens),
          text: errorText && localizeResets(errorText, at ?? Date.now()),
          premiumRequests: num(record.premium_requests),
        });
        break;
      }
      case "permission_request": {
        const requestId = str(record.request_id);
        if (!requestId) {
          raw(target, record);
          break;
        }
        const permissionBlock: PermissionBlock = {
          kind: "permission",
          requestId,
          toolName: str(record.tool_name) ?? "tool",
          input: isRecord(record.input) ? record.input : {},
          toolUseId: str(record.tool_use_id),
        };
        perms.set(requestId, permissionBlock);
        const call = permissionBlock.toolUseId ? tools.get(permissionBlock.toolUseId) : undefined;
        if (call && !call.permission) call.permission = permissionBlock;
        else target.push(permissionBlock);
        break;
      }
      case "permission_response": {
        const permissionBlock = perms.get(String(record.request_id));
        if (permissionBlock)
          permissionBlock.response = {
            behavior: str(record.behavior) ?? "allow",
            message: str(record.message),
            answers: isRecord(record.answers)
              ? (Object.fromEntries(
                  Object.entries(record.answers).filter(([, value]) => typeof value === "string"),
                ) as Record<string, string>)
              : undefined,
          };
        break;
      }
      case "switchboard_media": {
        const items: SharedMedia[] = [];
        for (const value of Array.isArray(record.media) ? record.media : []) {
          if (
            !isRecord(value) ||
            (value.type !== "image" &&
              value.type !== "video" &&
              value.type !== "audio" &&
              value.type !== "view" &&
              value.type !== "file") ||
            !isRecord(value.source)
          )
            continue;
          const src = value.source;
          const fileName = str(value.name) ?? str(record.name) ?? "file";
          const url =
            src.type === "stored" && typeof src.id === "string" && /^[0-9a-f]{64}$/.test(src.id)
              ? `/api/${value.type === "view" ? "views" : "images"}/${src.id}` +
                `${value.type === "file" ? `?name=${encodeURIComponent(fileName)}` : ""}`
              : src.type === "base64" && typeof src.data === "string"
                ? `data:${str(src.media_type) ?? ""};base64,${src.data}`
                : undefined;
          // A 3D model rides the wire as a file; the chat shows it in a viewer.
          const model = value.type === "file" && isModelName(fileName);
          if (url)
            items.push({
              kind: model ? "model" : value.type,
              src: url,
              mediaType: str(src.media_type),
              ...(value.type === "file" || value.type === "audio" || value.type === "view"
                ? { name: fileName, size: num(value.size) }
                : {}),
              ...(value.type === "view" && str(value.view) ? { view: str(value.view) } : {}),
            });
        }
        target.push({
          kind: "media",
          caption: str(record.caption) || undefined,
          name: str(record.name),
          items,
        });
        break;
      }
      case "switchboard_files":
        attached = (Array.isArray(record.files) ? record.files : [])
          .filter(isRecord)
          .map((record: Record<string, any>) => ({
            name: str(record.name) ?? "file",
            size: Number(record.size) || undefined,
            mediaType: str(record.media_type),
            href:
              typeof record.id === "string" && /^[0-9a-f]{64}$/.test(record.id)
                ? `/api/images/${record.id}?name=${encodeURIComponent(str(record.name) ?? "file")}`
                : undefined,
          }));
        break;
      case "switchboard_injected":
        target.push({
          kind: "injected",
          roleId: str(record.role_id) ?? "",
          memoryIds: Array.isArray(record.memory_ids) ? record.memory_ids : [],
          bytes: Number(record.bytes) || 0,
        });
        break;
      case "switchboard_context": {
        const notes = (Array.isArray(record.notes) ? record.notes : [])
          .filter(isRecord)
          .map((record: Record<string, any>) => ({
            id: record.id,
            author_title: str(record.author_title),
            body_md: str(record.body_md) ?? "",
          }));
        if (heldContext) target.push(heldContext);
        heldContext = { kind: "context", notes };
        break;
      }
      case "stderr":
        target.push({ kind: "plain", level: "stderr", text: plainText(record) });
        break;
      case "text":
        target.push({ kind: "plain", level: "text", text: plainText(record) });
        break;
      default:
        raw(target, record);
    }
  };

  for (const se of Array.isArray(events) ? events : []) {
    const eventItem = se?.event;
    if (!isRecord(eventItem)) continue;
    const first = blocks.length;
    try {
      handle(eventItem);
    } catch {
      raw(blocks, eventItem, "unparseable event");
    }
    for (let i = first; i < blocks.length; i++) seqs.set(blocks[i], se.seq);
  }
  markViews(blocks);
  if (attached?.length) blocks.push({ kind: "user", text: "", files: attached });
  if (heldContext) blocks.push(heldContext);
  for (const pendingMsg of pending) {
    blocks.push({
      kind: "user",
      text: pendingMsg.text,
      images: pendingMsg.images?.length ? pendingMsg.images : undefined,
      files: pendingMsg.files?.length ? pendingMsg.files : undefined,
      pending: true,
    });
    if (pendingMsg.notes) blocks.push({ kind: "context", notes: [], injecting: pendingMsg.notes });
  }
  return {
    blocks,
    header,
    warning,
    stall,
    signIn,
    seqs,
    streaming: streaming || undefined,
    streamingId: streaming ? streamingId : undefined,
    pendingPermissions: [...perms.values()]
      .filter((permissionBlock) => !permissionBlock.response)
      .map((permissionBlock) => permissionBlock.requestId),
    pendingQuestion: [...perms.values()].find(
      (permissionBlock) =>
        !permissionBlock.response &&
        (permissionBlock.toolName === "AskUserQuestion" ||
          permissionBlock.toolName === DELETE_CHATS ||
          permissionBlock.toolName === COMPRESS),
    ),
  };
}
