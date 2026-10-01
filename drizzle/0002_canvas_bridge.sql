CREATE TABLE IF NOT EXISTS canvas_bridge (
  code_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS canvas_bridge_expires_at_idx ON canvas_bridge (expires_at);
CREATE INDEX IF NOT EXISTS canvas_bridge_user_id_idx ON canvas_bridge (user_id);
