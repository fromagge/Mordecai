import { useContext, type ReactNode } from "react";
import { safeHref } from "@/lib/safeUrl";
import { Link2 } from "lucide-react";
import { cn } from "@/lib/util";
import { JiraIcon } from "@/components/ui/BrandIcons";
import { SlackCtx } from "./slackContext";
import { Emoji, withEmoji } from "./emoji";

export function Mrkdwn({
  text,
  after,
  plain,
}: {
  text: string;
  after?: ReactNode;
  plain?: boolean;
}) {
  const ctx = { ...useContext(SlackCtx), plain };
  const parts = text.split(/```([\s\S]*?)```/g);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <pre
            key={i}
            className={
              "my-1 overflow-x-auto whitespace-pre-wrap rounded border " +
              "border-[var(--sk-line,rgba(255,255,255,.1))] bg-black/25 p-2 font-mono text-xs " +
              "text-zinc-300"
            }
          >
            {part.replace(/^\n/, "")}
          </pre>
        ) : (
          part.split(/\n{2,}/).map((para, j, paras) => (
            <span
              key={`${i}.${j}`}
              className={cn("whitespace-pre-wrap break-words", j > 0 && "mt-2 block")}
            >
              {inline(para, ctx)}
              {i === parts.length - 1 && j === paras.length - 1 && after}
            </span>
          ))
        ),
      )}
    </>
  );
}
// A link that opens Slack permalinks inside Mordecai and everything else in a new tab.
export function SlackLink({ href: raw, children }: { href: string; children: ReactNode }) {
  const ctx = useContext(SlackCtx);
  const href = safeHref(raw);
  if (!href) return <>{children}</>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="sk-link break-all"
      onClick={(event) => {
        if (!event.metaKey && !event.ctrlKey && ctx.openLink?.(href)) event.preventDefault();
      }}
    >
      {children}
    </a>
  );
}
function inline(
  text: string,
  ctx: { me?: string; openLink?: (url: string) => boolean; plain?: boolean },
): ReactNode[] {
  const out: ReactNode[] = [];
  // <slack://user?…|@Name> is a mention; <mailto:a@b|label> an email link.
  text = text.replace(/<slack:\/\/user\?[^|>]*\|@?([^>]+)>/g, "@$1");
  const re =
    /`([^`]+)`|<((?:https?|mailto):[^>|]+)(?:\|([^>]+))?>|<#[A-Z0-9]+\|([^>]+)>|<!(here|channel|everyone)>|\*([^*\n]+)\*|(?<![\p{L}\p{N}])_([^_\n]+)_(?![\p{L}\p{N}])|~([^~\n]+)~|:([a-z0-9_+-]+(?:::skin-tone-[2-6])?):|(@[A-Z][\w.'-]*(?: [A-Z][\w.'-]*)?)|(https?:\/\/[^\s<>]+)/gu;
  let last = 0,
    regExpExecArray: RegExpExecArray | null,
    count = 0;
  const unescape = (text: string) =>
    text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const link = (href: string, label: string) => {
    // A Jira issue link reads like Slack's: Jira mark and a soft highlight.
    const jira = /atlassian\.net\/browse\/[A-Z][A-Z0-9_]+-\d+/.test(href) && label !== href;
    return (
      <a
        key={count++}
        href={safeHref(href)}
        target="_blank"
        rel="noreferrer"
        className={cn(
          "sk-link break-all text-sky-400",
          jira && "rounded-[3px] bg-[#1d9bd1]/10 px-0.5",
        )}
        onClick={(event) => {
          if (!event.metaKey && !event.ctrlKey && ctx.openLink?.(href)) event.preventDefault();
        }}
      >
        {jira && <JiraIcon size={13} className="mr-1 inline align-[-0.1em]" />}
        {label}
      </a>
    );
  };
  while ((regExpExecArray = re.exec(text))) {
    if (regExpExecArray.index > last)
      out.push(...withEmoji(unescape(text.slice(last, regExpExecArray.index)), count++));
    if (regExpExecArray[1])
      out.push(
        <code
          key={count++}
          className={
            "rounded border border-white/10 bg-[var(--sk-tint)] px-1 font-mono text-[0.85em] " +
            "text-[#e8912d]"
          }
        >
          {unescape(regExpExecArray[1])}
        </code>,
      );
    else if (regExpExecArray[2] && ctx.plain)
      out.push(
        <a
          key={count++}
          href={safeHref(regExpExecArray[2])}
          target="_blank"
          rel="noreferrer"
          className="sk-link break-all underline"
          onClick={(event) => {
            if (!event.metaKey && !event.ctrlKey && ctx.openLink?.(regExpExecArray![2]))
              event.preventDefault();
          }}
        >
          {unescape(regExpExecArray[3] ?? regExpExecArray[2])}
        </a>,
      );
    else if (regExpExecArray[2]?.startsWith("mailto:"))
      out.push(
        <a key={count++} href={safeHref(regExpExecArray[2])} className="sk-link">
          {unescape(regExpExecArray[3] ?? regExpExecArray[2].slice(7))}
        </a>,
      );
    else if (regExpExecArray[2] && !regExpExecArray[3])
      out.push(
        <a
          key={count++}
          href={safeHref(regExpExecArray[2])}
          target="_blank"
          rel="noreferrer"
          className="sk-link break-all rounded-[3px] bg-[#1d9bd1]/10 px-0.5"
          onClick={(event) => {
            if (!event.metaKey && !event.ctrlKey && ctx.openLink?.(regExpExecArray![2]))
              event.preventDefault();
          }}
        >
          {/atlassian\.net\/browse\//.test(regExpExecArray[2]) ? (
            <JiraIcon size={13} className="mr-1 inline align-[-0.1em]" />
          ) : (
            <Link2 size={14} className="mr-0.5 inline -rotate-45 align-[-0.15em]" />
          )}
          {regExpExecArray[2].replace(/^https?:\/\//, "").replace(/\/$/, "")}
        </a>,
      );
    else if (
      regExpExecArray[2] &&
      /^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(
        unescape(regExpExecArray[3]!).replace(/(…|\.\.\.)$/, ""),
      ) &&
      regExpExecArray[2]
        .replace(/^https?:\/\//, "")
        .startsWith(unescape(regExpExecArray[3]!).replace(/(…|\.\.\.)$/, ""))
    )
      out.push(
        <a
          key={count++}
          href={safeHref(regExpExecArray[2])}
          target="_blank"
          rel="noreferrer"
          className="sk-link break-all rounded-[3px] bg-[#1d9bd1]/10 px-0.5"
          onClick={(event) => {
            if (!event.metaKey && !event.ctrlKey && ctx.openLink?.(regExpExecArray![2]))
              event.preventDefault();
          }}
        >
          <Link2 size={14} className="mr-0.5 inline -rotate-45 align-[-0.15em]" />
          {unescape(regExpExecArray[3]!)}
        </a>,
      );
    else if (regExpExecArray[2]) out.push(link(regExpExecArray[2], unescape(regExpExecArray[3]!)));
    else if (regExpExecArray[4])
      out.push(
        <span key={count++} className="sk-mention">
          #{regExpExecArray[4]}
        </span>,
      );
    else if (regExpExecArray[5])
      out.push(
        <span key={count++} className="sk-mention-me">
          @{regExpExecArray[5]}
        </span>,
      );
    // Styled runs can hold links, mentions and emoji: parse what is inside them too.
    else if (regExpExecArray[6])
      out.push(
        <strong key={count++} className="font-bold text-[var(--sk-strong)]">
          {inline(regExpExecArray[6], ctx)}
        </strong>,
      );
    else if (regExpExecArray[7]) out.push(<em key={count++}>{inline(regExpExecArray[7], ctx)}</em>);
    else if (regExpExecArray[8]) out.push(<s key={count++}>{inline(regExpExecArray[8], ctx)}</s>);
    else if (regExpExecArray[9]) out.push(<Emoji key={count++} name={regExpExecArray[9]} />);
    else if (regExpExecArray[10])
      out.push(
        <span
          key={count++}
          className={
            ctx.me && regExpExecArray[10] === `@${ctx.me}` ? "sk-mention-me" : "sk-mention"
          }
        >
          {regExpExecArray[10]}
        </span>,
      );
    // A bare URL reads like Slack's: link icon, no scheme, soft highlight.
    else if (regExpExecArray[11])
      out.push(
        <a
          key={count++}
          href={safeHref(regExpExecArray[11])}
          target="_blank"
          rel="noreferrer"
          className="sk-link break-all rounded-[3px] bg-[#1d9bd1]/10 px-0.5"
          onClick={(event) => {
            if (!event.metaKey && !event.ctrlKey && ctx.openLink?.(regExpExecArray![11]))
              event.preventDefault();
          }}
        >
          <Link2 size={14} className="mr-0.5 inline -rotate-45 align-[-0.15em]" />
          {regExpExecArray[11].replace(/^https?:\/\//, "").replace(/\/$/, "")}
        </a>,
      );
    last = re.lastIndex;
  }
  if (last < text.length) out.push(...withEmoji(unescape(text.slice(last)), count++));
  return out;
}
