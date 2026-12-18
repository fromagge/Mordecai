import { AtSign, MessageSquare, MessageSquarePlus, MessageSquareText } from "lucide-react";
import { cn } from "@/lib/util";
import { type ActivityItem } from "@/types/slackConversation";
import { Avatar } from "@/features/slack/Avatars";
import { fmtAgo, oneLine, previewLines } from "@/features/slack/slackFormat";
import { Mrkdwn } from "@/features/slack/Mrkdwn";
import { Emoji } from "@/features/slack/emoji";

// One card per activity item, laid out like Slack's Activity: who, what happened where, then the
// message.
export function ActivityCard({
  it,
  label,
  me,
  selected,
  onOpen,
  onChat,
}: {
  it: ActivityItem;
  label: string;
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
  const who =
    people.length > 2
      ? `${lead.name} & ${people.length - 1} others`
      : people.map((data) => data.name).join(" and ") || lead.name;
  const verb =
    it.kind === "reaction"
      ? "Reacted in"
      : it.kind === "thread"
        ? "Thread in"
        : it.kind === "dm"
          ? "Direct Message"
          : "Mention in";
  const inThread =
    it.kind === "mention" && messageItem?.thread_ts && messageItem.thread_ts !== messageItem.ts;
  const mine = !!me && messageItem?.user_name === me;
  const Badge =
    it.kind === "thread" ? MessageSquareText : it.kind === "dm" ? MessageSquare : AtSign;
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
      className={cn(
        "group relative cursor-pointer rounded-lg border p-3 transition-colors",
        selected
          ? "border-[#9c74c4] bg-white/[0.04]"
          : it.unread
            ? "border-[var(--sk-line)] bg-white/[0.035] hover:bg-white/[0.05]"
            : "border-[var(--sk-line)] hover:bg-[var(--sk-tint)]",
      )}
    >
      <div className="flex gap-2.5">
        <span className="relative h-9 w-9 shrink-0">
          <Avatar name={lead.name} image={lead.image} />
          <span
            className={
              "absolute -bottom-1 -right-1 flex h-[1.1rem] min-w-[1.1rem] items-center " +
              "justify-center rounded-[5px] border-2 border-[var(--sk-main)] bg-[#2c2d30] px-0.5 " +
              "text-[0.6rem] leading-none text-[var(--sk-strong)]"
            }
          >
            {it.kind === "reaction" && it.reaction ? (
              <Emoji name={it.reaction.name} className="h-3 w-3 object-contain" />
            ) : (
              <Badge size={10} />
            )}
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[var(--sk-strong)]",
                it.unread ? "font-black" : "font-bold",
              )}
            >
              {who}
            </span>
            <span className="shrink-0 text-3xs text-[var(--sk-muted)]">{fmtAgo(it.at)}</span>
            {it.unread && (
              <span className="sk-badge" title="Unread">
                {it.replies || 1}
              </span>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-1 text-3xs text-[var(--sk-muted)]">
            <span className="shrink-0">{verb}</span>
            {it.kind !== "dm" && (
              <span
                className={
                  "inline-flex min-w-0 max-w-[60%] shrink-0 items-center rounded " +
                  "bg-[var(--sk-tint)] px-1 font-bold text-[var(--sk-text)]"
                }
              >
                <span className="truncate">{label}</span>
              </span>
            )}
            {inThread && <span className="shrink-0">Thread</span>}
            {it.kind === "thread" && it.root && (
              <span className="min-w-0 truncate">: {oneLine(it.root.text)}</span>
            )}
          </div>
        </div>
      </div>
      {messageItem && (
        <div className="sk-msg mt-1.5 line-clamp-4 break-words text-[var(--sk-text)]">
          {(it.kind === "reaction" || mine) && (
            <span className="text-[var(--sk-muted)]">You: </span>
          )}
          <Mrkdwn
            text={
              previewLines(messageItem.text) ||
              (messageItem.files?.length ? `📎 ${messageItem.files[0].name}` : "")
            }
          />
        </div>
      )}
      {it.kind === "reaction" && it.reaction && (
        <div className="mt-1.5">
          <span
            className={
              "inline-flex h-6 items-center gap-1 rounded-full " +
              "bg-[var(--sk-tint)] px-2 text-xs"
            }
          >
            <Emoji name={it.reaction.name} />
            <span className="text-3xs font-bold">1</span>
          </span>
        </div>
      )}
      {onChat && (
        <span
          className={
            "absolute right-2 top-2 hidden rounded-md border border-[var(--sk-line)] " +
            "bg-[var(--sk-main)] group-hover:block group-focus-within:block"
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
