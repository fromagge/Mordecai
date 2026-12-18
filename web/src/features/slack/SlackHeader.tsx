import { ChevronDown, RefreshCw, SquarePen } from "lucide-react";
import { cn } from "@/lib/util";
import SlackInbox from "./SlackInbox";
import { useStore } from "@/store/storeContext";
import { menuBelow } from "@/components/ui/ContextMenu";
import { type SlackMode } from "./slackTheme";
import { useIsMobile } from "@/lib/media";
import { ResizeHandle, usePaneWidth } from "./Resizable";

interface SlackHeaderProps {
  project:
    | { id: string; name: string; slack_lists?: { id: string; label: string }[]; node_id: string }
    | undefined;
  reachable: boolean;
  nodeId: string;
  mobile: boolean;
  sideW: number | undefined;
  setSideW: (width: number | undefined) => void;
  modePref: "system" | SlackMode;
  setModePref: (kind: "system" | SlackMode) => void;
  onRefresh: () => void;
  onNewMessage: () => void;
}

export function SlackHeader({
  project,
  reachable,
  nodeId,
  mobile,
  sideW,
  setSideW,
  modePref,
  setModePref,
  onRefresh,
  onNewMessage,
}: SlackHeaderProps) {
  const store = useStore();

  if (mobile) return null;

  return (
    <div className="flex h-[3.25rem] shrink-0 items-center gap-2 pl-4 pr-3">
      <ResizeHandle
        side="right"
        width={sideW}
        min={12}
        max={26}
        fallback={() => 16.25}
        onWidth={setSideW}
        label="Resize sidebar"
      />
      <button
        type="button"
        className={
          "flex min-w-0 flex-1 items-center gap-1 text-left text-[1.125rem] font-black " +
          "leading-6 text-[var(--sk-side-strong,#f8f8f8)]"
        }
        title={`${project?.name} · Slack`}
        onClick={(event) =>
          menuBelow(event.currentTarget, [
            { type: "header", label: "Theme" },
            ...(["system", "light", "dark"] as const).map((kind) => ({
              label:
                kind === "system" ? "Sync with OS setting" : kind === "light" ? "Light" : "Dark",
              checked: modePref === kind,
              onSelect: () => setModePref(kind),
            })),
          ])
        }
      >
        <span className="truncate">{project?.name}</span>
        <ChevronDown size={16} className="shrink-0" />
      </button>
      {reachable && store.slackLive[nodeId] && (
        <span
          title="Live: Slack sends changes here as they happen"
          aria-label="Live"
          className="h-2 w-2 shrink-0 rounded-full bg-[#2bac76]"
        />
      )}
      <SlackInbox nodeId={nodeId} />
      <button
        title="Refresh"
        aria-label="Refresh channels"
        className="sk-icon-btn"
        onClick={onRefresh}
      >
        <RefreshCw size={14} />
      </button>
      <button
        title="New message (Ctrl K)"
        aria-label="New message"
        className="sk-icon-btn bg-white/10 text-white"
        onClick={onNewMessage}
      >
        <SquarePen size={15} />
      </button>
    </div>
  );
}
