import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { ZoomImage } from "@/components/ui/ZoomImage";

export function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    const callback = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", callback);
    return () => window.removeEventListener("keydown", callback);
  }, [onClose]);
  return createPortal(
    <div
      role="dialog"
      aria-label="Image preview"
      className="fixed inset-0 z-50 flex flex-col bg-black/85 animate-fade-in"
      onClick={onClose}
    >
      <div className="flex shrink-0 justify-end px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button className="icon-btn h-9 w-9" aria-label="Close preview" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div className="min-h-0 flex-1 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <ZoomImage src={src} alt="Attachment" />
      </div>
    </div>,
    document.body,
  );
}
