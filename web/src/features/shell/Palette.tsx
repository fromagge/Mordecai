import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/api/client";
import type { SearchHit } from "@/types";
import { splitActive } from "@/lib/layout";
import { useStore } from "@/store/storeContext";

interface Item {
  label: string;
  hint: string;
  run: () => void;
  search?: boolean;
}

export default function Palette() {
  const {
    paletteOpen,
    setPaletteOpen,
    state,
    openTab,
    openNewChat,
    newTerminal,
    knowledge,
    setPanel,
    updateLayout,
    activeKey,
    sideShells,
    openSideShell,
  } = useStore();
  const navigate = useNavigate();
  const [text, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (paletteOpen) {
      setQ("");
      setSel(0);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [paletteOpen]);

  const items = useMemo<Item[]>(() => {
    const pn = (id: string) => state.projects.find((project) => project.id === id)?.name ?? "";
    const wn = (id?: string) =>
      id ? state.workstreams.find((workstream) => workstream.id === id)?.name : undefined;
    const id = activeKey?.startsWith("session:")
      ? activeKey.slice(8)
      : Object.keys(sideShells).find((sid) => `term:${sideShells[sid]}` === activeKey);
    const chat = state.sessions.find((session) => session.id === id);
    return [
      ...state.sessions
        .filter((session) => !session.archived)
        .map((session) => ({
          label: session.title,
          hint: [
            "chat",
            pn(session.project_id),
            wn(session.workstream_id),
            (session.ticket_keys ?? [])[0],
          ]
            .filter(Boolean)
            .join(" · "),
          run: () => openTab({ kind: "session", id: session.id }),
        })),
      ...state.terminals.map((terminal) => ({
        label: terminal.title,
        hint: `Terminal · ${pn(terminal.project_id)}`,
        run: () => openTab({ kind: "term", id: terminal.id }),
      })),
      ...state.workstreams.map((workstream) => ({
        label: workstream.name,
        hint: `Workstream · ${pn(workstream.project_id)}`,
        run: () => openTab({ kind: "workstream", id: workstream.id }),
      })),
      ...Object.entries(knowledge).flatMap(([pid, knowledge]) =>
        (knowledge?.tickets ?? []).map((ticket) => ({
          label: `${ticket.key} ${ticket.summary}`,
          hint: `Ticket · ${pn(pid)}`,
          run: () => openTab({ kind: "ticket", id: `${pid}:${ticket.key}` }),
        })),
      ),
      ...state.projects.flatMap((project) => [
        {
          label: `New chat in ${project.name}`,
          hint: "Action",
          run: () => openNewChat({ projectId: project.id }),
        },
        {
          label: `New terminal in ${project.name}`,
          hint: "Action",
          run: () => newTerminal(project.id),
        },
        {
          label: project.name,
          hint: "Project",
          run: () => openTab({ kind: "project", id: project.id }),
        },
      ]),
      ...state.workstreams.map((workstream) => ({
        label: `New chat in ${workstream.name}`,
        hint: `Action · ${pn(workstream.project_id)}`,
        run: () => openNewChat({ projectId: workstream.project_id, workstream_id: workstream.id }),
      })),
      ...(chat
        ? [
            {
              label: "Toggle shell beside chat",
              hint: "Ctrl Shift `",
              run: () => openSideShell(chat, true),
            },
          ]
        : []),
      {
        label: "Toggle terminal panel",
        hint: "Ctrl `",
        run: () => setPanel((panelState) => ({ ...panelState, open: !panelState.open })),
      },
      { label: "Split editor right", hint: "Ctrl \\", run: () => updateLayout(splitActive) },
      { label: "Settings", hint: "Page", run: () => navigate("/settings") },
      { label: "Toolbox", hint: "Page", run: () => navigate("/settings?tab=toolbox") },
      { label: "Research", hint: "Page", run: () => navigate("/research") },
      { label: "Portals", hint: "Page", run: () => navigate("/portals") },
      { label: "Recipes", hint: "Page", run: () => navigate("/recipes") },
      { label: "Shopping list", hint: "Page", run: () => navigate("/shopping") },
    ];
  }, [
    state,
    openTab,
    openNewChat,
    newTerminal,
    navigate,
    knowledge,
    setPanel,
    updateLayout,
    activeKey,
    sideShells,
    openSideShell,
  ]);

  const filtered = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return items
      .filter((i) => words.every((word) => (i.label + " " + i.hint).toLowerCase().includes(word)))
      .slice(0, 12);
  }, [items, text]);

  useEffect(() => {
    const term = text.trim();
    setHits([]);
    if (!paletteOpen || term.length < 2) {
      setSearching(false);
      return;
    }
    setSearching(true);
    let stale = false;
    const setTimeoutItem = window.setTimeout(() => {
      api
        .search(term)
        .then((searchHits) => {
          if (!stale) setHits(searchHits.slice(0, 20));
        })
        .catch(() => {})
        .finally(() => {
          if (!stale) setSearching(false);
        });
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(setTimeoutItem);
    };
  }, [text, paletteOpen]);

  const all = useMemo<Item[]>(
    () => [
      ...filtered,
      ...hits.map((hit) => ({
        label: hit.title,
        hint: hit.snippet,
        search: true,
        run: () => {
          openTab({ kind: "session", id: hit.session_id });
          navigate(`/s/${hit.session_id}?seq=${hit.seq}`);
        },
      })),
    ],
    [filtered, hits, openTab, navigate],
  );

  if (!paletteOpen) return null;
  const run = (i?: Item) => {
    if (!i) return;
    setPaletteOpen(false);
    i.run();
  };
  return (
    <div
      className={
        "fixed inset-0 z-50 flex items-start justify-center bg-black/60 " +
        "pt-[14vh] backdrop-blur-[2px] animate-fade-in"
      }
      onMouseDown={() => setPaletteOpen(false)}
    >
      <div
        role="dialog"
        aria-label="Command palette"
        className={
          "w-[38.75rem] max-w-[94vw] overflow-hidden rounded-xl border " +
          "border-white/10 bg-overlay shadow-pop animate-pop-in"
        }
        onMouseDown={(event) => event.stopPropagation()}
      >
        <input
          ref={input}
          className={
            "w-full border-0 border-b border-white/[0.07] bg-transparent px-4 " +
            "py-3.5 text-base outline-none focus:ring-0"
          }
          placeholder="Switch tab, new chat…"
          value={text}
          onChange={(event) => {
            setQ(event.target.value);
            setSel(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setPaletteOpen(false);
            else if (event.key === "ArrowDown") {
              event.preventDefault();
              setSel((count) => Math.min(count + 1, all.length - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setSel((count) => Math.max(count - 1, 0));
            } else if (event.key === "Enter") run(all[sel]);
          }}
        />
        <div className="max-h-[23.75rem] overflow-y-auto p-1.5">
          {all.map((i, index) => (
            <div key={index}>
              {i.search && !all[index - 1]?.search && (
                <div className="section-title px-3 pb-1 pt-2.5">Search chats…</div>
              )}
              <div
                className={
                  "flex cursor-pointer items-center justify-between " +
                  "rounded-md px-3 py-1.5 text-sm " +
                  (index === sel ? "bg-white/[0.08] text-white" : "text-ink-2")
                }
                onMouseEnter={() => setSel(index)}
                onClick={() => run(i)}
              >
                <span className="truncate">{i.label}</span>
                <span
                  className={
                    "ml-3 text-xs text-ink-3 " + (i.search ? "min-w-0 truncate" : "shrink-0")
                  }
                >
                  {i.hint}
                </span>
              </div>
            </div>
          ))}
          {searching && !hits.length && (
            <div className="px-4 py-2 text-xs text-ink-3">Searching chats…</div>
          )}
          {!all.length && !searching && (
            <div className="px-4 py-3 text-sm text-ink-3">No matches</div>
          )}
        </div>
      </div>
    </div>
  );
}
