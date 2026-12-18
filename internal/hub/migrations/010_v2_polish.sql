ALTER TABLE workstreams ADD COLUMN aliases TEXT NOT NULL DEFAULT '[]';
ALTER TABLE workstreams ADD COLUMN manual INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workstreams ADD COLUMN had_chats INTEGER NOT NULL DEFAULT 0;
UPDATE workstreams SET manual=1;
UPDATE workstreams SET manual=0 WHERE color='' AND description='' AND keywords='[]' AND sort=0
 AND (match_paths<>'[]'
 OR EXISTS(SELECT 1 FROM sessions s JOIN session_analysis a ON a.session_id=s.id
   WHERE s.workstream_id=workstreams.id AND lower(json_extract(a.result,'$.workstream'))=lower(workstreams.name))
 OR EXISTS(SELECT 1 FROM tickets t WHERE t.workstream_id=workstreams.id AND t.summary LIKE workstreams.name || ' | %'));
UPDATE workstreams SET manual=1 WHERE EXISTS(SELECT 1 FROM sessions s WHERE s.workstream_id=workstreams.id AND s.classification_locked=1);
UPDATE workstreams SET had_chats=1 WHERE EXISTS(SELECT 1 FROM sessions WHERE workstream_id=workstreams.id);
CREATE TRIGGER workstream_chat_insert AFTER INSERT ON sessions WHEN NEW.workstream_id<>'' BEGIN
 UPDATE workstreams SET had_chats=1 WHERE id=NEW.workstream_id;
END;
CREATE TRIGGER workstream_chat_move AFTER UPDATE OF workstream_id ON sessions WHEN NEW.workstream_id<>'' BEGIN
 UPDATE workstreams SET had_chats=1 WHERE id=NEW.workstream_id;
END;
UPDATE sessions SET
 created_at=COALESCE((SELECT strftime('%Y-%m-%dT%H:%M:%SZ',MIN(julianday(json_extract(json,'$.timestamp')))) FROM session_events WHERE session_id=sessions.id),created_at) WHERE source='imported';
UPDATE sessions SET updated_at=COALESCE((SELECT strftime('%Y-%m-%dT%H:%M:%SZ',MAX(julianday(json_extract(json,'$.timestamp')))) FROM session_events WHERE session_id=sessions.id),updated_at)
WHERE source='imported' AND hub_started=0;
