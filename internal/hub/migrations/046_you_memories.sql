CREATE TABLE you_memories (
 id TEXT PRIMARY KEY,
 kind TEXT NOT NULL,
 title TEXT NOT NULL,
 body_md TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('active','suggested','dismissed')),
 source TEXT NOT NULL CHECK(source IN ('user','tool','generated','promoted','setup')),
 source_ids TEXT NOT NULL DEFAULT '[]',
 seen_in TEXT NOT NULL DEFAULT '[]',
 hash TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX you_memories_hash ON you_memories(hash);
CREATE TABLE role_proposals (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 role_id TEXT NOT NULL DEFAULT '',
 name TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '',
 instructions_md TEXT NOT NULL,
 workstream_ids TEXT NOT NULL DEFAULT '[]',
 moved TEXT NOT NULL DEFAULT '[]',
 created_at TEXT NOT NULL
);
CREATE INDEX role_proposals_project ON role_proposals(project_id);
