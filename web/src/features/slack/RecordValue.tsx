import { type ReactNode } from "react";
import { CalendarDays, Link } from "lucide-react";
import { checkboxValue, linkValue, optionChip, selectValue, userEntries } from "./slackList";

// One Slack Lists cell the way Slack's card shows it (measured against Slack's own: Lato, 15px
// body, label column ~115px, 36px amber icon tile, chips with 4px corners).
export function RecordValue({
  type,
  data: data,
  me,
  link,
}: {
  type: string;
  data: unknown;
  me?: string;
  link: (href: string, label: ReactNode) => ReactNode;
}) {
  switch (type) {
    case "link": {
      const linkValueItem = linkValue(data);
      return linkValueItem ? (
        <span className="flex min-w-0 items-center gap-2 text-[#1d9bd1]">
          <Link size={16} strokeWidth={2.2} className="shrink-0" />
          <span className="min-w-0 truncate">
            {link(
              linkValueItem.url,
              linkValueItem.label && linkValueItem.label !== linkValueItem.url
                ? linkValueItem.label
                : linkValueItem.url,
            )}
          </span>
        </span>
      ) : null;
    }
    case "user":
      return (
        <span className="flex flex-wrap gap-1">
          {userEntries(data).map((userEntry) => (
            <span
              key={userEntry.name}
              className={
                "inline-flex h-[1.7em] items-center gap-1.5 " +
                "overflow-hidden rounded-[4px] bg-[#1d9bd1]/15 pr-1.5 " +
                "font-bold text-[#e8e8e8]"
              }
            >
              {userEntry.image ? (
                <img
                  src={userEntry.image}
                  alt=""
                  loading="lazy"
                  className="h-[1.7em] w-[1.7em] shrink-0 object-cover"
                />
              ) : (
                <span
                  className={
                    "flex h-[1.7em] w-[1.7em] shrink-0 items-center " +
                    "justify-center bg-[#4a3b5c] text-[0.7em] font-bold " +
                    "text-white"
                  }
                >
                  {userEntry.name
                    .split(/\s+/)
                    .map((text) => text[0])
                    .slice(0, 2)
                    .join("")
                    .toUpperCase()}
                </span>
              )}
              <span>
                {userEntry.name}
                {userEntry.name === me ? " (you)" : ""}
              </span>
            </span>
          ))}
        </span>
      );
    case "select":
      return (
        <span className="flex flex-wrap gap-1">
          {selectValue(data).map((selectOpt) => {
            const optionChipItem = optionChip(selectOpt.color);
            return (
              <span
                key={selectOpt.label}
                className="sk-chip inline-flex h-[1.8em] items-center rounded-[4px] px-2"
                style={
                  {
                    "--chip-fg": optionChipItem.fg,
                    "--chip-bg": optionChipItem.bg,
                    "--chip-fg-l": optionChipItem.fgLight,
                    "--chip-bg-l": optionChipItem.bgLight,
                  } as React.CSSProperties
                }
              >
                {selectOpt.label}
              </span>
            );
          })}
        </span>
      );
    case "date": {
      const date = typeof data === "string" ? new Date(`${data}T00:00:00`) : undefined;
      return (
        <span
          className={
            "inline-flex h-[1.6em] w-fit items-center gap-1 " +
            "rounded-[4px] bg-[var(--sk-tint)] px-1 " +
            "text-[var(--sk-strong)]"
          }
        >
          <CalendarDays size={16} className="shrink-0" />
          {date && !isNaN(+date)
            ? date.toLocaleDateString("en-US", {
                month: "2-digit",
                day: "2-digit",
                year: "numeric",
              })
            : String(data)}
        </span>
      );
    }
    case "checkbox":
      return checkboxValue(data) ? (
        <span className="text-[1.1em] leading-none">✅</span>
      ) : (
        <span
          className="inline-block h-4 w-4 rounded-[3px] border border-[var(--sk-muted,#ababad)]"
          aria-label="Unchecked"
        />
      );
    case "vote":
      return <span>{String(data)}</span>;
    default:
      return <span className="min-w-0 truncate">{String(data ?? "")}</span>;
  }
}
