CREATE TABLE routines (
 id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 title TEXT NOT NULL, instructions_md TEXT NOT NULL DEFAULT '', learnings_md TEXT NOT NULL DEFAULT '',
 schedule TEXT NOT NULL DEFAULT '{"kind":"manual"}', agent TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
 runs INTEGER NOT NULL DEFAULT 0, last_run_at TEXT NOT NULL DEFAULT '', last_session_id TEXT NOT NULL DEFAULT '', next_run_at TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX routines_project ON routines(project_id,id);
CREATE TABLE routine_runs (
 session_id TEXT PRIMARY KEY, routine_id INTEGER NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
 trigger TEXT NOT NULL DEFAULT 'manual', started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX routine_runs_routine ON routine_runs(routine_id,started_at);
