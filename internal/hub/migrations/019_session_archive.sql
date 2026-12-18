CREATE TABLE session_archive (
 session_id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 workstream_id TEXT NOT NULL DEFAULT '',
 title TEXT NOT NULL DEFAULT '',
 cli_session_id TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT '',
 deleted_at TEXT NOT NULL DEFAULT '',
 session TEXT NOT NULL DEFAULT '{}',
 analysis TEXT NOT NULL DEFAULT '{}',
 event_count INTEGER NOT NULL DEFAULT 0,
 images TEXT NOT NULL DEFAULT '[]', -- image-store ids the events reference (kept by cleanupImages)
 events BLOB
);
CREATE INDEX session_archive_project ON session_archive(project_id);
