CREATE TABLE work_ticket_counters (
 project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 prefix TEXT NOT NULL,
 next INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE work_tickets (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 key TEXT NOT NULL,
 title TEXT NOT NULL DEFAULT '',
 type TEXT NOT NULL DEFAULT 'task',
 priority TEXT NOT NULL DEFAULT 'medium',
 labels TEXT NOT NULL DEFAULT '[]',
 board_column TEXT NOT NULL DEFAULT 'backlog',
 position INTEGER NOT NULL DEFAULT 0,
 body_md TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'processing',
 error TEXT NOT NULL DEFAULT '',
 session_id TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
 UNIQUE(project_id,key)
);
CREATE INDEX work_tickets_project ON work_tickets(project_id,board_column,position);
CREATE INDEX work_tickets_status ON work_tickets(status);
CREATE TABLE work_ticket_inputs (
 id TEXT PRIMARY KEY,
 ticket_id TEXT NOT NULL REFERENCES work_tickets(id) ON DELETE CASCADE,
 kind TEXT NOT NULL,
 blob_id TEXT NOT NULL DEFAULT '',
 media_type TEXT NOT NULL DEFAULT '',
 duration REAL NOT NULL DEFAULT 0,
 transcript TEXT NOT NULL DEFAULT '',
 transcript_status TEXT NOT NULL DEFAULT '',
 transcript_error TEXT NOT NULL DEFAULT '',
 text TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX work_ticket_inputs_ticket ON work_ticket_inputs(ticket_id,created_at);
CREATE INDEX work_ticket_inputs_blob ON work_ticket_inputs(blob_id);
