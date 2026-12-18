import { useState } from "react";
import { InjectionChip } from "./ChatMemory";
import { AlertTriangle, Bot, ChevronRight, Cpu, FolderOpen, Sparkles } from "lucide-react";
import { cn } from "@/lib/util";
import { ModelTile } from "./ModelTile";
import { ViewCard } from "./ViewCard";
import { FileChip } from "./Composer";
import SlackQuote from "./SlackQuote";
import { splitSlackLinks } from "./unfurl";
import Markdown from "@/components/ui/Markdown";
import { SuccessTick } from "@/components/ui/SuccessTick";
import PermissionCard from "./PermissionCard";
import QuestionCard from "./QuestionCard";
import DeleteChatsCard, { DELETE_CHATS } from "./DeleteChatsCard";
import CompressCard, { COMPRESS } from "./CompressCard";
import CompressNote, { parseCompressNote } from "./CompressNote";
import ToolCard from "./ToolCard";
import { type SendToTab, SendAction } from "./SendMenu";
import { type RowCtx, Rows } from "./ChatRows";
import { ContextCard, ImportedDivider } from "./ContextCard";
import { fmtDuration, fmtTokens } from "./traceFormat";
import { type Block, type Item } from "@/types/trace";

export function AssistantText({
  text,
  onSend,
  live,
}: {
  text: string;
  onSend?: SendToTab;
  live?: boolean;
}) {
  return (
    <div className="group/msg relative flex gap-2.5">
      <span
        aria-hidden
        className={cn("mt-px shrink-0 select-none text-accent", live && "animate-pulse")}
      >
        ●
      </span>
      <div className="min-w-0 flex-1">
        <Markdown variant="transcript" text={text} />
      </div>
      {!live && <SendAction text={text} onSend={onSend} />}
    </div>
  );
}
function Thinking({ data: data }: { data: Extract<Block, { kind: "thinking" }> }) {
  const count = data.durationMs != null ? Math.max(1, Math.round(data.durationMs / 1000)) : 0;
  return (
    <details
      className={
        "transcript-thinking group/th ml-1 border-l-2 border-line pl-3 text-xs " +
        "italic text-ink-3"
      }
    >
      <summary className="flex items-center gap-1 py-px hover:text-ink-2">
        <ChevronRight
          size={11}
          className="shrink-0 not-italic transition-transform group-open/th:rotate-90"
        />
        {count ? `Thought for ${count}s` : "Thinking"}
      </summary>
      <div className="mt-1 whitespace-pre-wrap pb-1 leading-relaxed text-ink-3">{data.text}</div>
    </details>
  );
}
function ResultLine({ data: data }: { data: Extract<Block, { kind: "result" }> }) {
  const parts = [
    data.durationMs != null ? fmtDuration(data.durationMs) : "",
    data.premiumRequests != null ? `${data.premiumRequests} premium req. (session)` : "",
  ].filter(Boolean);
  const muted = [
    data.costUsd != null ? `$${data.costUsd.toFixed(4)}` : "",
    data.inputTokens ? `${fmtTokens(data.inputTokens)} in` : "",
    data.outputTokens ? `${fmtTokens(data.outputTokens)} out` : "",
  ].filter(Boolean);
  if (data.stopped) {
    const detail = [...parts, ...(data.costUsd != null ? ["$" + data.costUsd.toFixed(2)] : [])];
    return (
      <div
        className="flex items-center gap-2 rounded-[10px] border border-warn/35 bg-warn/10 px-3 py-2 font-mono text-[13px]"
        data-testid="stopped-banner"
      >
        <span
          aria-hidden
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] bg-warn/20"
        >
          <span className="h-1.5 w-1.5 rounded-[1px] bg-warn" />
        </span>
        <span className="min-w-0">
          <b className="font-bold text-warn">Stopped by you</b>
          {detail.length > 0 && <span className="text-warn/70"> · {detail.join(" · ")}</span>}
        </span>
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex flex-wrap items-baseline gap-x-2 text-2xs",
        data.isError ? "text-err" : "text-ink-3",
      )}
    >
      <span className={data.isError ? "text-err" : "inline-flex items-center gap-1 text-ok/80"}>
        {data.isError ? (
          "✗ failed"
        ) : (
          <>
            <SuccessTick size={11} />
            done
          </>
        )}
      </span>
      {parts.map((part) => (
        <span
          key={part}
          title={
            part.includes("premium")
              ? "GitHub Copilot premium requests used by this session so far"
              : undefined
          }
        >
          · {part}
        </span>
      ))}
      {muted.map((text) => (
        <span key={text} className="text-ink-4">
          · {text}
        </span>
      ))}
      {data.text && <span className="basis-full text-err">{data.text}</span>}
    </div>
  );
}
export function BlockView({
  block: block,
  ctx,
  inGroup,
}: {
  block: Block;
  ctx: RowCtx;
  inGroup?: boolean;
}) {
  const { answer, cwd, onImage, onSend } = ctx;
  switch (block.kind) {
    case "init":
      return (
        <div className="flex flex-wrap items-center gap-x-3 text-2xs text-ink-4">
          <span>Changed</span>
          {block.model && (
            <span className="flex items-center gap-1">
              <Cpu size={11} />
              {block.model}
            </span>
          )}
          {block.cwd && (
            <span className="flex min-w-0 items-center gap-1">
              <FolderOpen size={11} />
              <span className="truncate">{block.cwd}</span>
            </span>
          )}
        </div>
      );
    case "user": {
      // The hub's compress messages show as a short note; the raw text stays one tap away.
      const note = parseCompressNote(block.text);
      if (note) return <CompressNote note={note} text={block.text} />;
      // A message with Slack links shows those messages themselves, not their URLs.
      const slack = splitSlackLinks(block.text);
      return (
        <div
          className={cn(
            "group/msg relative flex gap-2.5 rounded-md border border-line bg-white/[0.035] " +
              "px-3 py-2 text-ink",
            block.pending && "opacity-60 motion-safe:animate-slide-up",
          )}
        >
          <span aria-hidden className="shrink-0 select-none text-ink-4">
            ›
          </span>
          <div className="min-w-0 flex-1">
            {block.images?.length ? (
              <div className="mb-1.5 flex flex-wrap gap-2">
                {block.images.map((src, i) => (
                  <img
                    key={i}
                    src={src}
                    alt="Attachment"
                    className={
                      "max-h-40 max-w-[min(15rem,100%)] cursor-zoom-in rounded border " +
                      "border-line-strong object-cover"
                    }
                    onClick={() => onImage(src)}
                  />
                ))}
              </div>
            ) : null}
            {block.files?.length ? (
              <div className="mb-1.5 flex flex-wrap gap-2">
                {block.files.map((file, i) => (
                  <FileChip key={i} name={file.name} size={file.size} href={file.href} />
                ))}
              </div>
            ) : null}
            {slack.actions.map((actionItem) => (
              <div key={actionItem.url} className="mb-1.5">
                <SlackQuote action={actionItem} nodeId={ctx.nodeId} projectId={ctx.projectId} />
              </div>
            ))}
            {slack.rest && <div className="whitespace-pre-wrap break-words">{slack.rest}</div>}
          </div>
          {!block.pending && block.text && <SendAction text={block.text} onSend={onSend} />}
        </div>
      );
    }
    case "assistant":
      return <AssistantText text={block.text} onSend={onSend} />;
    case "thinking":
      return <Thinking data={block} />;
    case "tool":
      if (block.name === "Skill") return <SkillRow input={block.input} />;
      if (block.name === "AskUserQuestion" && block.permission)
        return <QuestionCard permissionBlock={block.permission} onAnswer={answer} />;
      if (block.name === DELETE_CHATS && block.permission)
        return <DeleteChatsCard permissionBlock={block.permission} onAnswer={answer} />;
      if (block.name === COMPRESS && block.permission)
        return <CompressCard permissionBlock={block.permission} onAnswer={answer} />;
      return (
        <ToolCard
          toolCall={block}
          cwd={cwd}
          answer={answer}
          defaultOpen={inGroup ? false : undefined}
          renderChildren={(blocksItem) => <Rows blocks={blocksItem} ctx={ctx} />}
        />
      );
    case "permission":
      if (block.toolName === "AskUserQuestion")
        return <QuestionCard permissionBlock={block} onAnswer={answer} />;
      if (block.toolName === DELETE_CHATS)
        return <DeleteChatsCard permissionBlock={block} onAnswer={answer} />;
      if (block.toolName === COMPRESS)
        return <CompressCard permissionBlock={block} onAnswer={answer} />;
      return <PermissionCard permissionBlock={block} onAnswer={answer} cwd={cwd} />;
    case "result":
      return <ResultLine data={block} />;
    case "media":
      return (
        <figure className="space-y-1.5">
          <div className="flex flex-wrap gap-2">
            {block.items.map((item, i) =>
              item.kind === "file" ? (
                <FileChip key={i} name={item.name ?? "File"} size={item.size} href={item.src} />
              ) : item.kind === "view" ? (
                <ViewCard
                  key={i}
                  item={item}
                  title={block.caption ?? item.name ?? "View"}
                  sessionId={ctx.sessionId ?? ""}
                />
              ) : item.kind === "model" ? (
                <ModelTile key={i} item={item} label={block.caption ?? item.name ?? "model"} />
              ) : item.kind === "video" ? (
                <video
                  key={i}
                  src={item.src}
                  controls
                  preload="metadata"
                  className="max-h-80 max-w-full rounded border border-line-strong bg-black"
                />
              ) : item.kind === "audio" ? (
                <audio
                  key={i}
                  src={item.src}
                  controls
                  preload="metadata"
                  className="w-80 max-w-full"
                  title={item.name}
                />
              ) : (
                <img
                  key={i}
                  src={item.src}
                  alt={block.caption ?? block.name ?? "Screenshot"}
                  className={
                    "max-h-80 max-w-[min(32rem,100%)] cursor-zoom-in rounded border " +
                    "border-line-strong object-contain"
                  }
                  onClick={() => onImage(item.src)}
                />
              ),
            )}
          </div>
          {block.items.some((item) => item.kind !== "view") &&
            (block.caption || (block.name && block.items.some((item) => item.kind !== "file"))) && (
              <figcaption className="text-2xs text-ink-3">{block.caption ?? block.name}</figcaption>
            )}
        </figure>
      );
    case "injected":
      return (
        <InjectionChip roleId={block.roleId} memoryIds={block.memoryIds} bytes={block.bytes} />
      );
    case "context":
      return <ContextCard notes={block.notes} injecting={block.injecting} />;
    case "imported":
      return <ImportedDivider data={block} />;
    case "note":
      return <NoteRow block={block} />;
    case "plain":
      return (
        <pre
          className={cn(
            "whitespace-pre-wrap break-words rounded-md border px-2.5 py-1.5 font-mono text-xs",
            block.level === "stderr"
              ? "border-err/50 bg-err/20 text-err"
              : "border-line bg-black/20 text-ink-2",
          )}
        >
          {block.text}
        </pre>
      );
    case "raw":
      return (
        <details className="text-2xs text-ink-4">
          <summary className="cursor-pointer">Raw event: {block.label}</summary>
          <pre
            className={
              "mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded border " +
              "border-line bg-black/30 p-2 text-ink-2"
            }
          >
            {block.json}
          </pre>
        </details>
      );
    default:
      return null;
  }
}
export const dense = (it: Item) =>
  it.kind === "group" ||
  it.block.kind === "tool" ||
  it.block.kind === "thinking" ||
  it.block.kind === "note" ||
  it.block.kind === "context" ||
  it.block.kind === "permission";

// A skill the agent loaded: one flat amber line so it's easy to spot in the transcript.
function SkillRow({ input }: { input: Record<string, unknown> }) {
  const full = typeof input.skill === "string" ? input.skill : "";
  const [plugin, name] = full.includes(":") ? full.split(":", 2) : ["", full];
  return (
    <div className="flex items-center gap-2 px-1.5 text-2xs text-warn">
      <span className="w-[13px] shrink-0" />
      <Sparkles size={12} className="shrink-0" />
      <span className="shrink-0">Using skill</span>
      <span className="truncate font-mono text-ink-2">{name || "unknown"}</span>
      {plugin && plugin !== name && <span className="shrink-0 text-ink-4">{plugin}</span>}
    </div>
  );
}

function NoteRow({ block }: { block: Extract<Block, { kind: "note" }> }) {
  const [open, setOpen] = useState(false);
  const Icon = block.icon === "agent" ? Bot : block.icon === "stall" ? AlertTriangle : Cpu;
  const tone = block.icon === "stall" ? "text-warn" : "text-ink-3";
  const lead = (
    <>
      <span className="flex w-[13px] shrink-0 items-center justify-center">
        {block.detail && (
          <ChevronRight size={10} className={cn("transition-transform", open && "rotate-90")} />
        )}
      </span>
      <Icon size={12} className="shrink-0" />
      <span className="shrink-0">{block.text}</span>
    </>
  );
  if (!block.detail)
    return <div className={cn("flex items-center gap-2 px-1.5 text-2xs", tone)}>{lead}</div>;
  return (
    <div className={tone}>
      <button
        className="flex w-full min-w-0 items-center gap-2 px-1.5 text-left text-2xs hover:text-ink-2"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        {lead}
        {!open && <span className="min-w-0 flex-1 truncate text-ink-4">{block.detail}</span>}
      </button>
      {open && (
        <pre
          className={
            "mb-1 ml-[1.1rem] mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words " +
            "border-l border-line pl-3 font-mono text-2xs text-ink-3"
          }
        >
          {block.detail}
        </pre>
      )}
    </div>
  );
}
