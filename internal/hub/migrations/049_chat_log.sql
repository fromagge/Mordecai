-- A permanent record of every deleted or incinerated chat. Nothing deletes these rows.
CREATE TABLE chat_log (
  session_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT '',
  ended_at TEXT NOT NULL,
  end_kind TEXT NOT NULL CHECK(end_kind IN ('delete','incinerate')),
  agent TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  role_history TEXT NOT NULL DEFAULT '[]',
  workstream_id TEXT NOT NULL DEFAULT '',
  workstream_name TEXT NOT NULL DEFAULT '',
  ticket_keys TEXT NOT NULL DEFAULT '[]',
  one_line TEXT NOT NULL DEFAULT '',
  summary_md TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  files TEXT NOT NULL DEFAULT '[]',
  cost_usd REAL NOT NULL DEFAULT 0,
  user_turns INTEGER NOT NULL DEFAULT 0,
  first_message TEXT NOT NULL DEFAULT '',
  routing TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX chat_log_project_ended ON chat_log(project_id, ended_at DESC);
-- Every time a chat's role is set or changes. Kept after the chat is gone.
CREATE TABLE session_role_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  role_id TEXT NOT NULL DEFAULT '',
  role_name TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL,
  by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX session_role_log_session ON session_role_log(session_id, id);
