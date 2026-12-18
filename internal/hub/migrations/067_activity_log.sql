-- Who did what: one row per state-changing action. Kept 180 days.
CREATE TABLE activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_kind TEXT NOT NULL CHECK(actor_kind IN ('user','agent','system')),
  actor TEXT NOT NULL DEFAULT '',     -- user: login, device, IP; agent: chat title; system: job name
  actor_id TEXT NOT NULL DEFAULT '',  -- agent: the chat id
  action TEXT NOT NULL,
  target_kind TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  target_title TEXT NOT NULL DEFAULT '',
  detail_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX activity_log_at ON activity_log(at);
CREATE INDEX activity_log_target ON activity_log(target_kind, target_id, id);
