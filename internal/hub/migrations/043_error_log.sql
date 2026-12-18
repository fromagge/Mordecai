CREATE TABLE error_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  source TEXT NOT NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  view TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
  fingerprint TEXT NOT NULL
);
CREATE INDEX error_log_at ON error_log(at);
CREATE INDEX error_log_fingerprint ON error_log(fingerprint, at);
