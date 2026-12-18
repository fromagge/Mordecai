import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Bell, Check, CheckCheck } from "lucide-react";
import type { SlackInboxItem } from "@/types";
import { useIsMobile } from "@/lib/media";
import { cn } from "@/lib/util";
import { openSlackAt, slackNoteTitle } from "./slackNotes";
import { SlackIcon } from "@/components/ui/BrandIcons";
import { toastError } from "@/components/ui/Dialogs";
import { ago } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";
import { capitalize } from "@/lib/format/text";
import { api } from "@/api/client";
import { Emoji, EmojiCtx, withEmoji } from "./emoji";
import { previewLines } from "./slackFormat";

// Each workspace's custom emoji, as the Slack page caches them (sw.slack.emoji.<node>). A machine
// whose Slack page was never opened here asks its node once (the hub caches the answer).
const emojiByNode = new Map<string, Promise<Record<string, string>>>();
function customEmoji(nodeId: string): Promise<Record<string, string>> {
  let found = emojiByNode.get(nodeId);
  if (found) return found;
  const key = `sw.slack.emoji.${nodeId}`;
  let cached: Record<string, string> | undefined;
  try {
    const raw = localStorage.getItem(key);
    if (raw) cached = JSON.parse(raw);
  } catch {
    cached = undefined;
  }
  found = cached
    ? Promise.resolve(cached)
    : api.rpc<{ emoji: Record<string, string> }>(nodeId, "slack.emoji", {}).then(
        (data) => {
          try {
            localStorage.setItem(key, JSON.stringify(data.emoji ?? {}));
            localStorage.setItem(`${key}.at`, String(Date.now()));
          } catch {
            /* storage full: still show them */
          }
          return data.emoji ?? {};
        },
        () => ({}),
      );
  emojiByNode.set(nodeId, found);
  return found;
}
function useCustomEmoji(nodeId: string) {
  const [emoji, setEmoji] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    customEmoji(nodeId).then((value) => live && setEmoji(value));
    return () => {
      live = false;
    };
  }, [nodeId]);
  return emoji;
}
/** Notification text with :shortcodes: and typed emoji drawn as Slack draws them. */
function EmojiText({ text }: { text: string }) {
  const parts = text.split(/:([a-z0-9_+'-]+(?:::skin-tone-[2-6])?):/g);
  const out: ReactNode[] = [];
  parts.forEach((part, i) => {
    if (i % 2) out.push(<Emoji key={i} name={part} />);
    else if (part) out.push(...withEmoji(part, i));
  });
  return <>{out}</>;
}

function Row({ i, onOpen }: { i: SlackInboxItem; onOpen: () => void }) {
  const store = useStore();
  const emoji = useCustomEmoji(i.node_id);
  return (
    <li
      className={cn("group relative flex gap-3 px-3 py-2.5", !i.read && "bg-accent/[0.06]")}
      data-testid="slack-note"
    >
      {!i.read && (
        <span
          className="absolute left-1 top-4 h-1.5 w-1.5 rounded-full bg-accent"
          aria-label="Unread"
        />
      )}
      {i.note.user_image ? (
        <img
          src={i.note.user_image}
          alt=""
          className="mt-0.5 h-8 w-8 shrink-0 rounded-md"
          loading="lazy"
        />
      ) : (
        <span
          className={
            "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md " +
            "bg-white/[0.06]"
          }
        >
          <SlackIcon size={14} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <button className="block w-full min-w-0 text-left" onClick={onOpen}>
          <span className="flex items-baseline gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-xs",
                i.read ? "text-ink-2" : "font-medium text-ink",
              )}
            >
              {i.note.user_name && i.note.channel_name ? (
                <>
                  <span className="font-bold">{i.note.user_name}</span> on{" "}
                  <span>{i.note.channel_name}</span>
                </>
              ) : (
                slackNoteTitle(i.note)
              )}
            </span>
            <time
              className="shrink-0 text-3xs text-ink-3"
              title={new Date(i.created_at).toLocaleString()}
            >
              {capitalize(ago(i.created_at))}
            </time>
          </span>
          {i.note.text && (
            <span
              className={
                "mt-0.5 line-clamp-4 block whitespace-pre-line break-words text-xs text-ink-2 " +
                "[&_img]:!my-0"
              }
            >
              <EmojiCtx.Provider value={emoji}>
                <EmojiText text={previewLines(i.note.text)} />
              </EmojiCtx.Provider>
            </span>
          )}
        </button>
        <div className="mt-1 flex items-center gap-1">
          {!i.read && (
            <button
              className="btn btn-sm !min-h-0 !min-w-0"
              title="Mark as read (also in Slack)"
              onClick={() => store.markSlackRead({ ids: [i.id] }).catch(toastError)}
            >
              <Check size={12} />
              Read
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * The bell: Slack notifications from every machine, newest first. With a nodeId (the bell inside
 * a Slack view) it shows only that workspace's.
 */
export default function SlackInbox({ nodeId }: { nodeId?: string }) {
  const store = useStore();
  const scoped = !!nodeId;
  const items = nodeId
    ? store.slackInbox.filter((slackInboxItem) => slackInboxItem.node_id === nodeId)
    : store.slackInbox;
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  // Phones get the inbox as a full-screen page, like a tab, rather than a popover off the bell.
  const mobile = useIsMobile();
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const unread = items.filter((slackInboxItem) => !slackInboxItem.read).length;
  const shown = unreadOnly ? items.filter((slackInboxItem) => !slackInboxItem.read) : items;
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      const targetItem = event.target as Element;
      if (
        !panel.current?.contains(targetItem) &&
        !btn.current?.contains(targetItem) &&
        !targetItem.closest?.('[aria-label="Pick a reaction"]')
      )
        setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const openItem = (i: SlackInboxItem) => {
    const project = store.state.projects.find((project) => project.node_id === i.node_id);
    if (!project) return;
    store.openTab({ kind: "slack", id: project.id });
    if (i.channel) openSlackAt(project.id, i.channel, i.ts, i.note.thread_ts);
    if (!i.read) store.markSlackRead({ ids: [i.id] }).catch(toastError);
    setOpen(false);
  };
  const boundingClientRect = btn.current?.getBoundingClientRect();
  return (
    <>
      <button
        ref={btn}
        className={cn(scoped ? "sk-icon-btn" : "icon-btn", "relative")}
        title="Slack notifications"
        aria-label={`Slack notifications${unread ? `, ${unread} unread` : ""}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Bell size={14} />
        {unread > 0 && (
          <span
            className={
              "absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center " +
              "rounded-full bg-accent px-1 font-mono text-3xs font-bold text-canvas"
            }
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open &&
        boundingClientRect &&
        createPortal(
          <div
            ref={panel}
            role="dialog"
            aria-label="Slack notifications"
            className={cn(
              "fixed z-50 flex flex-col overflow-hidden bg-panel",
              mobile
                ? "inset-0 pb-safe pt-safe"
                : "max-h-[min(36rem,80vh)] w-[min(24rem,calc(100vw-1rem))] rounded-xl " +
                    "border border-line shadow-pop",
            )}
            style={
              mobile
                ? undefined
                : {
                    top: boundingClientRect.bottom + 6,
                    left: Math.max(8, Math.min(boundingClientRect.left, window.innerWidth - 392)),
                  }
            }
          >
            <header
              className={cn(
                "flex shrink-0 items-center gap-2 border-b border-line px-3",
                mobile ? "h-11" : "py-2",
              )}
            >
              {mobile ? (
                <button className="icon-btn -ml-1" aria-label="Back" onClick={() => setOpen(false)}>
                  <ArrowLeft size={16} />
                </button>
              ) : (
                <SlackIcon size={14} />
              )}
              <h2 className="flex-1 text-sm font-medium text-ink">Notifications</h2>
              <button
                className={cn(
                  "btn btn-sm !min-h-0 !min-w-0",
                  unreadOnly && "border-accent/50 bg-accent/15 text-accent",
                )}
                aria-pressed={unreadOnly}
                onClick={() => setUnreadOnly(!unreadOnly)}
              >
                Unread
              </button>
              <button
                className="btn btn-sm !min-h-0 !min-w-0"
                disabled={!unread}
                title="Mark everything read (also in Slack)"
                onClick={() =>
                  store.markSlackRead({ all: true, node_id: nodeId }).catch(toastError)
                }
              >
                <CheckCheck size={12} />
                All read
              </button>
            </header>
            {shown.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-ink-3">
                {unreadOnly
                  ? "You're all caught up."
                  : "New Slack DMs, mentions and thread replies show up here, even ones that " +
                    "came in while Mordecai was closed."}
              </div>
            ) : (
              <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
                {shown.map((i) => (
                  <Row key={i.id} i={i} onOpen={() => openItem(i)} />
                ))}
              </ul>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
