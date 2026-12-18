import { useState } from "react";
import { FileChip } from "./Composer";
import { MediaPreview } from "./MediaPreview";
import { ModelView } from "./ModelView";
import type { SharedMedia } from "@/types/trace";

// Inline card for a shared 3D model: a still render (tap opens the full interactive viewer)
// and the Download chip.
export function ModelTile({ item, label }: { item: SharedMedia; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="w-full max-w-sm space-y-1.5">
      <button
        type="button"
        aria-label={`Open 3D preview of ${label}`}
        onClick={() => setOpen(true)}
        className={
          "relative block h-56 w-full overflow-hidden rounded border " +
          "border-line-strong bg-black/40 hover:border-white/25"
        }
      >
        <div className="pointer-events-none h-full w-full">
          <ModelView src={item.src} />
        </div>
        <span className="absolute left-1.5 top-1.5 rounded bg-black/60 px-1.5 text-2xs">3D</span>
      </button>
      <FileChip name={item.name ?? "model.stl"} size={item.size} href={item.src} />
      {open && (
        <MediaPreview
          items={[{ m: item, label }]}
          index={0}
          onIndex={() => {}}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
