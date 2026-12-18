import { type ReactNode } from "react";

export function Side({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      className={
        "border-t border-[var(--gh-muted-border)] pb-4 " + "pt-4 first:border-t-0 first:pt-1"
      }
    >
      <h3 className="mb-2 text-xs font-semibold leading-[1.125rem] text-[var(--gh-muted)]">
        {title}
      </h3>
      <div className="text-xs leading-[1.125rem] text-[var(--gh-fg)]">{children}</div>
    </section>
  );
}
