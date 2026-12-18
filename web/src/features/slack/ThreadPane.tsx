import { MessageSquarePlus, Bell, BellRing, X, Hash } from "lucide-react";
import { cn } from "@/lib/util";
import { type View } from "./PaneParts";
import { type SlackMessage } from "@/types/slackConversation";
import { MessageRow } from "./MessageRow";
import { MessageList } from "./MessageList";
import { Composer } from "./SlackComposer";
import { Skeleton } from "./PaneParts";
import { ReactCtx } from "./slackContext";
import { where } from "./conversationNames";
import { ChannelIcon } from "./Avatars";

interface ThreadPaneProps {
  thread: { channel: string; ts: string; messages: SlackMessage[] | null } | null;
  nodeId: string;
  threadWatched: boolean;
  threadLabel: string;
  threadChannelLabel: string | undefined;
  threadChan: import("@/types/slackConversation").SlackChannel | undefined;
  mobile: boolean;
  narrow: boolean;
  listMode: boolean;
  threadW: number | undefined;
  setThreadW: (width: number) => void;
  onClose: () => void;
  onToggleWatch: () => void;
  chatAbout: (label: string, channel: string, ms: SlackMessage[]) => void;
  onLink: (channel: string, slackMessage: SlackMessage, kind: "open" | "copy") => Promise<void>;
  onSend: (text: string, broadcast?: boolean) => Promise<void>;
}

export function ThreadPane({
  thread,
  nodeId,
  threadWatched,
  threadLabel,
  threadChannelLabel,
  threadChan,
  mobile,
  narrow,
  listMode,
  threadW,
  setThreadW,
  onClose,
  onToggleWatch,
  chatAbout,
  onLink,
  onSend,
}: ThreadPaneProps) {
  if (!thread) return null;

  return (
    <aside
      aria-label="Thread"
      style={
        !mobile && !narrow && !listMode && threadW
          ? { width: `${threadW}rem`, maxWidth: "none", minWidth: 0 }
          : undefined
      }
      className={cn(
        "flex min-h-0 flex-col bg-[var(--sk-main)]",
        mobile && "sk-pane",
        mobile
          ? "absolute inset-0 z-30 min-w-0 overflow-x-hidden"
          : listMode || narrow
            ? "relative min-w-0 flex-1 border-l border-[var(--sk-line)]"
            : "relative w-[38%] min-w-[23rem] max-w-[46rem] shrink-0 border-l " +
              "border-[var(--sk-line)]",
      )}
    >
      {!mobile && !narrow && !listMode && (
        <div
          className="absolute left-0 top-0 bottom-0 w-1 bg-transparent hover:bg-[var(--sk-line)] cursor-col-resize"
          style={{ minWidth: "8px" }}
        >
          <div
            className="w-full h-full"
            onMouseDown={(e) => {
              e.preventDefault();
              const startX = e.clientX;
              const startW = threadW ?? 30;
              const onMove = (moveEvent: MouseEvent) => {
                const delta = (moveEvent.clientX - startX) / 16;
                setThreadW(Math.max(20, Math.min(56, startW + delta)));
              };
              const onUp = () => {
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
              };
              window.addEventListener("mousemove", onMove);
              window.addEventListener("mouseup", onUp);
            }}
          />
        </div>
      )}
      <div className="sk-header flex shrink-0 items-center gap-2 px-3 py-2 border-b border-[var(--sk-line)]">
        <div className="flex min-w-0 items-baseline gap-2 max-md:flex-col max-md:gap-0">
          <span className="text-[1.125rem] font-black leading-6 text-[var(--sk-text)]">Thread</span>
          <span className="max-w-full truncate text-[0.8125rem] text-[var(--sk-muted)]">
            {mobile && threadChannelLabel ? `Message in ${threadChannelLabel}` : threadLabel}
          </span>
        </div>
        <div className="ml-auto flex items-center gap-1">
          {thread.messages?.[0] && (
            <button
              title="Start a chat with this thread"
              aria-label="Chat about it"
              className={
                "inline-flex h-7 items-center gap-1.5 rounded-md border max-md:h-9 max-md:w-9 " +
                "max-md:justify-center max-md:px-0 " +
                "border-[var(--sk-line)] px-2 text-3xs font-bold text-[var(--sk-text)] " +
                "hover:bg-[var(--sk-tint)]"
              }
              onClick={() => chatAbout(threadLabel, thread.channel, thread.messages!)}
            >
              <MessageSquarePlus size={13} />
              <span className="max-md:hidden">Chat about it</span>
            </button>
          )}
          <button
            className={cn("sk-icon-btn", threadWatched && "text-[var(--sk-link)]")}
            aria-pressed={threadWatched}
            data-track="Notify me about this thread"
            aria-label={
              threadWatched ? "Stop notifying me about this thread" : "Notify me about every reply"
            }
            title={
              threadWatched
                ? "Notifying you about every reply · click to stop"
                : "Notify me about every reply"
            }
            onClick={onToggleWatch}
          >
            {threadWatched ? <BellRing size={16} /> : <Bell size={16} />}
          </button>
          {!mobile && (
            <button className="sk-icon-btn" aria-label="Close thread" onClick={onClose}>
              <X size={16} />
            </button>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-2">
        {thread.messages ? (
          <>
            <ReactCtx.Provider value={{ nodeId, channel: thread.channel }}>
              {thread.messages[0] && (
                <div className="max-md:pb-3">
                  <MessageRow slackMessage={thread.messages[0]} compact={false} actions={false} />
                </div>
              )}
              {thread.messages.length > 1 && (
                <div
                  className={
                    "mx-5 my-2 flex items-center gap-3 text-3xs text-[var(--sk-muted)] " +
                    "max-md:mx-0 max-md:my-3 max-md:border-y max-md:border-[var(--sk-line)] " +
                    "max-md:px-3 max-md:py-1.5 max-md:text-[0.8125rem]"
                  }
                >
                  {thread.messages.length - 1} {thread.messages.length === 2 ? "reply" : "replies"}
                  <div className="h-px flex-1 bg-[var(--sk-line)] max-md:hidden" />
                </div>
              )}
              <MessageList
                messages={thread.messages.slice(1)}
                outboxFor={{ channel: thread.channel, threadTs: thread.ts }}
                days={false}
                onChat={(slackMessage) => chatAbout(threadLabel, thread.channel, [slackMessage])}
                onLink={(slackMessage, kind) => onLink(thread.channel, slackMessage, kind)}
              />
              <div className="pt-2">
                <Composer
                  inline
                  nodeId={nodeId}
                  key={`${thread.channel}:${thread.ts}`}
                  draftKey={`slack.${nodeId}:${thread.channel}:${thread.ts}`}
                  placeholder="Reply…"
                  alsoSendTo={threadChannelLabel}
                  onSend={onSend}
                />
              </div>
            </ReactCtx.Provider>
          </>
        ) : (
          <Skeleton />
        )}
      </div>
    </aside>
  );
}
