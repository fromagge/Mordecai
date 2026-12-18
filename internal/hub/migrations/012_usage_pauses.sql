CREATE TABLE usage_pauses (node_id TEXT NOT NULL, agent TEXT NOT NULL, retry_at TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY(node_id,agent));
CREATE TABLE session_analysis_next (
 session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','paused','done','error')),
 model TEXT NOT NULL DEFAULT '', analyzed_seq INTEGER NOT NULL DEFAULT 0,
 result TEXT NOT NULL DEFAULT '{}', error TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
 retry_at TEXT NOT NULL DEFAULT ''
);
INSERT INTO session_analysis_next(session_id,status,model,analyzed_seq,result,error,updated_at)
 SELECT session_id,status,model,analyzed_seq,result,error,updated_at FROM session_analysis;
DROP TABLE session_analysis;
ALTER TABLE session_analysis_next RENAME TO session_analysis;
