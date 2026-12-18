import { type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

export function Skeleton() {
  return (
    <div className="space-y-5 px-5 py-4">
      {[...Array(6)].map((_, i) => (
        <div key={i} className="flex gap-2.5">
          <div className="skeleton h-9 w-9 rounded-lg" />
          <div className="flex-1 space-y-1.5">
            <div className="skeleton h-3 w-32" />
            <div className="skeleton h-3 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}
export type View =
  | { kind: "dms"; id?: string }
  | { kind: "threads" }
  | { kind: "activity" }
  | { kind: "mentions" }
  | { kind: "list"; id: string }
  | { kind: "channel"; id: string }
  | { kind: "search"; q: string };
export function PaneHeader({
  onBack,
  children,
  actions,
}: {
  onBack?: () => void;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header
      className={
        "flex min-h-[3.1rem] shrink-0 items-center gap-2 border-b border-[var(--sk-line)] px-5 " +
        "max-md:px-2"
      }
    >
      {onBack && (
        <button
          className="sk-icon-btn max-md:min-h-11 max-md:min-w-11"
          aria-label="Back to conversations"
          title="Back"
          onClick={onBack}
        >
          <ArrowLeft size={16} />
        </button>
      )}
      <div className="min-w-0 flex-1">{children}</div>
      {actions}
    </header>
  );
}
export const paneTitle =
  "flex items-center gap-2 text-[1.125rem] font-black leading-6 text-[var(--sk-text)]";
/**
 * Clicks on a list entry open it, except clicks on the controls inside (links, reactions, menus,
 * the composer).
 */
export const onEntry = (open: () => void) => (event: React.MouseEvent) => {
  if (
    (event.target as Element).closest(
      "a, button, input, textarea, select, [role=menu], [role=menuitem], [role=dialog], " +
        "[role=separator]",
    )
  )
    return;
  if (window.getSelection()?.toString()) return; // selecting text isn't a click
  open();
};
