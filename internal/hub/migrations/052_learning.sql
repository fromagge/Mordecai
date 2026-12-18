-- Learning loop: chats the batch call has already looked at, one row per learn call (for the
-- daily and weekly caps), and an audit trail of everything it changed or proposed.
CREATE TABLE learn_reviewed (
  session_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  run_id TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);
CREATE TABLE learn_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  at TEXT NOT NULL,
  items INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX learn_runs_at ON learn_runs(at);
CREATE TABLE learn_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL DEFAULT '',
  project_id TEXT NOT NULL,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  target_id TEXT NOT NULL DEFAULT '',
  target_name TEXT NOT NULL DEFAULT '',
  before TEXT NOT NULL DEFAULT '',
  after TEXT NOT NULL DEFAULT ''
);
CREATE INDEX learn_changes_project ON learn_changes(project_id, id);
