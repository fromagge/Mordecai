import { useRef, type ReactNode } from "react";
import { useMedia } from "@/lib/media";
import { DRAWER_QUERY } from "@/features/rail/railConstants";
import { MobileBar } from "./MobileBar";
import { Group } from "./TabSheet";
import { useStore } from "@/store/storeContext";

export default function EditorArea({ outlet, onMenu }: { outlet: ReactNode; onMenu: () => void }) {
  const { layout, updateLayout } = useStore();
  const box = useRef<HTMLDivElement>(null);
  const drawer = useMedia(DRAWER_QUERY);
  if (drawer) {
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-col">
        <MobileBar onMenu={onMenu} />
        <div className="flex min-h-0 flex-1 flex-col">
          <Group
            key={layout.focus}
            count={layout.focus}
            outlet={outlet}
            onMenu={onMenu}
            strip={false}
          />
        </div>
      </div>
    );
  }
  const two = layout.groups.length > 1;
  const startDrag = (event: React.MouseEvent) => {
    event.preventDefault();
    const el = box.current;
    if (!el) return;
    const boundingClientRect = el.getBoundingClientRect();
    const move = (ev: MouseEvent) =>
      updateLayout((layout) => ({
        ...layout,
        ratio: Math.min(
          0.8,
          Math.max(0.2, (ev.clientX - boundingClientRect.left) / boundingClientRect.width),
        ),
      }));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  return (
    <div ref={box} className="flex h-full min-h-0 min-w-0">
      <div
        className="flex min-h-0 min-w-0 flex-col"
        style={{ flex: two ? `${layout.ratio} 1 0` : "1 1 0" }}
      >
        <Group count={0} outlet={outlet} onMenu={onMenu} />
      </div>
      {two && (
        <>
          <div
            role="separator"
            aria-label="Resize editor groups"
            aria-orientation="vertical"
            onMouseDown={startDrag}
            onDoubleClick={() => updateLayout((layout) => ({ ...layout, ratio: 0.5 }))}
            title="Drag to resize"
            className={
              "relative w-px shrink-0 cursor-col-resize bg-white/[0.07] before:absolute " +
              "before:inset-y-0 before:-left-1 before:-right-1 before:z-10 hover:bg-accent/60"
            }
          />
          <div
            className="flex min-h-0 min-w-0 flex-col"
            style={{ flex: `${1 - layout.ratio} 1 0` }}
          >
            <Group count={1} outlet={outlet} onMenu={onMenu} />
          </div>
        </>
      )}
    </div>
  );
}
