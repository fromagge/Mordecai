import { lazy, Suspense, useCallback, useState } from "react";
import { ArrowLeft, FolderOpen, PanelBottom, RotateCcw, X } from "lucide-react";
import { useStore } from "@/store/storeContext";
import { getHub } from "@/api/wsHub";

const Impl = lazy(() => import("./TerminalImpl"));

export function TerminalBody({ termId, focus = true }: { termId: string; focus?: boolean }) {
  const { terminal, patchTerminal, refresh } = useStore();
  const terminalItem = terminal(termId);
  const [epoch, setEpoch] = useState(0);
  const onExit = useCallback(
    () => patchTerminal(termId, { status: "exited" }),
    [patchTerminal, termId],
  );
  if (!terminalItem) return <div className="p-6 text-ink-3">Terminal not found.</div>;
  const reopen = () => {
    getHub().send({
      type: "term.open",
      term_id: termId,
      project_id: terminalItem.project_id,
      node_id: terminalItem.node_id,
      cwd: terminalItem.cwd,
      cols: 100,
      rows: 30,
      title: terminalItem.title,
    });
    patchTerminal(termId, { status: "open" });
    setEpoch((count) => count + 1);
    setTimeout(refresh, 500);
  };
  return (
    <div className="relative h-full min-h-0 bg-canvas">
      <Suspense fallback={<div className="p-4 text-sm text-ink-3">Loading terminal…</div>}>
        <Impl
          key={epoch}
          termId={termId}
          nodeId={terminalItem.node_id}
          onExit={onExit}
          autoFocus={focus}
        />
      </Suspense>
      {terminalItem.status === "exited" && (
        <div
          className={
            "absolute inset-x-0 bottom-0 flex items-center justify-center gap-3 " +
            "border-t border-white/[0.08] bg-zinc-950/90 px-4 py-3 backdrop-blur"
          }
        >
          <span className="text-sm text-ink-2">Terminal exited</span>
          <button className="btn btn-primary" onClick={reopen}>
            <RotateCcw size={13} />
            Reopen
          </button>
        </div>
      )}
    </div>
  );
}

export default function TerminalView({ termId }: { termId: string }) {
  const { terminal, closeTerminal, setPanel, sideShells, session, openTab, activeKey } = useStore();
  const terminalItem = terminal(termId);
  if (!terminalItem) return <div className="p-6 text-ink-3">Terminal not found.</div>;
  const chat = session(Object.keys(sideShells).find((id) => sideShells[id] === termId) ?? "");
  return (
    <div className="flex h-full flex-col">
      <div
        className={
          "flex h-10 shrink-0 items-center gap-2 border-b border-white/[0.06] " + "px-4 text-sm"
        }
      >
        {chat && (
          <button
            className="btn btn-ghost shrink-0"
            aria-label="Back to chat"
            onClick={() => openTab({ kind: "session", id: chat.id })}
          >
            <ArrowLeft size={13} />
            Chat
          </button>
        )}
        <span className="min-w-0 truncate font-medium text-ink">{terminalItem.title}</span>
        <span className="badge max-w-[40%] font-mono" title={terminalItem.cwd}>
          <FolderOpen size={11} className="shrink-0" />
          <span className="truncate">{terminalItem.cwd}</span>
        </span>
        {terminalItem.status === "exited" && <span className="badge text-ink-3">Exited</span>}
        <div className="flex-1" />
        {terminalItem.status === "open" && (
          <button
            className="btn btn-ghost"
            title="Show this terminal in the bottom panel"
            onClick={() =>
              setPanel((panelState) => ({
                ...panelState,
                open: true,
                maximized: false,
                byProject: {
                  ...panelState.byProject,
                  [terminalItem.project_id]: {
                    terms: [
                      ...new Set([
                        ...(panelState.byProject[terminalItem.project_id]?.terms ?? []),
                        terminalItem.id,
                      ]),
                    ],
                    active: terminalItem.id,
                  },
                },
              }))
            }
          >
            <PanelBottom size={13} />
            In panel
          </button>
        )}
        <button className="btn btn-danger" onClick={() => closeTerminal(termId)}>
          <X size={13} />
          Close terminal
        </button>
      </div>
      <div className="min-h-0 flex-1">
        <TerminalBody termId={termId} focus={activeKey === `term:${termId}`} />
      </div>
    </div>
  );
}
