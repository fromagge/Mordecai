import { DmFeed } from "./DmFeed";
import { type SlackChannel } from "@/types/slackConversation";
import { cn } from "@/lib/util";

interface DmsViewProps {
  nodeId: string;
  channels: SlackChannel[] | null;
  meName: string | undefined;
  selectedId: string | undefined;
  onOpen: (channel: SlackChannel) => void;
  onBack: (() => void) | undefined;
  mobile: boolean;
  narrow: boolean;
  dmW: number | undefined;
  setDmW: (width: number) => void;
  channelPane: React.ReactNode | null;
}

export function DmsView({
  nodeId,
  channels,
  meName,
  selectedId,
  onOpen,
  onBack,
  mobile,
  narrow,
  dmW,
  setDmW,
  channelPane,
}: DmsViewProps) {
  const list = (
    <DmFeed
      nodeId={nodeId}
      channels={channels ?? []}
      me={meName}
      selected={selectedId}
      onOpen={onOpen}
      onBack={onBack}
    />
  );

  if (mobile || narrow) return selectedId && channelPane ? channelPane : list;

  return (
    <div className="flex min-h-0 flex-1">
      <div
        style={dmW ? { width: `${dmW}rem`, maxWidth: "70%" } : undefined}
        className={
          "relative flex w-[22rem] max-w-[42%] shrink-0 flex-col border-r " +
          "border-[var(--sk-line)]"
        }
      >
        {list}
        <div
          className="absolute right-0 top-0 bottom-0 w-1 bg-transparent hover:bg-[var(--sk-line)] cursor-col-resize"
          style={{ minWidth: "8px" }}
        >
          <div
            className="w-full h-full"
            onMouseDown={(e) => {
              e.preventDefault();
              const startX = e.clientX;
              const startW = dmW ?? 22;
              const onMove = (moveEvent: MouseEvent) => {
                const delta = (startX - moveEvent.clientX) / 16; // convert to rem
                setDmW(Math.max(14, Math.min(44, startW + delta)));
              };
              const onUp = () => {
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
              };
              window.addEventListener("mousemove", onMove);
              window.addEventListener("mouseup", onUp);
            }}
          />
        </div>
      </div>
      <div className="relative flex min-w-0 flex-1 flex-col">
        {channelPane || (
          <div
            className={
              "flex flex-1 items-center justify-center p-6 text-center text-xs " +
              "text-[var(--sk-muted)]"
            }
          >
            Pick a conversation on the left to open it here.
          </div>
        )}
      </div>
    </div>
  );
}
