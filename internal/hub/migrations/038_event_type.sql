-- Analytics and cleanup filter events by type; a generated column lets them use an index instead of parsing every row's JSON.
ALTER TABLE session_events ADD COLUMN type TEXT GENERATED ALWAYS AS (json_extract(json, '$.type')) VIRTUAL;
CREATE INDEX session_events_type ON session_events(session_id, type, seq);
CREATE INDEX session_events_created_type ON session_events(created_at, type);
CREATE INDEX agent_fallbacks_session ON agent_fallbacks(session_id);
CREATE INDEX slack_notes_unread ON slack_notes(node_id, channel) WHERE read = 0;
