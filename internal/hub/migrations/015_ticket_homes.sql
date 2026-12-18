CREATE TABLE ticket_homes (
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 key TEXT NOT NULL,
 workstream_id TEXT NOT NULL,
 PRIMARY KEY(project_id,key)
);
