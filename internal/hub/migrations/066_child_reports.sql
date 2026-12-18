-- One report per handoff child, kept for the parent chat even after the child is deleted.
CREATE TABLE child_reports (
  child_id TEXT PRIMARY KEY,
  parent_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL DEFAULT '',
  one_line TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX child_reports_parent ON child_reports(parent_id);
