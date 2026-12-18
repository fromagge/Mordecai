import { clockTime } from "@/lib/format/time";

export const tsDate = (ts: string) => new Date(parseFloat(ts) * 1000);
export const fmtTime = (ts: string) => clockTime(tsDate(ts));
export const fmtDay = (ts: string) => {
  const tsDateItem = tsDate(ts);
  const today = new Date();
  const date = new Date();
  date.setDate(today.getDate() - 1);
  if (tsDateItem.toDateString() === today.toDateString()) return "Today";
  if (tsDateItem.toDateString() === date.toDateString()) return "Yesterday";
  // Slack: "Wednesday, October 28th" (with the year when it isn't this year).
  const dateItem = tsDateItem.getDate(),
    th =
      dateItem % 100 >= 11 && dateItem % 100 <= 13
        ? "th"
        : (["th", "st", "nd", "rd"][dateItem % 10] ?? "th");
  const weekdayMonth = tsDateItem.toLocaleDateString("en-US", { weekday: "long", month: "long" });
  return (
    `${weekdayMonth.replace(/^(\w+) (\w+)$/, "$2, $1")}` +
    ` ${dateItem}${th}` +
    `${tsDateItem.getFullYear() !== today.getFullYear() ? `, ${tsDateItem.getFullYear()}` : ""}`
  );
};
export const fmtWhen = (ts: string) => {
  const fmtDayItem = fmtDay(ts);
  return fmtDayItem === "Today"
    ? fmtTime(ts)
    : fmtDayItem === "Yesterday"
      ? `Yesterday ${fmtTime(ts)}`
      : tsDate(ts).toLocaleDateString([], { month: "short", day: "numeric" });
};
export const fmtLastReply = (ts: string) => {
  const fmtDayItem = fmtDay(ts);
  return fmtDayItem === "Today"
    ? `today at ${fmtTime(ts)}`
    : fmtDayItem === "Yesterday"
      ? `yesterday at ${fmtTime(ts)}`
      : `${tsDate(ts).toLocaleDateString([], { month: "short", day: "numeric" })}`;
};
// "1 min", "28 mins", "Yesterday", "Wednesday", "Oct 12": how Slack dates its DM list.
export const dmWhen = (ts: number) => {
  if (!ts) return "";
  const date = new Date(ts),
    now = Date.now(),
    mins = Math.floor((now - ts) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"}`;
  const day = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(date)) / 86400000);
  if (days === 0) return clockTime(date);
  if (days === 1) return "Yesterday";
  if (days < 7) return date.toLocaleDateString([], { weekday: "long" });
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}),
  });
};
export const fmtAgo = (ts: string) => {
  const mins = Math.floor((Date.now() - tsDate(ts).getTime()) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins} ${mins === 1 ? "min" : "mins"}`;
  return fmtWhen(ts);
};
export const oneLine = (text: string) =>
  text
    .replace(/```[\s\S]*?```/g, "[code]")
    .replace(/\s+/g, " ")
    .trim();

// Like oneLine but keeps single line breaks, so a multi-line message previews as lines rather
// than one run-on sentence. Blank lines collapse so the preview has no paragraph gaps.
export const previewLines = (text: string) =>
  text
    .replace(/```[\s\S]*?```/g, "[code]")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[\s]*/g, "\n")
    .trim();
