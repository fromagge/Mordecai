-- The settings table already holds small hub-wide values (cookie key, avatar). The Settings page
-- stores one row per section under the key "section.<name>" (transcribe, jeff, chats, skills)
-- with a JSON value; a section with no row uses the defaults taken from hub.toml.
ALTER TABLE settings ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
