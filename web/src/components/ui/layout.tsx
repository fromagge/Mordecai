import { useState, type ReactNode } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { cn, load, save } from "@/lib/util";

export function Empty({
  icon: Icon,
  title,
  children,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-6 py-10 text-center",
        className,
      )}
    >
      {Icon && (
        <div
          className={
            "mb-1 flex h-10 w-10 items-center justify-center rounded-xl border " +
            "border-white/[0.06] bg-white/[0.02] text-ink-3"
          }
        >
          <Icon size={18} />
        </div>
      )}
      <div className="text-sm font-medium text-ink-2">{title}</div>
      {children && <div className="max-w-sm text-xs leading-relaxed text-ink-3">{children}</div>}
    </div>
  );
}
export function Section({
  title,
  icon: Icon,
  actions,
  children,
  className,
  bodyClass,
}: {
  title: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClass?: string;
}) {
  return (
    <section className={cn("card", className)}>
      <header className="card-header">
        {Icon && <Icon size={14} className="text-ink-3" />}
        <h2 className="text-sm font-medium text-ink">{title}</h2>
        <div className="flex-1" />
        {actions}
      </header>
      <div className={cn("p-4", bodyClass)}>{children}</div>
    </section>
  );
}
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size = "sm",
}: {
  value: T;
  options: { value: T; label: string; title?: string }[];
  onChange: (value: T) => void;
  label: string;
  size?: "sm" | "xs";
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-md border border-white/[0.07] bg-black/20 p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          role="radio"
          aria-checked={value === option.value}
          title={option.title}
          onClick={() => onChange(option.value)}
          className={cn(
            // The touch rule makes every button 40px tall; a segmented control stays compact.
            "!min-h-0 !min-w-0 rounded-[5px] px-2 font-medium transition-colors",
            size === "xs" ? "h-5 text-2xs max-md:h-6" : "h-6 text-xs",
            value === option.value
              ? "bg-white/[0.09] text-ink shadow-sm"
              : "text-ink-3 hover:text-ink-2",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
export function Disclosure({
  title,
  icon: Icon,
  summary,
  actions,
  children,
  defaultOpen = false,
  persist,
  className,
  bodyClass,
}: {
  title: ReactNode;
  icon?: LucideIcon | ((data: { size?: number; className?: string }) => JSX.Element);
  summary?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  persist?: string;
  className?: string;
  bodyClass?: string;
}) {
  const [open, setOpenState] = useState<boolean>(() =>
    persist ? load(`sw.disc.${persist}`, defaultOpen) : defaultOpen,
  );
  const setOpen = (flag: boolean) => {
    setOpenState(flag);
    if (persist) save(`sw.disc.${persist}`, flag);
  };
  return (
    <section className={cn("card", className)}>
      <header
        className={cn(
          "flex min-h-[2.5rem] items-center gap-2 px-3",
          open && "border-b border-white/[0.05]",
        )}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left"
        >
          <ChevronRight
            size={13}
            className={cn("shrink-0 text-ink-3 transition-transform", open && "rotate-90")}
          />
          {Icon && <Icon size={14} className="shrink-0 text-ink-3" />}
          <h2 className="shrink-0 text-sm font-medium text-ink">{title}</h2>
          {summary != null && (
            <span className="min-w-0 truncate text-xs text-ink-3">{summary}</span>
          )}
        </button>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </header>
      {open && <div className={bodyClass ?? "p-4 max-md:p-3"}>{children}</div>}
    </section>
  );
}
