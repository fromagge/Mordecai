import { useMemo } from "react";
import type { MouseEvent as RMouseEvent } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@/types";
import { ProjectAvatar } from "@/components/ui/avatars";
import { Count } from "@/components/ui/status";
import { pendingLabel } from "@/features/chat/pending";
import { isLive, sessionTime } from "@/lib/tree";
import { star } from "@/lib/actions/sessionActions";
import { useStore } from "@/store/storeContext";
import { Row, Slot } from "./RailRow";
import { SessionRow } from "./SessionRow";
import { DRAG_SESSIONS, type Sel } from "./railConstants";

/** Focus view: each project with its chats that are live, waiting or touched in the last 24h. */
const DAY_MS = 86400e3;

export function FocusList({
  projects,
  sel,
  now,
  onSessionClick,
  onSessionMenu,
  order,
}: {
  projects: { id: string; name: string }[];
  sel: Sel;
  now: number;
  onSessionClick: (event: RMouseEvent, session: Session) => void;
  onSessionMenu: (event: RMouseEvent, session: Session) => void;
  order: string[];
}) {
  const store = useStore();
  const { state, activeKey, permCount, unread } = store;
  const chats = useMemo(
    () =>
      state.sessions
        .filter(
          (session) =>
            !session.archived &&
            (isLive(session) || permCount(session) > 0 || now - sessionTime(session) <= DAY_MS),
        )
        .sort((first, second) => sessionTime(second) - sessionTime(first)),
    [state.sessions, permCount, now],
  );
  const byId = new Map(state.projects.map((project) => [project.id, project]));
  const onDragStart = (event: React.DragEvent, session: Session) => {
    const ids = sel.ids.has(session.id) ? [...sel.ids] : [session.id];
    event.dataTransfer.setData(DRAG_SESSIONS, JSON.stringify({ project: session.project_id, ids }));
    event.dataTransfer.setData("text/plain", session.title);
  };
  return (
    <>
      {projects.map((project) => {
        const mine = chats.filter((chat) => chat.project_id === project.id);
        const full = byId.get(project.id);
        return (
          <div key={project.id}>
            <Row gutter depth={0} className={mine.length ? undefined : "opacity-60"}>
              <Slot>{full && <ProjectAvatar pick={full} size="sm" />}</Slot>
              <Link
                to={`/p/${project.id}`}
                onClick={() => store.openTab({ kind: "project", id: project.id })}
                className="min-w-0 flex-1 self-stretch content-center truncate font-medium"
              >
                {project.name}
              </Link>
              <Count count={mine.length} tone="sky" title={`${mine.length} in the last 24h`} />
            </Row>
            {mine.map((session) => {
              order.push(session.id);
              const key = `session:${session.id}`;
              return (
                <SessionRow
                  key={session.id}
                  session={session}
                  depth={1}
                  active={activeKey === key}
                  selected={sel.ids.has(session.id)}
                  perms={permCount(session)}
                  unread={!!unread[key]}
                  now={now}
                  waitLabel={pendingLabel(session, state.gpu)}
                  onClick={onSessionClick}
                  onMenu={onSessionMenu}
                  onStar={(item) => star(store, [item.id], !item.starred)}
                  onDragStart={onDragStart}
                />
              );
            })}
          </div>
        );
      })}
    </>
  );
}
