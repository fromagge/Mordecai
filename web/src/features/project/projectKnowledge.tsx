import { FolderTree } from "lucide-react";
import { api } from "@/api/client";
import type { Project } from "@/types";
import { toast } from "@/components/ui/Dialogs";
import { isLive } from "@/lib/tree";
import { useStore } from "@/store/storeContext";
import { WorkstreamRow } from "./WorkstreamRow";
import { Empty } from "@/components/ui/layout";

export function WorkstreamEditor({ project: project }: { project: Project }) {
  const store = useStore();
  const wss = store.state.workstreams
    .filter((workstream) => workstream.project_id === project.id)
    .sort((first, second) => first.sort - second.sort || first.name.localeCompare(second.name));
  const move = async (i: number, dir: -1 | 1) => {
    const order = wss.slice();
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    try {
      await Promise.all(
        order.map((workstream, index) =>
          workstream.sort !== index ? api.updateWorkstream(workstream.id, { sort: index }) : null,
        ),
      );
    } catch (error: any) {
      toast(`Could not reorder: ${error?.message ?? error}`, "error");
    }
    store.refresh();
  };
  const sessions = store.state.sessions.filter(
    (session) => session.project_id === project.id && !session.archived,
  );
  if (!wss.length)
    return (
      <Empty icon={FolderTree} title="No workstreams yet">
        Import history to seed them from repo folders, or create one. Chats are grouped project →
        workstream → ticket.
      </Empty>
    );
  return (
    <div className="space-y-2">
      {wss.map((workstreamItem, i) => {
        const mine = sessions.filter((session) => session.workstream_id === workstreamItem.id);
        return (
          <WorkstreamRow
            key={workstreamItem.id}
            workstream={workstreamItem}
            i={i}
            count={wss.length}
            onMove={(level) => move(i, level)}
            chats={mine.length}
            live={mine.filter(isLive).length}
          />
        );
      })}
      <p className="pt-1 text-2xs text-ink-4">
        Match paths (relative to an import root, or absolute) and keywords help classify imported
        and new chats. Deleting a workstream moves its chats to Unsorted.
      </p>
    </div>
  );
}
