CREATE INDEX IF NOT EXISTS rpc_cache_fetched ON rpc_cache(fetched_at);
CREATE INDEX IF NOT EXISTS sessions_node_status ON sessions(node_id,status);
CREATE INDEX IF NOT EXISTS terminals_node_status ON terminals(node_id,status);
