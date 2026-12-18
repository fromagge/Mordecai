import { Link } from "react-router-dom";
import { StatusDot } from "@/components/ui/status";
import { ProjectAvatar } from "@/components/ui/avatars";
import { ago } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";
import { lastAt } from "./NeedsYou";

/** Phones only: the latest chats across all projects as flat rows. */
export function RecentChats() {
  const { state, project, meta } = useStore();
  const rows = state.sessions
    .filter((session) => !session.archived && project(session.project_id))
    .map((session) => ({ session, at: lastAt(session, meta[session.id]) ?? 0 }))
    .sort((a, b) => b.at - a.at)
    .slice(0, 8);
  if (!rows.length) return null;
  return (
    <section aria-label="Recent chats" className="md:hidden" data-testid="recent-chats">
      <h2 className="mb-1 px-2 text-xs font-medium uppercase tracking-wide text-ink-3">
        Recent chats
      </h2>
      <ul>
        {rows.map(({ session, at }) => (
          <li key={session.id}>
            <Link
              to={`/s/${session.id}`}
              className="list-row h-auto min-h-[2.75rem] gap-2.5 py-1.5"
            >
              <ProjectAvatar pick={project(session.project_id)} size="xs" />
              <span className="line-clamp-2 min-w-0 flex-1 break-words text-ink">
                {session.title}
              </span>
              <span className="shrink-0 text-2xs text-ink-3">
                {ago(new Date(at).toISOString())}
              </span>
              <StatusDot status={session.status} background={session.background_tasks} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
