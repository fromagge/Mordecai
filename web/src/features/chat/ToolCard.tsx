import { createContext, lazy, memo, Suspense, useContext, useState, type ReactNode } from "react";
import { Check, ChevronRight, Loader2, ShieldQuestion, X } from "lucide-react";
import { cn } from "@/lib/util";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import { PermissionControls, type Answer } from "./PermissionCard";
import { DIFFY, SUBAGENT, Output } from "./ToolOutput";
import { ToolInput } from "./ToolInput";
import type { Block, ToolCall } from "@/types/trace";
import { fmtShort } from "./traceFormat";
import { toolDuration, toolLabel } from "./toolSummary";
import { ServiceIcon } from "@/components/ui/serviceIcons";

const DiffView = lazy(() => import("@/features/github/DiffView"));
export const Diff = (data: { oldText: string; newText: string; path?: string }) => (
  <Suspense
    fallback={
      <pre className="rounded-md border border-line bg-black/30 p-2 text-xs text-ink-3">
        {data.newText.slice(0, 400)}
      </pre>
    }
  >
    <DiffView {...data} />
  </Suspense>
);
export const ToolLive = createContext(false);
function PermissionBadge({
  permissionBlock: permissionBlock,
  sent,
}: {
  permissionBlock: NonNullable<ToolCall["permission"]>;
  sent: string | null;
}) {
  const text = permissionBlock.response?.behavior ?? sent;
  if (!text)
    return (
      <span className="pill pill-warn">
        <ShieldQuestion size={11} />
        Approval needed
      </span>
    );
  return (
    <span className={cn("shrink-0 text-2xs", text === "deny" ? "text-err" : "text-ok/80")}>
      {text === "deny" ? "Denied" : "Allowed"}
    </span>
  );
}
export function StatusMark({
  running,
  error,
  done,
}: {
  running: boolean;
  error?: boolean;
  done: boolean;
}) {
  if (error) return <X size={13} aria-label="Failed" className="shrink-0 text-err" />;
  if (done) return <Check size={13} aria-label="Done" className="shrink-0 text-ok/80" />;
  if (running)
    return <Loader2 size={12} aria-label="Running" className="shrink-0 animate-spin text-warn" />;
  return (
    <span
      title="No result"
      className="h-1.5 w-1.5 shrink-0 rounded-full border border-line-strong"
    />
  );
}
type RenderChildren = (blocks: Block[]) => ReactNode;
function ToolCard({
  toolCall: toolCall,
  cwd,
  answer,
  renderChildren,
  defaultOpen,
}: {
  toolCall: ToolCall;
  cwd?: string;
  answer?: Answer;
  renderChildren?: RenderChildren;
  defaultOpen?: boolean;
}) {
  const live = useContext(ToolLive);
  const perm = toolCall.permission;
  const [openState, setOpen] = useState<boolean | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const pending = !!perm && !perm.response && !sent;
  const open = openState ?? (pending || (defaultOpen ?? DIFFY.has(toolCall.name)));
  const toolLabelItem = toolLabel(toolCall, cwd);
  const err = toolCall.result?.isError;
  const dur = toolDuration(toolCall);
  const origin =
    typeof toolCall.input?.__copilot_tool === "string" ? toolCall.input.__copilot_tool : undefined;
  const shell = toolLabelItem.service === "shell";
  const desc =
    shell && typeof toolCall.input?.description === "string" ? toolCall.input.description : "";

  if (toolLabelItem.muted && !pending) {
    return (
      <div>
        <button
          className={
            "flex max-w-full items-center gap-1.5 px-1.5 text-2xs text-ink-4 " + "hover:text-ink-3"
          }
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          title={toolCall.name}
        >
          <span className="flex w-[13px] shrink-0 items-center justify-center">
            <ChevronRight size={10} className={cn("transition-transform", open && "rotate-90")} />
          </span>
          <ServiceIcon service={toolLabelItem.service} size={10} className="!text-current" />
          <span className="shrink-0">{toolLabelItem.title}</span>
          {toolLabelItem.detail && <span className="min-w-0 truncate">{toolLabelItem.detail}</span>}
        </button>
        {open && (
          <div className="expand-in mb-1 ml-[1.1rem] mt-1 border-l border-line pl-3">
            <div>
              <ToolBody
                toolCall={toolCall}
                cwd={cwd}
                answer={answer}
                sent={sent}
                setSent={setSent}
                renderChildren={renderChildren}
              />
            </div>
          </div>
        )}
      </div>
    );
  }
  return (
    <div
      className={cn("rounded-md", pending && "border-l-2 border-warn/70 bg-warn/[0.05]")}
      data-tool={toolCall.name}
    >
      <button
        className={
          "flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-[3px] " +
          "text-left hover:bg-white/[0.035]"
        }
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={
          origin
            ? `${toolCall.name} (Copilot tool: ${origin})`
            : toolLabelItem.server
              ? `${toolLabelItem.server} · ${toolCall.name}`
              : toolCall.name
        }
      >
        <span className="flex w-[13px] shrink-0 items-center justify-center">
          <ChevronRight
            size={12}
            className={cn("text-ink-3 transition-transform", open && "rotate-90")}
          />
        </span>
        {shell ? (
          <span className="w-[13px] shrink-0 text-center font-semibold text-accent/80">$</span>
        ) : (
          <ServiceIcon service={toolLabelItem.service} className="shrink-0" />
        )}
        {shell ? (
          <span className="min-w-0 flex-1 truncate text-ink">
            {toolLabelItem.detail || toolLabelItem.title}
            {desc && <span className="text-ink-4"> # {desc}</span>}
          </span>
        ) : (
          <>
            <span className="shrink-0 text-ink">{toolLabelItem.title}</span>
            <span className="min-w-0 flex-1 truncate text-ink-3">{toolLabelItem.detail}</span>
          </>
        )}
        {SUBAGENT.has(toolCall.name) && toolCall.children.length > 0 && (
          <span className="shrink-0 text-2xs text-ink-4">{toolCall.children.length} events</span>
        )}
        {perm && <PermissionBadge permissionBlock={perm} sent={sent} />}
        {dur != null && (
          <span className="shrink-0 text-2xs tabular-nums text-ink-4">{fmtShort(dur)}</span>
        )}
        <StatusMark running={live} error={err} done={!!toolCall.result && !err} />
      </button>
      {open && (
        <div className="expand-in mb-2 ml-[1.1rem] mt-1 border-l border-line pl-3">
          <div>
            <ToolBody
              toolCall={toolCall}
              cwd={cwd}
              answer={answer}
              sent={sent}
              setSent={setSent}
              renderChildren={renderChildren}
            />
          </div>
        </div>
      )}
    </div>
  );
}
function ToolBody({
  toolCall: toolCall,
  cwd,
  answer,
  sent,
  setSent,
  renderChildren,
}: {
  toolCall: ToolCall;
  cwd?: string;
  answer?: Answer;
  sent: string | null;
  setSent: (text: string) => void;
  renderChildren?: RenderChildren;
}) {
  const err = toolCall.result?.isError;
  const perm = toolCall.permission;
  return (
    <div className="space-y-2 py-0.5">
      <ErrorBoundary compact label="tool input">
        <ToolInput name={toolCall.name} input={toolCall.input} cwd={cwd} />
      </ErrorBoundary>
      {perm && answer && (
        <PermissionControls
          permissionBlock={perm}
          onAnswer={answer}
          sent={sent}
          setSent={setSent}
        />
      )}
      {toolCall.children.length > 0 && renderChildren && (
        <div className="space-y-1.5">{renderChildren(toolCall.children)}</div>
      )}
      {!toolCall.result && toolCall.liveOutput && <Output text={toolCall.liveOutput} />}
      {toolCall.result && toolCall.result.text && (
        <Output text={toolCall.result.text} error={err} />
      )}
    </div>
  );
}
export default memo(ToolCard);
