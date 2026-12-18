CREATE TABLE memories (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 workstream_id TEXT NOT NULL DEFAULT '', session_id TEXT NOT NULL DEFAULT '',
 scope TEXT NOT NULL CHECK(scope IN ('project','workstream','chat')),
 kind TEXT NOT NULL CHECK(kind IN ('preference','rule','fact','gotcha','procedure','reference','person','environment')),
 title TEXT NOT NULL, body_md TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN ('generated','cli','tool','user')),
 source_session_ids TEXT NOT NULL DEFAULT '[]', source_path TEXT NOT NULL DEFAULT '',
 pinned INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, confidence REAL NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, hash TEXT NOT NULL,
 user_edited INTEGER NOT NULL DEFAULT 0, updated_upstream INTEGER NOT NULL DEFAULT 0, upstream_hash TEXT NOT NULL DEFAULT ''
);
CREATE INDEX memories_project ON memories(project_id,scope,workstream_id,session_id);
CREATE UNIQUE INDEX memories_path ON memories(project_id,source_path) WHERE source_path<>'';
CREATE UNIQUE INDEX memories_hash ON memories(project_id,scope,workstream_id,session_id,hash) WHERE source_path='';
CREATE VIRTUAL TABLE memories_fts USING fts5(id UNINDEXED,title,body_md);
CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN INSERT INTO memories_fts VALUES(new.id,new.title,new.body_md); END;
CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN DELETE FROM memories_fts WHERE id=old.id; END;
CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN DELETE FROM memories_fts WHERE id=old.id; INSERT INTO memories_fts VALUES(new.id,new.title,new.body_md); END;
CREATE TABLE roles (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', instructions_md TEXT NOT NULL,
 workstream_ids TEXT NOT NULL DEFAULT '[]', is_project_default INTEGER NOT NULL DEFAULT 0,
 source TEXT NOT NULL CHECK(source IN ('generated','user')), enabled INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
ALTER TABLE sessions ADD COLUMN role_id TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN memory_off INTEGER NOT NULL DEFAULT 0;
CREATE TABLE memory_generation (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, new_analyses INTEGER NOT NULL DEFAULT 0, import_pending INTEGER NOT NULL DEFAULT 0);
CREATE TRIGGER memories_session_delete AFTER DELETE ON sessions BEGIN DELETE FROM memories WHERE session_id=old.id AND scope='chat'; END;
CREATE TRIGGER memory_workstream_delete AFTER DELETE ON workstreams BEGIN
 DELETE FROM memories WHERE workstream_id=old.id AND scope='workstream';
 UPDATE roles SET workstream_ids=(SELECT json_group_array(value) FROM json_each(roles.workstream_ids) WHERE value<>old.id); 
END;
