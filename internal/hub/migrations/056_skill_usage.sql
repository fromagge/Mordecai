-- How often agents load each skill, counted as Skill tool calls arrive. Not backfilled: scanning
-- every stored event is too heavy for the hub, so counts start when this migration runs.
CREATE TABLE skill_usage (
 name TEXT PRIMARY KEY,
 count INTEGER NOT NULL DEFAULT 0,
 last_at INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER session_events_skill_usage AFTER INSERT ON session_events
WHEN NEW.type='assistant' AND instr(NEW.json,'"Skill"')>0 BEGIN
 INSERT INTO skill_usage(name,count,last_at)
 SELECT json_extract(value,'$.input.skill'),1,unixepoch()
 FROM json_each(NEW.json,'$.message.content')
 WHERE json_extract(value,'$.type')='tool_use' AND json_extract(value,'$.name')='Skill'
  AND json_type(value,'$.input.skill')='text'
 ON CONFLICT(name) DO UPDATE SET count=count+1,last_at=excluded.last_at;
END;
