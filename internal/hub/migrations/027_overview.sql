ALTER TABLE sessions ADD COLUMN attention_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN read_seq INTEGER NOT NULL DEFAULT 0;
UPDATE sessions SET attention_seq=COALESCE((SELECT MAX(seq) FROM session_events WHERE session_id=sessions.id AND json_extract(json,'$.type') IN ('permission_request','result','error')),0);
CREATE TRIGGER session_attention AFTER INSERT ON session_events
WHEN json_extract(NEW.json,'$.type') IN ('permission_request','result','error') BEGIN
 UPDATE sessions SET attention_seq=MAX(attention_seq,NEW.seq) WHERE id=NEW.session_id;
END;
CREATE TABLE agent_fallbacks(session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, agent TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
CREATE TRIGGER session_fallback_metric AFTER UPDATE OF primary_agent ON sessions
WHEN OLD.primary_agent='' AND NEW.primary_agent<>'' BEGIN
 INSERT INTO agent_fallbacks(session_id,agent) VALUES(NEW.id,NEW.agent);
END;
ALTER TABLE sessions ADD COLUMN initial_agent TEXT NOT NULL DEFAULT '';
UPDATE sessions SET initial_agent=CASE WHEN primary_agent<>'' THEN primary_agent ELSE agent END;
CREATE TRIGGER sessions_metric_agent AFTER INSERT ON sessions BEGIN
 UPDATE sessions SET initial_agent=NEW.agent WHERE id=NEW.id;
END;
ALTER TABLE session_events ADD COLUMN metric_agent TEXT NOT NULL DEFAULT '';
UPDATE session_events SET metric_agent=COALESCE(json_extract(json,'$.agent'),(SELECT initial_agent FROM sessions WHERE id=session_id),'unknown');
