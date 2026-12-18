-- Which skills, Toolbox tools and MCP tools each chat used. No foreign key: rows outlive the chat.
-- Skill names are stored bare ("superpowers:brainstorming" -> "brainstorming").
CREATE TABLE chat_uses (
 session_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('skill','toolbox','mcp')),
 name TEXT NOT NULL,
 count INTEGER NOT NULL DEFAULT 0,
 first_at INTEGER NOT NULL DEFAULT 0,
 last_at INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(session_id,kind,name)
);
CREATE INDEX chat_uses_name ON chat_uses(kind,name,last_at);

DROP TRIGGER session_events_skill_usage;

CREATE TRIGGER session_events_chat_uses AFTER INSERT ON session_events
WHEN NEW.type='assistant' AND instr(NEW.json,'"tool_use"')>0 BEGIN
 INSERT INTO chat_uses(session_id,kind,name,count,first_at,last_at)
 SELECT NEW.session_id,'skill',substr(s,length(rtrim(s,replace(s,':','')))+1),1,
  COALESCE(NULLIF(NEW.created_at,0),unixepoch()),COALESCE(NULLIF(NEW.created_at,0),unixepoch())
 FROM (SELECT json_extract(value,'$.input.skill') AS s
  FROM json_each(NEW.json,'$.message.content')
  WHERE json_extract(value,'$.type')='tool_use' AND json_extract(value,'$.name')='Skill'
   AND json_type(value,'$.input.skill')='text')
 WHERE s<>''
 ON CONFLICT(session_id,kind,name) DO UPDATE SET count=count+1,
  last_at=max(last_at,excluded.last_at);
 INSERT INTO chat_uses(session_id,kind,name,count,first_at,last_at)
 SELECT NEW.session_id,'mcp',json_extract(value,'$.name'),1,
  COALESCE(NULLIF(NEW.created_at,0),unixepoch()),COALESCE(NULLIF(NEW.created_at,0),unixepoch())
 FROM json_each(NEW.json,'$.message.content')
 WHERE json_extract(value,'$.type')='tool_use' AND json_type(value,'$.name')='text'
  AND substr(json_extract(value,'$.name'),1,5)='mcp__'
 ON CONFLICT(session_id,kind,name) DO UPDATE SET count=count+1,
  last_at=max(last_at,excluded.last_at);
 INSERT INTO chat_uses(session_id,kind,name,count,first_at,last_at)
 SELECT NEW.session_id,'toolbox',json_extract(value,'$.input.name'),1,
  COALESCE(NULLIF(NEW.created_at,0),unixepoch()),COALESCE(NULLIF(NEW.created_at,0),unixepoch())
 FROM json_each(NEW.json,'$.message.content')
 WHERE json_extract(value,'$.type')='tool_use'
  AND json_extract(value,'$.name')='mcp__switchboard__get_tool'
  AND json_type(value,'$.input.name')='text' AND json_extract(value,'$.input.name')<>''
 ON CONFLICT(session_id,kind,name) DO UPDATE SET count=count+1,
  last_at=max(last_at,excluded.last_at);
END;

-- Backfill progress: events up to events_upto, then archived chats deleted before archive_before.
CREATE TABLE chat_uses_backfill (
 id INTEGER PRIMARY KEY CHECK(id=1),
 events_upto INTEGER NOT NULL,
 events_done INTEGER NOT NULL DEFAULT 0,
 archive_before TEXT NOT NULL,
 archive_after TEXT NOT NULL DEFAULT '',
 done INTEGER NOT NULL DEFAULT 0
);
INSERT INTO chat_uses_backfill(id,events_upto,archive_before)
VALUES(1,(SELECT COALESCE(MAX(rowid),0) FROM session_events),
 strftime('%Y-%m-%dT%H:%M:%SZ','now'));
