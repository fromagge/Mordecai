import {
  AtSign,
  Hash,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  MessageSquareText,
} from "lucide-react";
import { cn } from "@/lib/util";
import { type ActivityItem, type SlackChannel } from "@/types/slackConversation";
import { fmtDay, fmtTime, oneLine, previewLines } from "@/features/slack/slackFormat";
import { Photo } from "@/features/slack/Avatars";
import { Mrkdwn } from "@/features/slack/Mrkdwn";
import { mpimName } from "@/features/slack/conversationNames";
import { Emoji } from "@/features/slack/emoji";

/**
 * Slack's list layout for Activity: full-width rows, small avatar, regular-weight name, context
 * line.
 */
export function ActivityRow({
  it,
  label,
  chan,
  me,
  selected,
  onOpen,
  onChat,
}: {
  it: ActivityItem;
  label: string;
  chan?: SlackChannel;
  me?: string;
  selected: boolean;
  onOpen: () => void;
  onChat?: () => void;
}) {
  const messageItem = it.message;
  const people =
    it.kind === "reaction" && it.reaction
      ? [{ name: it.reaction.user_name, image: it.reaction.user_image }]
      : it.kind === "thread" && it.root?.reply_users?.length
        ? it.root.reply_users
            .filter((reply_user) => reply_user.name !== me)
            .map((reply_user) => ({ name: reply_user.name, image: reply_user.image_48 }))
        : [{ name: messageItem?.user_name ?? "Someone", image: messageItem?.user_image }];
  const lead = people[0] ?? {
    name: messageItem?.user_name ?? "Someone",
    image: messageItem?.user_image,
  };
  const who = people.length > 1 ? `${lead.name} +${people.length - 1}` : lead.name;
  const inThread =
    it.kind !== "thread" && messageItem?.thread_ts && messageItem.thread_ts !== messageItem.ts;
  const Ctx = it.kind === "thread" ? MessageSquareText : it.kind === "dm" ? MessageSquare : AtSign;
  const day = fmtDay(it.at);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      aria-current={selected || undefined}
      className={cn(
        "group relative flex cursor-pointer gap-2 border-b border-[var(--sk-line)] px-4 py-4 " +
          "transition-colors",
        selected ? "bg-[#1164a3]/25" : "hover:bg-[var(--sk-hover)]",
      )}
    >
      <span className="mt-0.5">
        <Photo
          name={lead.name}
          image={lead.image}
          className="h-7 w-7 !rounded-[6px] text-[0.6rem]"
        />
      </span>
      <div className="sk-msg min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span
            className={cn(
              "truncate",
              it.unread ? "font-black text-[var(--sk-strong)]" : "text-[var(--sk-text2)]",
            )}
          >
            {who}
          </span>
          <span className="shrink-0 text-[0.8125rem] text-[var(--sk-faint)]">
            {day === "Today"
              ? fmtTime(it.at)
              : day === "Yesterday"
                ? "Yesterday"
                : day.replace(/^\w+, /, "")}
          </span>
        </div>
        {messageItem && (
          <div className="line-clamp-4 break-words text-[var(--sk-text)]">
            {it.kind === "reaction" && it.reaction ? (
              <span className="font-bold">
                Reacted <Emoji name={it.reaction.name} /> to:{" "}
              </span>
            ) : null}
            <Mrkdwn
              text={
                previewLines(messageItem.text) ||
                (messageItem.files?.length ? `📎 ${messageItem.files[0].name}` : "")
              }
            />
          </div>
        )}
        <div
          className={
            "mt-1 flex min-w-0 items-center gap-1 text-[0.8125rem] " + "text-[var(--sk-faint)]"
          }
        >
          {it.kind !== "reaction" && (
            <>
              <Ctx size={13} className="shrink-0" />
              <span className="shrink-0">
                {it.kind === "thread"
                  ? "Thread in"
                  : it.kind === "dm"
                    ? "Direct Message"
                    : "Mention in"}
              </span>
            </>
          )}
          {it.kind !== "dm" && (
            <span className="inline-flex min-w-0 items-center gap-0.5 font-bold">
              {chan && chan.kind !== "im" && chan.kind !== "mpim" ? (
                chan.kind === "private" ? (
                  <Lock size={11} className="shrink-0" />
                ) : (
                  <Hash size={12} className="shrink-0" />
                )
              ) : null}
              <span className="truncate">{chan ? mpimName(chan) : label}</span>
            </span>
          )}
          {inThread && <span className="shrink-0">Thread</span>}
        </div>
        {it.kind === "reaction" && it.reaction && (
          <div className="mt-1.5">
            <span
              className={
                "inline-flex h-6 items-center gap-1 rounded-full " +
                "bg-[var(--sk-tint)] px-2 text-xs"
              }
            >
              <Emoji name={it.reaction.name} />
              <span className="text-xs">1</span>
            </span>
          </div>
        )}
      </div>
      {onChat && (
        <span
          className={
            "absolute right-3 top-3 hidden rounded-[8px] bg-[var(--sk-main)] " +
            "shadow-[0_0_0_1px_rgba(232,232,232,0.13)] group-hover:block group-focus-within:block"
          }
        >
          <button
            title="Start a chat with this"
            aria-label="Start a chat with this"
            className="sk-icon-btn"
            onClick={(event) => {
              event.stopPropagation();
              onChat();
            }}
          >
            <MessageSquarePlus size={15} />
          </button>
        </span>
      )}
    </div>
  );
}
