import { type ReactNode } from "react";
import GhMarkdown, { ghAgo } from "@/features/github/GhMarkdown";
import { GhAvatar } from "@/features/github/PrRow";
import { type DiffThread } from "@/features/github/diff/diffParse";

export function ThreadBox({
  diffThread: diffThread,
  footer,
}: {
  diffThread: DiffThread;
  footer?: ReactNode;
}) {
  return (
    <div
      className={
        "my-2 overflow-hidden rounded-md border border-[var(--gh-border)] bg-[var(--gh-bg)] " +
        "font-sans text-sm"
      }
    >
      {(diffThread.isResolved || diffThread.isOutdated) && (
        <div
          className={
            "flex gap-2 border-b border-[var(--gh-border)] bg-[var(--gh-subtle)] px-3 py-1.5 " +
            "text-3xs text-[var(--gh-muted)]"
          }
        >
          {diffThread.isResolved && <span>Resolved</span>}
          {diffThread.isOutdated && <span>Outdated</span>}
        </div>
      )}
      {diffThread.comments.nodes.map((node, i) => (
        <div
          key={i}
          className={
            "flex gap-2.5 border-b " +
            "border-[var(--gh-muted-border)] px-3 py-2.5 " +
            "last:border-b-0"
          }
        >
          <GhAvatar login={node.author?.login || "ghost"} size={24} />
          <div className="min-w-0 flex-1">
            <div className="text-xs">
              <strong className="text-[var(--gh-fg)]">{node.author?.login || "ghost"}</strong>{" "}
              <a className="gh-muted-link" href={node.url} target="_blank" rel="noreferrer">
                {ghAgo(node.createdAt)}
              </a>
            </div>
            <div className="mt-1 text-[var(--gh-text)]">
              <GhMarkdown text={node.body} />
            </div>
          </div>
        </div>
      ))}
      {footer}
    </div>
  );
}
