ALTER TABLE session_events ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
UPDATE session_events SET created_at=unixepoch() WHERE created_at=0;
CREATE TRIGGER session_events_timestamp AFTER INSERT ON session_events
WHEN NEW.created_at=0 BEGIN
 UPDATE session_events SET created_at=unixepoch() WHERE session_id=NEW.session_id AND seq=NEW.seq;
END;
CREATE INDEX session_events_age ON session_events(created_at);

CREATE VIRTUAL TABLE session_search USING fts5(session_id UNINDEXED, seq UNINDEXED, text);
CREATE VIEW session_event_text AS
SELECT rowid AS search_rowid, session_id, seq,
 CASE WHEN json_type(json,'$.message.content')='text' THEN json_extract(json,'$.message.content')
 ELSE COALESCE((SELECT group_concat(json_extract(value,'$.text'), char(10))
 FROM json_each(json_extract(session_events.json,'$.message.content'))
 WHERE json_extract(value,'$.type')='text'), '') END AS text
FROM session_events WHERE json_extract(json,'$.type') IN ('user','assistant')
UNION ALL
SELECT rowid AS search_rowid, session_id, seq, json_extract(json,'$.text') FROM session_events WHERE json_extract(json,'$.type')='text';
INSERT INTO session_search(rowid,session_id,seq,text) SELECT -rowid, id, 0, title FROM sessions;
INSERT INTO session_search(rowid,session_id,seq,text) SELECT search_rowid, session_id, seq, text FROM session_event_text WHERE text!='';
CREATE TRIGGER session_search_insert AFTER INSERT ON sessions BEGIN
 INSERT INTO session_search(rowid,session_id,seq,text) VALUES(-NEW.rowid,NEW.id,0,NEW.title);
END;
CREATE TRIGGER session_search_title AFTER UPDATE OF title ON sessions BEGIN
 DELETE FROM session_search WHERE rowid=-NEW.rowid;
 INSERT INTO session_search(rowid,session_id,seq,text) VALUES(-NEW.rowid,NEW.id,0,NEW.title);
END;
CREATE TRIGGER session_search_delete AFTER DELETE ON sessions BEGIN
 DELETE FROM session_search WHERE rowid=-OLD.rowid;
END;
CREATE TRIGGER session_search_event AFTER INSERT ON session_events BEGIN
 INSERT INTO session_search(rowid,session_id,seq,text) SELECT search_rowid,session_id,seq,text FROM session_event_text
 WHERE session_id=NEW.session_id AND seq=NEW.seq AND text!='';
END;
CREATE TRIGGER session_search_event_delete AFTER DELETE ON session_events BEGIN
 DELETE FROM session_search WHERE rowid=OLD.rowid;
END;
