-- Chat notes someone deleted, so the memory refresh (which rebuilds chat notes from each chat's
-- analysis) doesn't bring them back.
CREATE TABLE memory_dismissed (
  project_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (project_id, session_id, hash)
);
