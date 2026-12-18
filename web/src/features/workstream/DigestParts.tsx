import { Loader2, RefreshCw } from "lucide-react";
import { DigestSummary } from "@/features/overview/DigestSummary";

export const Skeleton = () => (
  <div className="page">
    <div className="skeleton h-7 w-64" />
    <div className="skeleton h-4 w-full max-w-md" />
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <div className="skeleton h-64" />
      <div className="skeleton h-64" />
    </div>
  </div>
);
export function DigestBody({ loaded, md, empty }: { loaded: boolean; md?: string; empty: string }) {
  if (!loaded)
    return (
      <div className="space-y-2">
        <div className="skeleton h-4 w-3/4" />
        <div className="skeleton h-4 w-2/3" />
        <div className="skeleton h-4 w-1/2" />
      </div>
    );
  if (md) return <DigestSummary md={md} />;
  return <p className="text-sm leading-relaxed text-ink-3">{empty}</p>;
}
export function RegenerateButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button
      className="icon-btn"
      aria-label="Regenerate digest"
      title="Regenerate digest"
      disabled={busy}
      onClick={onClick}
    >
      {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
    </button>
  );
}
