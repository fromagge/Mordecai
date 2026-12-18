import { type ReactNode } from "react";
import { Eye, XCircle } from "lucide-react";
import { GhAvatar } from "@/features/github/PrRow";
import { cn } from "@/lib/util";
import GhMarkdown, { ghAgo } from "@/features/github/GhMarkdown";
import { type Comment } from "@/types/githubPr";

export const commentTimestamp = (comment: Comment) => comment.createdAt || comment.submittedAt;
export const isBot = (login = "") => /\[bot\]$|-bot$|^github-actions|bot$/i.test(login);
// A comment box on the timeline, avatar outside on the left, like GitHub's conversation.
function CommentBox({
  login,
  head,
  children,
  author,
  tone,
  avatar,
}: {
  login: string;
  head: ReactNode;
  children: ReactNode;
  author?: boolean;
  tone?: "approve" | "changes";
  avatar?: string;
}) {
  return (
    <article className="relative flex gap-4">
      {login ? (
        <GhAvatar login={login} src={avatar} size={40} className="z-10 shrink-0 max-md:hidden" />
      ) : (
        <span className="w-10 shrink-0 max-md:hidden" />
      )}
      <div
        className={cn(
          "gh-box relative z-10 min-w-0 flex-1 bg-[var(--gh-bg)]",
          author && "!border-[rgba(56,139,253,0.4)]",
          tone === "approve" && "!border-[#238636]",
          tone === "changes" && "!border-[#da3633]",
        )}
      >
        <header
          className={cn(
            "flex min-h-10 flex-wrap items-center gap-x-1 gap-y-0.5 border-b px-4 py-2 " +
              "text-base text-[var(--gh-muted)] max-md:px-3",
            author
              ? "border-[rgba(56,139,253,0.4)] bg-[#121d2f]"
              : "border-[var(--gh-border)] bg-[var(--gh-subtle)]",
          )}
        >
          {login && <GhAvatar login={login} size={20} className="md:hidden" />}
          {head}
          {author && (
            <span
              className={
                "ml-auto rounded-full border border-[var(--gh-border)] px-[7px] text-xs " +
                "font-medium leading-[1.125rem] text-[var(--gh-muted)]"
              }
            >
              Author
            </span>
          )}
        </header>
        <div className="p-4 text-base text-[var(--gh-text)] max-md:px-3">{children}</div>
      </div>
    </article>
  );
}
export function Entry({ entry, prAuthor }: { entry: Comment; prAuthor: string }) {
  const login = entry.author?.login || "ghost";
  const state = entry.state && entry.state !== "COMMENTED" ? entry.state : "";
  const bot = entry.author?.__typename === "Bot" || isBot(login);
  const verb =
    state === "APPROVED"
      ? "approved these changes"
      : state === "CHANGES_REQUESTED"
        ? "requested changes"
        : "commented";
  if (state && !entry.body) {
    return (
      <div
        className={
          "relative flex items-center gap-2 py-1 pl-14 " +
          "text-xs text-[var(--gh-muted)] max-md:pl-0"
        }
      >
        <span
          className={cn(
            "z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white",
            state === "APPROVED" ? "bg-[#238636]" : "bg-[#da3633]",
          )}
        >
          {state === "APPROVED" ? <Eye size={15} /> : <XCircle size={15} />}
        </span>
        <GhAvatar login={login} size={20} />
        <strong className="text-[var(--gh-fg)]">{login}</strong>
        {verb}
        <a className="gh-muted-link underline" href={entry.url} target="_blank" rel="noreferrer">
          {ghAgo(commentTimestamp(entry))}
        </a>
      </div>
    );
  }
  return (
    <CommentBox
      login={login}
      avatar={entry.author?.avatarUrl}
      author={login === prAuthor}
      tone={
        state === "APPROVED" ? "approve" : state === "CHANGES_REQUESTED" ? "changes" : undefined
      }
      head={
        <>
          <strong className="text-[var(--gh-fg)]">{login}</strong>
          {bot && <span className="gh-bot">Bot</span>}
          <span className="text-[var(--gh-muted)]">{verb}</span>
          <a
            className="gh-muted-link underline"
            href={entry.url}
            target="_blank"
            rel="noreferrer"
            title={new Date(commentTimestamp(entry)).toLocaleString()}
          >
            {ghAgo(commentTimestamp(entry))}
          </a>
        </>
      }
    >
      {entry.body?.trim() ? (
        <GhMarkdown text={entry.body} />
      ) : (
        <p className="italic text-[var(--gh-muted)]">No description provided.</p>
      )}
    </CommentBox>
  );
}
