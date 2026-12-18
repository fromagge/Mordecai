import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function SettingsSubpage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[50rem] space-y-6 px-6 py-8 max-md:px-3 max-md:py-5">
        <div>
          <Link
            to="/settings"
            className="mb-1 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"
          >
            <ChevronLeft size={13} />
            Settings
          </Link>
          <h1 className="page-title text-2xl">{title}</h1>
        </div>
        {children}
      </div>
    </div>
  );
}

export function SettingsLink(props: {
  id: string;
  heading: string;
  to: string;
  icon: ReactNode;
  title: string;
  detail: string;
  badge?: ReactNode;
}) {
  return (
    <section id={props.id} className="space-y-2">
      <h2 className="section-heading">{props.heading}</h2>
      <Link
        to={props.to}
        className="card flex min-h-10 items-center gap-3 px-3 py-2.5 hover:bg-white/[0.03]"
      >
        <span className="shrink-0 text-ink-3">{props.icon}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm text-ink">{props.title}</div>
          <div className="truncate text-2xs text-ink-3">{props.detail}</div>
        </div>
        {props.badge}
        <ChevronRight size={14} className="shrink-0 text-ink-4" />
      </Link>
    </section>
  );
}
