// Time and date wording. Each helper keeps the exact phrasing its screen has always used, so
// the names say which style they produce.

/** A clock time in the viewer's locale: "3:05 PM". */
export const clockTime = (date: Date) =>
  date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function ago(iso: string) {
  const count = (Date.now() - new Date(iso).getTime()) / 1000;
  if (count < 60) return "just now";
  if (count < 3600) return `${Math.floor(count / 60)}m ago`;
  if (count < 86400) return `${Math.floor(count / 3600)}h ago`;
  return `${Math.floor(count / 86400)}d ago`;
}

/** A length of time as it reads at a glance: "45s", "12m", "3h 5m". */
export function duration(ms: number) {
  const roundItem = Math.round(ms / 60_000);
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  return roundItem < 60 ? `${roundItem}m` : `${Math.floor(roundItem / 60)}h ${roundItem % 60}m`;
}

/**
 * When something paused goes on: a countdown within the hour, a time today, a day and time
 * later.
 */
export function resumes(retryAt: string | undefined, seconds: number) {
  if (!retryAt) return "soon";
  const at = new Date(retryAt);
  if (seconds < 3600)
    return `in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const time = clockTime(at);
  return seconds < 20 * 3600
    ? `at ${time}`
    : `${at.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}, ${time}`;
}

/** `ago` for a timestamp in epoch milliseconds. */
export const agoFromMs = (at: number) => ago(new Date(at).toISOString());

/** `ago` for a timestamp in epoch seconds; empty when there is none. */
export const agoFromEpochSeconds = (sec?: number) =>
  sec ? ago(new Date(sec * 1000).toISOString()) : "";

/** The shortest age: "5m", "3h", "2d" (never under a minute). */
export const agoCompact = (iso: string) => {
  const roundItem = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return roundItem < 60
    ? `${Math.max(1, roundItem)}m`
    : roundItem < 1440
      ? `${Math.round(roundItem / 60)}h`
      : `${Math.round(roundItem / 1440)}d`;
};

/** "Mon, Oct 5, 3:05 PM". */
export const weekdayDateTime = (iso: string) =>
  new Date(iso).toLocaleString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** Just the time when it is today, otherwise the weekday and date as well. */
export const timeOrWeekdayDateTime = (iso: string) => {
  const date = new Date(iso);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
};

// GitHub's relative dates: "yesterday", "3 days ago", "last week", "on Oct 2".
export function githubRelativeDate(iso: string) {
  const date = new Date(iso),
    mins = Math.round((Date.now() - date.getTime()) / 60000),
    days = Math.floor(mins / 1440);
  if (mins < 60) return `${Math.max(1, mins)} minute${mins > 1 ? "s" : ""} ago`;
  if (mins < 1440)
    return `${Math.round(mins / 60)} hour${Math.round(mins / 60) > 1 ? "s" : ""} ago`;
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 14) return "last week";
  if (days < 30) return `${Math.floor(days / 7)} weeks ago`;
  const opts: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
  };
  return `on ${date.toLocaleDateString([], opts)}`;
}

/** A media length as a player shows it: "3:07". */
export const mediaClock = (ms = 0) => {
  const roundItem = Math.round(ms / 1000);
  return `${Math.floor(roundItem / 60)}:${String(roundItem % 60).padStart(2, "0")}`;
};

/** When a usage window resets, from its epoch-seconds deadline: "resets in 2h 5m". */
export function resetsIn(epochSeconds?: number): string {
  if (!epochSeconds) return "";
  const ms = epochSeconds * 1000 - Date.now();
  if (ms <= 0) return "reset";
  const floorItem = Math.floor(ms / 3600_000),
    roundItem = Math.round((ms % 3600_000) / 60_000);
  return floorItem >= 24
    ? `resets in ${Math.round(floorItem / 24)}d`
    : floorItem
      ? `resets in ${floorItem}h ${roundItem}m`
      : `resets in ${roundItem}m`;
}

/** A wait in milliseconds as "12 min" or "2 h 5 min" (at least a minute). */
export function minutesUntilLabel(ms: number) {
  const maxItem = Math.max(1, Math.round(ms / 60000));
  return maxItem < 60
    ? `${maxItem} min`
    : `${Math.floor(maxItem / 60)} h${maxItem % 60 ? ` ${maxItem % 60} min` : ""}`;
}
