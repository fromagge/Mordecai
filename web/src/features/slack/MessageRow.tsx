import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Hash,
  Link2,
  MessageSquarePlus,
  MessageSquareText,
  MoreVertical,
  Pencil,
  Sparkles,
  SquareCheckBig,
  Trash2,
  CircleAlert,
  Loader2,
} from "lucide-react";
import { api } from "@/api/client";
import { confirmDialog, toast } from "@/components/ui/Dialogs";
import { cn } from "@/lib/util";
import { toEditable } from "@/features/slack/slackEdit";
import { outbox } from "@/features/slack/slackOutbox";
import SlackFiles from "@/features/slack/SlackFiles";
import { Attachment } from "@/features/slack/Rich";
import ReactionPicker from "@/features/slack/ReactionPicker";
import { menuBelow } from "@/components/ui/ContextMenu";
import { type SlackMessage } from "@/types/slackConversation";
import { SlackCtx, ReactCtx, useReactions, SYSTEM } from "@/features/slack/slackContext";
import { Mrkdwn, SlackLink } from "@/features/slack/Mrkdwn";
import { fmtTime, tsDate, oneLine, fmtLastReply } from "@/features/slack/slackFormat";
import { Avatar } from "@/features/slack/Avatars";
import { EditBox } from "@/features/slack/EditBox";
import { BlockKit } from "@/features/slack/BlockKit";
import { Emoji } from "@/features/slack/emoji";
import { JiraTile, jiraKeyOf } from "@/features/slack/JiraUnfurl";

export type LinkAction = "copy" | "open";
// Slack's hover bar: 40px tall, 12px corners, a hairline ring, 32px buttons.
// On phones, where nothing hovers, tapping a message shows its actions in a row beneath it.
function Toolbar({ children }: { children: ReactNode }) {
  return (
    <div
      className={
        "absolute -top-5 right-[18px] z-20 flex h-10 items-center gap-0 rounded-[12px] " +
        "bg-[var(--sk-main)] px-1 opacity-0 " +
        "shadow-[0_0_0_1px_rgba(232,232,232,0.13),0_1px_3px_0_rgba(0,0,0,0.08)] " +
        "transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:static " +
        "max-md:hidden max-md:h-auto max-md:basis-full max-md:flex-wrap max-md:bg-transparent " +
        "max-md:p-0 max-md:pl-[44px] max-md:opacity-100 max-md:shadow-none " +
        "max-md:group-focus-within:flex"
      }
    >
      {children}
    </div>
  );
}
const barBtn =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] " +
  "text-[var(--sk-text2)] transition-colors hover:bg-[var(--sk-tint)] " +
  "hover:text-[var(--sk-strong)] max-md:min-h-11 max-md:min-w-11";
export function MessageRow({
  slackMessage: slackMessage,
  compact,
  onThread,
  onChat,
  onLink,
  actions = true,
  open,
}: {
  open?: boolean;
  slackMessage: SlackMessage;
  compact: boolean;
  onThread?: () => void;
  onChat?: () => void;
  onLink?: (kind: LinkAction) => void;
  actions?: boolean;
}) {
  const { me, summarise, addTodo: saveTodo, openProfile, resend } = useContext(SlackCtx);
  const pending = slackMessage.pending;
  if (pending) actions = false;
  const where = useContext(ReactCtx);
  const addTodo =
    saveTodo && where
      ? (slackMessage: SlackMessage) => saveTodo(where.channel, slackMessage)
      : undefined;
  const { reactions, toggle } = useReactions(slackMessage);
  const [gone, setGone] = useState(false);
  const [editing, setEditing] = useState(false);
  // my edit, shown until the next fetch brings it back
  const [edited, setEdited] = useState<{ slack: string; shown: string }>();
  useEffect(() => setEdited(undefined), [slackMessage.text]);
  const mine = !!me && !slackMessage.bot_name && slackMessage.user_name === me;
  const save = async (slack: string) => {
    if (!where) return;
    try {
      await api.rpc(where.nodeId, "slack.edit", {
        channel: where.channel,
        ts: slackMessage.ts,
        text: slack,
      });
      // Show it the way messages render: links in Slack form, mentions by name.
      setEdited({
        slack,
        shown: slack.replace(
          /<@([A-Z0-9]+)>/g,
          (textItem) =>
            toEditable(edited?.slack ?? slackMessage.raw_text ?? slackMessage.text).tokens.find(
              ([, raw]) => raw === textItem,
            )?.[0] ?? textItem,
        ),
      });
      setEditing(false);
    } catch (error) {
      toast(String((error as Error)?.message ?? error), "error");
    }
  };
  const remove =
    where && mine
      ? async () => {
          if (
            !(await confirmDialog({
              title: "Delete message",
              body: "Are you sure you want to delete this message? This cannot be undone.",
              confirmLabel: "Delete",
              danger: true,
            }))
          )
            return;
          try {
            await api.rpc(where.nodeId, "slack.delete", {
              channel: where.channel,
              ts: slackMessage.ts,
            });
            setGone(true);
            window.dispatchEvent(
              new CustomEvent("sw:slack-deleted", {
                detail: { channel: where.channel, ts: slackMessage.ts },
              }),
            );
          } catch (error) {
            toast(String((error as Error)?.message ?? error), "error");
          }
        }
      : undefined;
  const name = slackMessage.user_name ?? slackMessage.user ?? "Unknown";
  const jiraTiles = (slackMessage.attachments ?? []).filter((slackAttachmentData) =>
    jiraKeyOf(slackAttachmentData),
  );
  // App messages (section/context blocks) show links underlined; people's rich text uses Slack's
  // link chips.
  const appBlocks =
    Array.isArray(slackMessage.blocks) &&
    slackMessage.blocks.some((block: any) => block?.type && block.type !== "rich_text");
  const jiraLookup = useMemo(
    () =>
      where
        ? (key: string) =>
            api.rpc<{ summary?: string; type?: string }>(where.nodeId, "jira.issue", { key })
        : undefined,
    [where?.nodeId],
  );
  if (gone) return null;
  if (slackMessage.subtype && SYSTEM.has(slackMessage.subtype)) {
    return (
      <article
        data-message={slackMessage.ts}
        data-compact={compact}
        className={
          "group relative flex items-center gap-2 px-5 py-1 hover:bg-[var(--sk-hover)] " +
          "max-md:px-3"
        }
      >
        <div className="flex w-9 shrink-0 justify-center text-[var(--sk-muted)]">
          <Hash size={13} />
        </div>
        <div className="sk-msg min-w-0 flex-1 text-xs text-[var(--sk-muted)]">
          <span className="font-bold text-[var(--sk-text)]">{name}</span>{" "}
          <Mrkdwn
            text={slackMessage.text.replace(
              new RegExp(
                `^<@[A-Z0-9]+(\\|[^>]+)?>\\s*|` +
                  `^@?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`,
              ),
              "",
            )}
          />{" "}
          <time className="ml-1 text-3xs">{fmtTime(slackMessage.ts)}</time>
        </div>
      </article>
    );
  }
  return (
    <article
      data-message={slackMessage.ts}
      data-pending={pending?.status}
      data-compact={compact}
      data-open={open || undefined}
      tabIndex={-1}
      className={cn(
        "group relative flex gap-2 px-5 outline-none max-md:flex-wrap max-md:px-3",
        editing
          ? "bg-[var(--sk-editing)]"
          : open
            ? "bg-[var(--sk-open)]"
            : "hover:bg-[var(--sk-hover)]",
        compact ? "py-1" : "py-2",
      )}
    >
      <div className="sk-avatar-col w-[36px] shrink-0 pt-0.5">
        {compact ? (
          <time
            title={tsDate(slackMessage.ts).toLocaleString()}
            className={
              "invisible block pt-0.5 text-right text-3xs leading-5 text-[var(--sk-muted)] " +
              "group-hover:visible"
            }
          >
            {fmtTime(slackMessage.ts).replace(/\s?[AP]M$/i, "")}
          </time>
        ) : (
          <button
            type="button"
            aria-label={`Profile of ${name}`}
            onClick={() =>
              openProfile?.({ id: slackMessage.user, name, image: slackMessage.user_image })
            }
          >
            <Avatar name={name} image={slackMessage.user_image} />
          </button>
        )}
      </div>
      <div
        className={cn(
          "sk-msg min-w-0 flex-1 text-[var(--sk-text)]",
          pending?.status === "sending" && "opacity-70",
        )}
      >
        {!compact && (
          <div className="flex flex-wrap items-baseline gap-x-2">
            <button
              type="button"
              className="font-black text-[var(--sk-strong)] hover:underline"
              onClick={() =>
                openProfile?.({ id: slackMessage.user, name, image: slackMessage.user_image })
              }
            >
              {name}
            </button>
            {slackMessage.bot_name && (
              <span
                className={
                  "rounded-[3px] bg-[var(--sk-tint)] px-1 text-[0.625rem] font-bold uppercase " +
                  "leading-4 tracking-wide text-[var(--sk-muted)]"
                }
              >
                App
              </span>
            )}
            <time
              className="text-3xs text-[var(--sk-muted)] hover:underline"
              title={tsDate(slackMessage.ts).toLocaleString()}
            >
              {fmtTime(slackMessage.ts)}
            </time>
          </div>
        )}
        {slackMessage.subtype === "thread_broadcast" && (
          <div className="text-[var(--sk-muted)]">
            Replied to a thread
            {slackMessage.root?.text ? (
              <>
                :{" "}
                <button type="button" className="sk-link font-bold" onClick={onThread}>
                  {oneLine(slackMessage.root.text).slice(0, 180)}
                </button>
              </>
            ) : (
              ""
            )}
          </div>
        )}
        {editing ? (
          <EditBox
            initial={toEditable(edited?.slack ?? slackMessage.raw_text ?? slackMessage.text)}
            onCancel={() => setEditing(false)}
            onSave={save}
          />
        ) : edited !== undefined ? (
          <Mrkdwn
            text={edited.shown}
            after={<span className="ml-1 text-[0.8125rem] text-[var(--sk-muted)]">(edited)</span>}
          />
        ) : slackMessage.blocks ? (
          <BlockKit
            blocks={slackMessage.blocks}
            text={(textItem) => <Mrkdwn text={textItem} plain={appBlocks} />}
            link={(href, label) => <SlackLink href={href}>{label}</SlackLink>}
          />
        ) : (
          <Mrkdwn
            text={slackMessage.text}
            after={
              pending?.status === "sending" ? (
                <Loader2
                  size={13}
                  aria-label="Sending"
                  className="ml-1.5 inline animate-spin align-[-2px] text-[var(--sk-muted)]"
                />
              ) : (
                slackMessage.edited && (
                  <span className="ml-1 text-[0.8125rem] text-[var(--sk-muted)]">(edited)</span>
                )
              )
            }
          />
        )}
        {pending?.status === "failed" && (
          <div
            role="alert"
            title={pending.error}
            className="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] text-[var(--sk-red)]"
          >
            <CircleAlert size={14} className="shrink-0" />
            <span>Not sent.</span>
            <button
              type="button"
              className="sk-link font-bold"
              onClick={() => resend?.(pending.id)}
            >
              Retry
            </button>
            <span className="text-[var(--sk-muted)]">·</span>
            <button
              type="button"
              className="font-bold text-[var(--sk-muted)] hover:underline"
              onClick={() => outbox.remove([pending.id])}
            >
              Discard
            </button>
          </div>
        )}
        {!!slackMessage.blocks && slackMessage.edited && (
          <span className="ml-1 text-[0.8125rem] text-[var(--sk-muted)]">(edited)</span>
        )}
        {!!slackMessage.files?.length && (
          <SlackFiles files={slackMessage.files} nodeId={where?.nodeId} />
        )}
        {jiraTiles.length > 0 && (
          <div className="mt-1">
            {jiraTiles.length > 1 && (
              <div className="flex items-center gap-1 text-[0.8125rem] text-[var(--sk-muted)]">
                {jiraTiles.length} attachments
                <ChevronDown size={13} />
              </div>
            )}
            <div
              className={
                "mt-1 grid max-w-[37.5em] " + "grid-cols-[repeat(auto-fill,minmax(17em,1fr))] gap-2"
              }
            >
              {jiraTiles.map((jiraTile, i) => (
                <JiraTile
                  key={i}
                  slackAttachmentData={jiraTile}
                  lookup={jiraLookup}
                  link={(href, label) => <SlackLink href={href}>{label}</SlackLink>}
                />
              ))}
            </div>
          </div>
        )}
        {slackMessage.attachments
          ?.filter((attachment) => !jiraKeyOf(attachment))
          .slice(0, 3)
          .map((attachment, i) => (
            <Attachment
              key={i}
              slackAttachmentData={attachment}
              me={me}
              at={slackMessage.ts}
              onSummarise={summarise}
              text={(textItem) => <Mrkdwn text={textItem} />}
              link={(href, label) => <SlackLink href={href}>{label}</SlackLink>}
            />
          ))}
        {!!reactions.length && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {reactions.map((reaction) => (
              <button
                key={reaction.name}
                type="button"
                disabled={!toggle}
                onClick={() => toggle?.(reaction.name)}
                aria-pressed={!!reaction.mine}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs " +
                    "max-md:h-8 max-md:gap-1.5 max-md:rounded-xl max-md:px-2.5 " +
                    "text-[var(--sk-text)] enabled:hover:border-[var(--sk-outline)]",
                  reaction.mine
                    ? "border-[#1d9bd1] bg-[#1d9bd1]/20"
                    : "border-transparent bg-[var(--sk-tint)]",
                )}
                title={
                  `:${reaction.name}: · ${reaction.count}` +
                  (reaction.mine ? " · you reacted (click to remove)" : "")
                }
              >
                <span className="text-sm leading-none">
                  <Emoji
                    name={reaction.name}
                    className="block h-4 w-4 object-contain max-md:h-5 max-md:w-5"
                  />
                </span>
                <span className="text-3xs font-bold max-md:text-xs">{reaction.count}</span>
              </button>
            ))}
            {toggle && (
              <ReactionPicker
                onPick={toggle}
                className={
                  "sk-icon-btn h-6 w-6 rounded-full bg-[var(--sk-tint)] " +
                  "max-md:h-8 max-md:w-10 max-md:rounded-xl"
                }
              />
            )}
          </div>
        )}
        {!!slackMessage.reply_count && onThread && (
          <button
            onClick={onThread}
            className={
              "group/thr mt-1 flex min-h-8 w-full max-w-[36rem] items-center gap-2 rounded-md " +
              "border border-transparent p-1 text-left text-xs hover:border-[var(--sk-line)] " +
              "hover:bg-[var(--sk-main)] [@media(pointer:coarse)]:min-h-11"
            }
          >
            <span className="flex gap-1">
              {(slackMessage.reply_users?.length
                ? slackMessage.reply_users
                : [{ id: "?", name: "?" }]
              )
                .slice(0, 5)
                .map((data) => (
                  <Avatar
                    key={data.id}
                    name={data.name}
                    image={(data as { image_48?: string }).image_48}
                    size="sm"
                  />
                ))}
            </span>
            <span className="sk-link font-bold">
              {slackMessage.reply_count} {slackMessage.reply_count === 1 ? "reply" : "replies"}
            </span>
            {slackMessage.latest_reply && (
              <span className="hidden text-[var(--sk-muted)] group-hover/thr:inline">
                Last reply {fmtLastReply(slackMessage.latest_reply)}
              </span>
            )}

            <ChevronRight
              size={14}
              className="ml-auto hidden text-[var(--sk-muted)] group-hover/thr:block"
            />
          </button>
        )}
      </div>
      {actions && !editing && (onThread || onChat || onLink || toggle || remove) && (
        <Toolbar>
          {toggle &&
            ["white_check_mark", "eyes", "raised_hands"].map((text) => (
              <button
                key={text}
                type="button"
                className={cn(barBtn, "text-[1.1rem]")}
                title={`React with :${text}:`}
                aria-label={`React with :${text}:`}
                onClick={() => toggle(text)}
              >
                <Emoji name={text} className="h-5 w-5 object-contain" />
              </button>
            ))}
          {toggle && (
            <ReactionPicker
              onPick={toggle}
              className={cn(barBtn, "[&_svg]:h-[18px] [&_svg]:w-[18px]")}
            />
          )}
          {onThread && (
            <button
              title="Reply in thread"
              aria-label="Open thread"
              className={barBtn}
              onClick={onThread}
            >
              <MessageSquareText size={18} />
            </button>
          )}
          {addTodo && (
            <button
              title="Add to-do (Mordecai)"
              aria-label="Add to-do"
              className={barBtn}
              onClick={() => addTodo(slackMessage)}
            >
              <SquareCheckBig size={18} />
            </button>
          )}
          {onChat && (
            <button
              title="Summarize / ask about this in a Mordecai chat"
              aria-label="Start a chat with this"
              className={barBtn}
              onClick={onChat}
            >
              <Sparkles size={18} />
            </button>
          )}
          {(onLink || remove || onChat) && (
            <button
              title="More actions"
              aria-label="More actions"
              className={barBtn}
              onClick={(event) =>
                menuBelow(event.currentTarget, [
                  ...(onLink
                    ? [
                        { label: "Copy link", icon: Link2, onSelect: () => onLink("copy") },
                        {
                          label: "Open in Slack",
                          icon: ExternalLink,
                          onSelect: () => onLink("open"),
                        },
                      ]
                    : []),
                  ...(onChat
                    ? [
                        {
                          label: "Start a Mordecai chat with this",
                          icon: MessageSquarePlus,
                          onSelect: onChat,
                        },
                      ]
                    : []),
                  ...(remove
                    ? [
                        { type: "separator" as const },
                        { label: "Edit message", icon: Pencil, onSelect: () => setEditing(true) },
                        { label: "Delete message…", icon: Trash2, danger: true, onSelect: remove },
                      ]
                    : []),
                ])
              }
            >
              <MoreVertical size={18} />
            </button>
          )}
        </Toolbar>
      )}
    </article>
  );
}
