ALTER TABLE projects ADD COLUMN digest_model TEXT NOT NULL DEFAULT 'sonnet';
ALTER TABLE workstreams ADD COLUMN digest_input_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE tickets ADD COLUMN digest_input_hash TEXT NOT NULL DEFAULT '';
CREATE TABLE workstream_candidates (
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 match_paths TEXT NOT NULL DEFAULT '[]',
 PRIMARY KEY(project_id,name)
);
