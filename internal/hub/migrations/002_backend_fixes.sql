CREATE TABLE ui_sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
);
ALTER TABLE projects ADD COLUMN default_permission_mode TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN default_model TEXT NOT NULL DEFAULT '';
