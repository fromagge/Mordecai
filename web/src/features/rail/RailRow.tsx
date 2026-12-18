import { type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/util";
import { rem } from "@/lib/format/css";

export function Row({
  depth,
  active,
  selected,
  dim,
  gutter,
  className,
  children,
  ...rest
}: {
  depth: number;
  active?: boolean;
  selected?: boolean;
  dim?: boolean;
  /** In drawer mode, shift the row right so chevrons sit in the left gutter and icons align. */
  gutter?: boolean;
  className?: string;
  children: ReactNode;
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      style={
        {
          paddingLeft: rem(6 + depth * 14),
          "--pl": rem(6 + depth * 14),
          "--ex": depth === 0 ? "1.5rem" : "0.625rem",
        } as React.CSSProperties
      }
      className={cn(
        "rail-row group relative flex h-row items-center gap-1.5 rounded-md pr-1.5 text-sm " +
          "transition-colors",
        gutter && "max-[900px]:!pl-[calc(var(--pl)+var(--ex))]",
        active
          ? "bg-white/[0.07] text-white"
          : selected
            ? "bg-accent/15 text-ink"
            : "text-ink-2 hover:bg-white/[0.04] hover:text-ink",
        dim && !active && "text-ink-3",
        className,
      )}
    >
      {active && <span className="absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-accent" />}
      {children}
    </div>
  );
}
export const Slot = ({ children }: { children: ReactNode }) => (
  <span className="flex w-4 shrink-0 items-center justify-center">{children}</span>
);
export function Chevron({
  open,
  onClick,
  label,
}: {
  open: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      aria-label={label}
      aria-expanded={open}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      }}
      className={
        "-ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-4 " +
        "hover:text-ink [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-6 " +
        "max-[900px]:h-8 max-[900px]:w-[28px] max-[900px]:min-w-0 max-[900px]:-ml-[30px]"
      }
    >
      <ChevronRight
        size={12}
        className={cn("transition-transform duration-100", open && "rotate-90")}
      />
    </button>
  );
}
