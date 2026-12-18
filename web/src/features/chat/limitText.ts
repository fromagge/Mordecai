// Claude's limit errors name the reset in the node's zone, e.g. "resets 4:40pm (UTC)".
// Show it in the viewer's own zone instead.
const RESET_RE = /resets (\d{1,2})(?::(\d{2}))?\s*(am|pm) \(([A-Za-z_+\-/]+)\)/i;

function zoneOffsetMs(zone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return wall - Math.floor(at / 60000) * 60000;
}

/** The next instant after `at` when the clock in `zone` reads hour:minute. */
export function nextWallTime(hour: number, minute: number, zone: string, at: number): number {
  const offset = zoneOffsetMs(zone, at);
  const local = new Date(at + offset);
  let when =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute) -
    offset;
  if (when < at - 60000) when += 86400000;
  return when;
}

export function localizeResets(text: string, at: number): string {
  return text.replace(RESET_RE, (whole, h, m, ampm, zone) => {
    const hour = (Number(h) % 12) + (ampm.toLowerCase() === "pm" ? 12 : 0);
    let when: number;
    try {
      when = nextWallTime(hour, Number(m ?? 0), zone, at);
    } catch {
      return whole;
    }
    const clock = new Date(when).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
    return `resets ${clock}`;
  });
}
