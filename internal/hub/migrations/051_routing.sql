-- What Jeff (and the folder rule) picked for a chat at start. Copied into chat_log.routing when
-- the chat ends. analysis_* are filled once the Sonnet analysis files the chat.
CREATE TABLE session_routing (
  session_id TEXT PRIMARY KEY,
  role_id TEXT NOT NULL DEFAULT '',
  role_pick TEXT NOT NULL DEFAULT '',
  role_conf REAL NOT NULL DEFAULT 0,
  workstream_id TEXT NOT NULL DEFAULT '',
  workstream_pick TEXT NOT NULL DEFAULT '',
  workstream_conf REAL NOT NULL DEFAULT 0,
  workstream_source TEXT NOT NULL DEFAULT 'none' CHECK(workstream_source IN ('folder','jeff','none')),
  skill_pick TEXT NOT NULL DEFAULT '',
  skill_conf REAL NOT NULL DEFAULT 0,
  jeff_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT '',
  analysis_workstream TEXT NOT NULL DEFAULT '',
  analysis_agrees INTEGER
);
-- Failed early-title calls in the current pass; three and the pass is given up.
ALTER TABLE sessions ADD COLUMN early_title_fails INTEGER NOT NULL DEFAULT 0;
