/** One entry of the error log (Settings → Error log): from the hub's own log or a browser. */
export interface LogEntry {
  at: number;
  source?: "hub" | "browser";
  level?: "error" | "warn";
  message: string;
  detail?: string;
  view?: string;
  device?: string;
}

/** Entries with the same message (numbers and ids aside), as one row. */
export interface ErrorGroup {
  fingerprint: string;
  source: "hub" | "browser";
  level: "error" | "warn";
  message: string;
  count: number;
  first: number;
  last: number;
  views: string;
}
