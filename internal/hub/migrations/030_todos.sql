CREATE TABLE todos (
 id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 session_id TEXT NOT NULL DEFAULT '', workstream_id TEXT NOT NULL DEFAULT '', ticket_key TEXT NOT NULL DEFAULT '',
 title TEXT NOT NULL, body_md TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open',
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')), done_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX todos_project ON todos(project_id,status,id);
CREATE TRIGGER todos_workstream_deleted AFTER DELETE ON workstreams BEGIN
 UPDATE todos SET workstream_id='' WHERE workstream_id=OLD.id;
END;
