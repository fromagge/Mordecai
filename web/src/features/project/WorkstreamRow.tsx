import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { api } from "@/api/client";
import type { Workstream } from "@/types";
import { menuBelow } from "@/components/ui/ContextMenu";
import { toast } from "@/components/ui/Dialogs";
import { WS_COLORS } from "@/lib/actions/actionHelpers";
import { useStore } from "@/store/storeContext";
import { deleteWorkstream } from "@/lib/actions/workstreamActions";
import { splitList } from "./ImportSettings";
import { ColorDot } from "@/components/ui/indicators";

export function WorkstreamRow({
  workstream: workstream,
  i,
  count: count,
  onMove,
  chats,
  live,
}: {
  workstream: Workstream;
  i: number;
  count: number;
  onMove: (dir: -1 | 1) => void;
  chats: number;
  live: number;
}) {
  const store = useStore();
  const [name, setName] = useState(workstream.name);
  const mp = workstream.match_paths ?? [],
    kw = workstream.keywords ?? [];
  const [paths, setPaths] = useState(mp.join(", "));
  const [keywords, setKeywords] = useState(kw.join(", "));
  useEffect(() => {
    setName(workstream.name);
    setPaths(mp.join(", "));
    setKeywords(kw.join(", "));
  }, [workstream.name, mp.join(","), kw.join(",")]);
  const patch = async (partial: Partial<Workstream>) => {
    try {
      await api.updateWorkstream(workstream.id, partial);
      await store.refresh();
    } catch (error: any) {
      toast(`Could not update ${workstream.name}: ${error?.message ?? error}`, "error");
    }
  };
  const commitName = () => {
    const trimItem = name.trim();
    if (!trimItem) setName(workstream.name);
    else if (trimItem !== workstream.name) patch({ name: trimItem });
  };
  const commitList = (key: "match_paths" | "keywords", text: string) => {
    const next = splitList(text);
    if (JSON.stringify(next) !== JSON.stringify(workstream[key] ?? [])) patch({ [key]: next });
  };
  return (
    <div
      className={
        "group grid grid-cols-[auto_1fr_auto] gap-x-3 gap-y-2 rounded-lg border border-line " +
        "bg-black/10 px-3 py-2.5"
      }
    >
      <button
        aria-label={`Color of ${workstream.name}`}
        title="Change color"
        className={
          "mt-1.5 flex h-5 w-5 items-center justify-center rounded-md ring-1 ring-white/10 " +
          "hover:ring-white/30"
        }
        onClick={(event) =>
          menuBelow(
            event.currentTarget,
            WS_COLORS.map((text) => ({
              label: text,
              swatch: text,
              checked: text === workstream.color,
              onSelect: () => patch({ color: text }),
            })),
          )
        }
      >
        <ColorDot color={workstream.color} square className="h-3 w-3" />
      </button>
      <div className="min-w-0 space-y-2">
        <div className="flex items-center gap-2">
          <input
            className={
              "h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 " +
              "text-sm font-medium text-ink outline-none hover:border-white/10 " +
              "focus:border-accent/50"
            }
            value={name}
            aria-label={`Name of ${workstream.name}`}
            onChange={(event) => setName(event.target.value)}
            onBlur={commitName}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              )
                event.currentTarget.blur();
              if (event.key === "Escape") {
                setName(workstream.name);
                event.currentTarget.blur();
              }
            }}
          />
          <span className="shrink-0 font-mono text-2xs text-ink-3">
            {chats} chat{chats === 1 ? "" : "s"}
            {live ? ` · ${live} live` : ""}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 max-[640px]:grid-cols-1">
          <input
            className="input h-7 py-0 font-mono text-xs"
            value={paths}
            placeholder="Match paths (sample-tracker-svc, …)"
            aria-label={`Match paths of ${workstream.name}`}
            onChange={(event) => setPaths(event.target.value)}
            onBlur={() => commitList("match_paths", paths)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              )
                event.currentTarget.blur();
            }}
          />
          <input
            className="input h-7 py-0 text-xs"
            value={keywords}
            placeholder="Keywords (retention, sample, …)"
            aria-label={`Keywords of ${workstream.name}`}
            onChange={(event) => setKeywords(event.target.value)}
            onBlur={() => commitList("keywords", keywords)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              )
                event.currentTarget.blur();
            }}
          />
        </div>
      </div>
      <div className="flex flex-col items-center gap-0.5">
        <button
          className="icon-btn"
          aria-label={`Move ${workstream.name} up`}
          disabled={i === 0}
          onClick={() => onMove(-1)}
        >
          <ArrowUp size={12} />
        </button>
        <button
          className="icon-btn"
          aria-label={`Move ${workstream.name} down`}
          disabled={i === count - 1}
          onClick={() => onMove(1)}
        >
          <ArrowDown size={12} />
        </button>
        <button
          className="icon-btn hover:text-err"
          aria-label={`Delete ${workstream.name}`}
          onClick={() => deleteWorkstream(store, workstream)}
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  );
}
