import { useEffect, useMemo, useRef } from "react";
import {
  ChevronDown,
  Maximize2,
  Minimize2,
  Plus,
  SquareTerminal,
  X,
  ExternalLink,
} from "lucide-react";
import { parseKey } from "@/lib/layout";
import { cn } from "@/lib/util";
import { menuBelow, menuAt } from "@/components/ui/ContextMenu";
import { TerminalBody } from "./TerminalView";
import { useIsMobile } from "@/lib/media";
import { useStore } from "@/store/storeContext";
import { terminalMenu } from "@/lib/actions/terminalActions";
import { ProjectAvatar } from "@/components/ui/avatars";
import { agentLabel } from "@/lib/format/agent";

const MIN_H = 120;
const base = (text: string) => text.replace(/\/+$/, "").split("/").pop() || text;

export function usePanelProject() {
  const { layout, activeKey, projectOfTab, state, currentProject } = useStore();
  const last = useRef<string | undefined>(undefined);
  const key = activeKey ?? layout.groups[layout.focus]?.active;
  const fromTab = projectOfTab(key ? parseKey(key) : undefined);
  if (fromTab) last.current = fromTab;
  const pid = fromTab ?? currentProject ?? last.current ?? state.projects[0]?.id;
  return state.projects.find((project) => project.id === pid);
}

export default function BottomPanel() {
  const store = useStore();
  const { panel, setPanel, state, newTerminal, closeTerminal, activeKey, session } = store;
  const panelProject = usePanelProject();
  const node = state.nodes.find((node) => node.id === panelProject?.node_id);
  const entry = panelProject ? panel.byProject[panelProject.id] : undefined;
  const terms = useMemo(
    () =>
      (entry?.terms ?? [])
        .map((id) => state.terminals.find((terminal) => terminal.id === id))
        .filter((terminal): terminal is NonNullable<typeof terminal> => !!terminal),
    [entry, state.terminals],
  );
  const active = terms.find((term) => term.id === entry?.active) ?? terms[terms.length - 1];
  const creating = useRef<Record<string, boolean>>({});
  const mobile = useIsMobile();

  // Only auto-start a shell when the user opens the panel, not when switching projects.
  const wantTerm = useRef(false);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (panel.open && !wasOpen.current) wantTerm.current = true;
    if (!panel.open) wantTerm.current = false;
    wasOpen.current = panel.open;
  }, [panel.open]);
  useEffect(() => {
    if (!panel.open || !panelProject || !node?.online || !wantTerm.current) return;
    if (terms.some((term) => term.status === "open") || creating.current[panelProject.id]) return;
    creating.current[panelProject.id] = true;
    wantTerm.current = false;
    const chat = activeKey?.startsWith("session:") ? session(activeKey.slice(8)) : undefined;
    const cwd = chat?.project_id === panelProject.id ? chat.cwd : panelProject.default_cwd;
    newTerminal(panelProject.id, { where: "panel", cwd, title: `Term · ${base(cwd)}` });
    window.setTimeout(() => {
      creating.current[panelProject.id] = false;
    }, 1500);
  }, [panel.open, panelProject?.id, node?.online, terms.length]);

  const setActive = (id: string) =>
    panelProject &&
    setPanel((panelState) => ({
      ...panelState,
      byProject: {
        ...panelState.byProject,
        [panelProject.id]: {
          terms: panelState.byProject[panelProject.id]?.terms ?? [],
          active: id,
        },
      },
    }));
  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const y0 = event.clientY,
      h0 = panel.height;
    const max = window.innerHeight - 160;
    const move = (ev: MouseEvent) =>
      setPanel((panelState) => ({
        ...panelState,
        maximized: false,
        height: Math.min(max, Math.max(MIN_H, h0 - (ev.clientY - y0))),
      }));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const agentItems = () => [
    {
      label: "Shell",
      icon: SquareTerminal,
      onSelect: () =>
        panelProject &&
        newTerminal(panelProject.id, {
          where: "panel",
          title: `Term · ${base(panelProject.default_cwd)}`,
        }),
    },
    ...(node?.agents ?? [])
      .filter((agentInfo) => agentInfo.kind === "claude")
      .map((agentInfo) => ({
        label: `${agentLabel(agentInfo.name, node?.agents)} shell`,
        hint: "Profile env",
        onSelect: () =>
          panelProject && newTerminal(panelProject.id, { where: "panel", agent: agentInfo.name }),
      })),
  ];

  return (
    <div
      className={cn(
        "relative flex min-h-0 flex-col border-t border-line-strong bg-panel",
        panel.maximized ? "flex-1" : "shrink-0",
        mobile && "pb-safe",
      )}
      style={panel.maximized ? undefined : { height: mobile ? "45vh" : panel.height }}
      aria-label="Terminal panel"
      role="region"
    >
      {!panel.maximized && !mobile && (
        <div
          onMouseDown={startResize}
          onDoubleClick={() => setPanel((panelState) => ({ ...panelState, height: 260 }))}
          className={
            "absolute inset-x-0 -top-[3px] z-10 h-[0.375rem] cursor-row-resize " +
            "transition-colors hover:bg-accent/40"
          }
        />
      )}
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-line pl-3 pr-1.5">
        <span className="section-title mr-1 max-md:hidden">Terminal</span>
        {panelProject && (
          <span
            className="mr-1 flex min-w-0 items-center gap-1.5 text-2xs text-ink-3"
            title={panelProject.name}
          >
            <ProjectAvatar pick={panelProject} size="xs" />
            <span className="truncate max-md:hidden">{panelProject.name}</span>
          </span>
        )}
        <div
          className={
            "flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto " + "[scrollbar-width:none]"
          }
          role="tablist"
          aria-label="Panel terminals"
        >
          {terms.map((term) => (
            <div
              key={term.id}
              role="tab"
              aria-selected={term.id === active?.id}
              onClick={() => setActive(term.id)}
              onContextMenu={(event) => menuAt(event, terminalMenu(store, term))}
              className={cn(
                "group flex h-6 max-w-[12.5rem] shrink-0 cursor-pointer items-center gap-1.5 " +
                  "rounded-md pl-2 pr-1 text-xs transition-colors",
                term.id === active?.id
                  ? "bg-white/[0.08] text-ink"
                  : "text-ink-3 hover:bg-white/[0.04] hover:text-ink-2",
              )}
            >
              <SquareTerminal
                size={11}
                className={term.status === "open" ? "text-ok/80" : "text-ink-4"}
              />
              <span className="truncate">{term.title}</span>
              <button
                aria-label="Close panel terminal"
                title="Close terminal"
                className="icon-btn h-5 w-5 text-ink-4 hover:text-ink"
                onClick={(event) => {
                  event.stopPropagation();
                  closeTerminal(term.id);
                  if (terms.length === 1)
                    setPanel((panelState) => ({ ...panelState, open: false }));
                }}
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
        <button
          title="Add terminal"
          aria-label="Add terminal"
          className="icon-btn"
          disabled={!panelProject}
          onClick={() =>
            panelProject &&
            newTerminal(panelProject.id, {
              where: "panel",
              title: `Term · ${base(panelProject.default_cwd)}`,
            })
          }
        >
          <Plus size={14} />
        </button>
        <button
          title="Add terminal with agent profile"
          aria-label="Choose terminal profile"
          className="icon-btn w-4"
          disabled={!panelProject}
          onClick={(event) => menuBelow(event.currentTarget, agentItems())}
        >
          <ChevronDown size={12} />
        </button>
        {active && (
          <button
            title="Open as editor tab"
            aria-label="Open panel terminal as tab"
            className="icon-btn"
            onClick={() => store.openTab({ kind: "term", id: active.id })}
          >
            <ExternalLink size={13} />
          </button>
        )}
        <button
          title={panel.maximized ? "Restore panel" : "Maximize panel"}
          aria-label={panel.maximized ? "Restore panel" : "Maximize panel"}
          className="icon-btn"
          onClick={() =>
            setPanel((panelState) => ({ ...panelState, maximized: !panelState.maximized }))
          }
        >
          {panel.maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
        <button
          title="Hide panel (Ctrl+`)"
          aria-label="Hide terminal panel"
          className="icon-btn"
          onClick={() => setPanel((panelState) => ({ ...panelState, open: false }))}
        >
          <X size={14} />
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        {terms.map((term) => (
          <div
            key={term.id}
            className={cn("absolute inset-0", term.id !== active?.id && "invisible")}
          >
            <TerminalBody termId={term.id} focus={false} />
          </div>
        ))}
        {!terms.length && (
          <div className="flex h-full items-center justify-center text-xs text-ink-3">
            {!panelProject
              ? "No project"
              : !node?.online
                ? `${node?.hostname ?? "Node"} is offline`
                : "Opening a shell…"}
          </div>
        )}
      </div>
    </div>
  );
}
