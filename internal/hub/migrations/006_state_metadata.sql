ALTER TABLE sessions ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN last_cost_usd REAL;
ALTER TABLE sessions ADD COLUMN last_result_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN pending_permissions INTEGER NOT NULL DEFAULT 0;
ALTER TABLE terminals ADD COLUMN created_at TEXT NOT NULL DEFAULT '';

UPDATE sessions SET
 created_at=strftime('%Y-%m-%dT%H:%M:%SZ', COALESCE((SELECT MIN(created_at) FROM session_events WHERE session_id=sessions.id),unixepoch()), 'unixepoch'),
 updated_at=strftime('%Y-%m-%dT%H:%M:%SZ', COALESCE((SELECT MAX(created_at) FROM session_events WHERE session_id=sessions.id),unixepoch()), 'unixepoch'),
 last_result_seq=COALESCE((SELECT MAX(seq) FROM session_events WHERE session_id=sessions.id AND json_extract(json,'$.type')='result'),0),
 last_cost_usd=(SELECT json_extract(json,'$.total_cost_usd') FROM session_events WHERE session_id=sessions.id AND json_extract(json,'$.type')='result' ORDER BY seq DESC LIMIT 1);
UPDATE terminals SET created_at=strftime('%Y-%m-%dT%H:%M:%SZ','now');

CREATE TABLE session_permissions (
 session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 request_id TEXT NOT NULL,
 requests INTEGER NOT NULL DEFAULT 0,
 responded INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(session_id,request_id)
);
INSERT INTO session_permissions(session_id,request_id,requests,responded)
SELECT session_id,json_extract(json,'$.request_id'),
 SUM(json_extract(json,'$.type')='permission_request'),
 MAX(json_extract(json,'$.type')='permission_response')
FROM session_events
WHERE json_extract(json,'$.type') IN ('permission_request','permission_response')
 AND json_type(json,'$.request_id')='text'
GROUP BY session_id,json_extract(json,'$.request_id');
UPDATE sessions SET pending_permissions=COALESCE((SELECT SUM(requests) FROM session_permissions WHERE session_id=sessions.id AND responded=0),0);

CREATE TRIGGER sessions_metadata_insert AFTER INSERT ON sessions BEGIN
 UPDATE sessions SET created_at=strftime('%Y-%m-%dT%H:%M:%SZ','now'),
 updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=NEW.id;
END;
CREATE TRIGGER terminals_metadata_insert AFTER INSERT ON terminals BEGIN
 UPDATE terminals SET created_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=NEW.id;
END;

CREATE TRIGGER session_events_metadata AFTER INSERT ON session_events BEGIN
 UPDATE sessions SET updated_at=MAX(updated_at,strftime('%Y-%m-%dT%H:%M:%SZ',
 CASE WHEN NEW.created_at=0 THEN unixepoch() ELSE NEW.created_at END,'unixepoch'))
 WHERE id=NEW.session_id;
 UPDATE sessions SET last_result_seq=NEW.seq,
 last_cost_usd=json_extract(NEW.json,'$.total_cost_usd')
 WHERE id=NEW.session_id AND json_extract(NEW.json,'$.type')='result' AND NEW.seq>last_result_seq;
END;

CREATE TRIGGER session_events_permission_request AFTER INSERT ON session_events
WHEN json_extract(NEW.json,'$.type')='permission_request' AND json_type(NEW.json,'$.request_id')='text' BEGIN
 INSERT INTO session_permissions(session_id,request_id,requests) VALUES(NEW.session_id,json_extract(NEW.json,'$.request_id'),1)
 ON CONFLICT(session_id,request_id) DO UPDATE SET requests=requests+1;
 UPDATE sessions SET pending_permissions=pending_permissions+1
 WHERE id=NEW.session_id AND (SELECT responded FROM session_permissions WHERE session_id=NEW.session_id AND request_id=json_extract(NEW.json,'$.request_id'))=0;
END;
CREATE TRIGGER session_events_permission_response AFTER INSERT ON session_events
WHEN json_extract(NEW.json,'$.type')='permission_response' AND json_type(NEW.json,'$.request_id')='text' BEGIN
 UPDATE sessions SET pending_permissions=pending_permissions-COALESCE((SELECT requests FROM session_permissions
 WHERE session_id=NEW.session_id AND request_id=json_extract(NEW.json,'$.request_id') AND responded=0),0)
 WHERE id=NEW.session_id;
 INSERT INTO session_permissions(session_id,request_id,responded) VALUES(NEW.session_id,json_extract(NEW.json,'$.request_id'),1)
 ON CONFLICT(session_id,request_id) DO UPDATE SET responded=1;
END;
