ALTER TABLE projects ADD COLUMN import_roots TEXT NOT NULL DEFAULT '[]';
ALTER TABLE projects ADD COLUMN auto_analyze INTEGER NOT NULL DEFAULT 1;
ALTER TABLE projects ADD COLUMN analysis_model TEXT NOT NULL DEFAULT 'sonnet';
UPDATE projects SET import_roots=json_array(default_cwd);
ALTER TABLE sessions ADD COLUMN workstream_id TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN ticket_keys TEXT NOT NULL DEFAULT '[]';
ALTER TABLE sessions ADD COLUMN source TEXT NOT NULL DEFAULT 'live';
ALTER TABLE sessions ADD COLUMN import_path TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN import_lines INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN classification_locked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN title_locked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN summary TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN hub_started INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN last_note_seen INTEGER NOT NULL DEFAULT 0;
CREATE TABLE workstreams (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 name TEXT NOT NULL, slug TEXT NOT NULL, color TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
 match_paths TEXT NOT NULL DEFAULT '[]', keywords TEXT NOT NULL DEFAULT '[]', digest_md TEXT NOT NULL DEFAULT '',
 digest_updated_at TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0, UNIQUE(project_id,slug)
);
CREATE INDEX sessions_workstream ON sessions(project_id,workstream_id);
CREATE INDEX sessions_cli ON sessions(project_id,cli_session_id);
CREATE TABLE session_analysis (
 session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','done','error')),
 model TEXT NOT NULL DEFAULT '', analyzed_seq INTEGER NOT NULL DEFAULT 0,
 result TEXT NOT NULL DEFAULT '{}', error TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE tickets (
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, key TEXT NOT NULL,
 summary TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', workstream_id TEXT NOT NULL DEFAULT '',
 digest_md TEXT NOT NULL DEFAULT '', digest_updated_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(project_id,key)
);
CREATE TABLE board_notes (
 id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 workstream_id TEXT NOT NULL DEFAULT '', ticket_key TEXT NOT NULL DEFAULT '', author_session_id TEXT NOT NULL DEFAULT '',
 target_session_id TEXT NOT NULL DEFAULT '', body_md TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX board_scope ON board_notes(project_id,id);
CREATE TRIGGER board_created AFTER INSERT ON board_notes BEGIN
 UPDATE board_notes SET created_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=NEW.id;
END;
CREATE TABLE deleted_cli_sessions (
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, cli_session_id TEXT NOT NULL,
 PRIMARY KEY(project_id,cli_session_id)
);
CREATE TRIGGER workstream_deleted AFTER DELETE ON workstreams BEGIN
 UPDATE sessions SET workstream_id='' WHERE workstream_id=OLD.id;
 UPDATE tickets SET workstream_id='' WHERE workstream_id=OLD.id;
 UPDATE board_notes SET workstream_id='' WHERE workstream_id=OLD.id;
END;
