import { useEffect, useState } from "react";
import { Columns3, Loader2, Search } from "lucide-react";
import { api } from "@/api/client";
import { toast } from "@/components/ui/Dialogs";
import { useStore } from "@/store/storeContext";

export type JiraBoardRef = {
  id: number;
  name: string;
  type: string;
  project_key?: string;
  project_name?: string;
};

/** Picks the Jira board a project's Board/Backlog tabs show. */
export default function BoardPicker({
  projectId,
  nodeId,
  current,
  onDone,
}: {
  projectId: string;
  nodeId: string;
  current?: number;
  onDone?: () => void;
}) {
  const store = useStore();
  const [text, setQ] = useState("");
  const [boards, setBoards] = useState<JiraBoardRef[] | null>(null);
  const [suggested, setSuggested] = useState(false);
  const [saving, setSaving] = useState(0);
  useEffect(() => {
    const term = text.trim();
    const key =
      /^[A-Za-z][A-Za-z0-9_]{0,19}$/.test(term) && term === term.toUpperCase() ? term : "";
    const setTimeoutItem = setTimeout(
      () => {
        setBoards(null);
        api
          .rpc<{ boards: JiraBoardRef[]; suggested?: boolean }>(
            nodeId,
            "jira.boards",
            term ? (key ? { project: key } : { name: term }) : {},
          )
          .then(
            (data) => {
              setBoards(data.boards ?? []);
              setSuggested(!!data.suggested);
            },
            (value) => {
              setBoards([]);
              toast(value?.message ?? String(value), "error");
            },
          );
      },
      term ? 300 : 0,
    );
    return () => clearTimeout(setTimeoutItem);
  }, [nodeId, text]);
  const pick = async (jiraBoardRef: JiraBoardRef) => {
    setSaving(jiraBoardRef.id);
    try {
      await api.updateProject(projectId, { jira_board: jiraBoardRef.id });
      await store.refresh();
      onDone?.();
    } catch (error: any) {
      toast(error?.message ?? String(error), "error");
    } finally {
      setSaving(0);
    }
  };
  return (
    <div className="mx-auto w-full max-w-xl space-y-3 px-4 py-8" data-testid="jira-board-picker">
      <div>
        <h2 className="text-lg font-medium text-zinc-100">Choose your Jira board</h2>
        <p className="text-sm text-zinc-500">
          Board and Backlog show this board, like in Jira. You can change it any time.
        </p>
      </div>
      <label className="relative block">
        <Search
          size={14}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
        />
        <input
          className="input pl-9"
          autoFocus
          aria-label="Find a board"
          placeholder="Board name, or a project key like PROJ"
          value={text}
          onChange={(event) => setQ(event.target.value)}
        />
      </label>
      {suggested && !!boards?.length && (
        <div className="text-2xs uppercase tracking-wide text-zinc-500">
          Boards for the projects you work in
        </div>
      )}
      {boards == null ? (
        <div className="flex items-center gap-2 text-sm text-zinc-500">
          <Loader2 size={14} className="animate-spin" />
          Looking for boards…
        </div>
      ) : !boards.length ? (
        <div className="text-sm text-zinc-500">
          No boards found{text ? ` for “${text}”` : ""}. Try a board name or a project key.
        </div>
      ) : (
        <ul className="card divide-y divide-line overflow-hidden">
          {boards.map((board) => (
            <li key={board.id}>
              <button
                className={
                  "flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-white/[0.04] " +
                  "disabled:opacity-60"
                }
                disabled={!!saving}
                onClick={() => pick(board)}
              >
                <Columns3 size={15} className="shrink-0 text-zinc-500" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-zinc-100">{board.name}</span>
                  <span className="block truncate text-2xs text-zinc-500">
                    {[
                      board.project_name || board.project_key,
                      board.type === "scrum"
                        ? "Scrum (sprints + backlog)"
                        : board.type === "kanban"
                          ? "Kanban"
                          : board.type,
                      `#${board.id}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {board.id === current ? (
                  <span className="text-2xs text-emerald-400">Current</span>
                ) : (
                  saving === board.id && (
                    <Loader2 size={14} className="animate-spin text-zinc-400" />
                  )
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
