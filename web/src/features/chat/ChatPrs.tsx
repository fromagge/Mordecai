import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Columns2, Link2, GitPullRequest } from "lucide-react";
import type { PullRequest, Session } from "@/types";
import { LivePr } from "@/features/github/PrRow";
import { isLive, primaryTicket, sessionTime, shortAgo } from "@/lib/tree";
import { Block } from "./AnalysisView";
import { useStore } from "@/store/storeContext";
import { StatusDot } from "@/components/ui/status";

export function ChatPrs({ session: session }: { session: Session }) {
  const store = useStore();
  const [all, setAll] = useState(false);
  const prs = session.prs ?? [];
  if (!prs.length) return null;
  const created = prs.filter((data) => data.kind === "created");
  const mentioned = prs.filter((data) => data.kind !== "created");
  const chat = (pr: PullRequest) =>
    store.openNewChat({
      projectId: session.project_id,
      context: {
        label: `PR ${pr.repo.split("/")[1]} #${pr.number}`,
        icon: "github",
        text: `GitHub pull request: ${pr.url}\n${pr.title}`,
      },
    });
  return (
    <Block title="Pull requests" count={created.length || prs.length}>
      <div className="-mx-1">
        {(created.length ? created : mentioned.slice(0, 3)).map((data) => (
          <LivePr
            projectId={session.project_id}
            key={data.url}
            nodeId={session.node_id}
            url={data.url}
            kind={data.kind}
            onChat={chat}
            compact
          />
        ))}
        {all &&
          created.length > 0 &&
          mentioned.map((data) => (
            <LivePr
              projectId={session.project_id}
              key={data.url}
              nodeId={session.node_id}
              url={data.url}
              onChat={chat}
              compact
            />
          ))}
        {all &&
          !created.length &&
          mentioned
            .slice(3)
            .map((data) => (
              <LivePr
                projectId={session.project_id}
                key={data.url}
                nodeId={session.node_id}
                url={data.url}
                onChat={chat}
                compact
              />
            ))}
      </div>
      {(created.length ? mentioned.length : mentioned.length - 3) > 0 && (
        <button className="mt-1 text-btn text-2xs" onClick={() => setAll(!all)}>
          {all
            ? "Show less"
            : `+${created.length ? mentioned.length : mentioned.length - 3} mentioned`}
        </button>
      )}
    </Block>
  );
}
export function Related({ session: session }: { session: Session }) {
  const store = useStore();
  const ticket = primaryTicket(session);
  const rel = useMemo(
    () =>
      store.state.sessions
        .filter(
          (sessionItem) =>
            sessionItem.id !== session.id &&
            sessionItem.project_id === session.project_id &&
            !sessionItem.archived &&
            ((ticket && (sessionItem.ticket_keys ?? []).includes(ticket)) ||
              (session.workstream_id && sessionItem.workstream_id === session.workstream_id)),
        )
        .map((session) => ({
          x: session,
          sameTicket: !!ticket && (session.ticket_keys ?? []).includes(ticket),
        }))
        .sort(
          (first, second) =>
            Number(second.sameTicket) - Number(first.sameTicket) ||
            Number(isLive(second.x)) - Number(isLive(first.x)) ||
            sessionTime(second.x) - sessionTime(first.x),
        )
        .slice(0, 10),
    [store.state.sessions, session.id, session.project_id, session.workstream_id, ticket],
  );
  return (
    <Block title="Related chats" count={rel.length}>
      {!rel.length ? (
        <div className="text-xs text-ink-3">
          {session.workstream_id || ticket
            ? "No other chats in this workstream yet."
            : "Put this chat in a workstream to see related chats."}
        </div>
      ) : (
        <ul className="-mx-1.5 space-y-0.5">
          {rel.map(({ x: session, sameTicket }) => (
            <li key={session.id} className="group rounded-md px-1.5 py-1 hover:bg-white/[0.04]">
              <div className="flex items-center gap-1.5">
                <StatusDot status={session.status} background={session.background_tasks} />
                <Link to={`/s/${session.id}`} className="min-w-0 flex-1 truncate text-sm text-ink">
                  {session.title}
                </Link>
                {sameTicket && (
                  <span className="font-mono text-3xs text-accent-hover/80">{ticket}</span>
                )}
                <span className="font-mono text-3xs text-ink-4 group-hover:hidden">
                  {shortAgo(sessionTime(session))}
                </span>
                <button
                  aria-label="Open to the side"
                  title="Open to the side"
                  className="icon-btn hidden h-5 w-5 group-hover:flex"
                  onClick={() => store.openTab({ kind: "session", id: session.id }, { side: true })}
                >
                  <Columns2 size={11} />
                </button>
              </div>
              {session.summary && (
                <div className="ml-3.5 mt-0.5 line-clamp-2 text-xs leading-snug text-ink-3">
                  {session.summary}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}
