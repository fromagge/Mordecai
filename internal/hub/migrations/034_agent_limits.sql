-- Latest rate-limit status each agent CLI reported (Claude's rate_limit_event:
-- 5-hour and 7-day utilization), per node, for the project Agents tab.
CREATE TABLE agent_limits (
  node_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  json TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY(node_id, agent)
);
INSERT OR REPLACE INTO agent_limits(node_id,agent,json,at)
 SELECT s.node_id, e.metric_agent, e.json, MAX(e.created_at) FROM session_events e JOIN sessions s ON s.id=e.session_id
 WHERE e.created_at>=unixepoch()-7*86400 AND e.metric_agent<>'' AND json_extract(e.json,'$.type')='rate_limit_event'
 GROUP BY s.node_id, e.metric_agent;
