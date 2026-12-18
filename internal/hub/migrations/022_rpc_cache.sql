CREATE TABLE rpc_cache (
 key TEXT PRIMARY KEY,
 node_id TEXT NOT NULL,
 method TEXT NOT NULL,
 result TEXT NOT NULL,
 fetched_at INTEGER NOT NULL
);
CREATE INDEX rpc_cache_node_method ON rpc_cache(node_id, method);
