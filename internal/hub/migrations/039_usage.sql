CREATE TABLE usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  device TEXT NOT NULL,
  kind TEXT NOT NULL,
  view TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX usage_events_at ON usage_events(at);
CREATE TABLE usage_daily (
  day TEXT NOT NULL,
  device TEXT NOT NULL,
  kind TEXT NOT NULL,
  view TEXT NOT NULL,
  name TEXT NOT NULL,
  count INTEGER NOT NULL,
  ms INTEGER NOT NULL,
  last INTEGER NOT NULL,
  PRIMARY KEY (day, device, kind, view, name)
);
