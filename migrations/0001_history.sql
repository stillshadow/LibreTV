CREATE TABLE IF NOT EXISTS history_sync (
  rev INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('history','progress','clear')),
  record_key TEXT NOT NULL,
  op_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  legacy INTEGER NOT NULL DEFAULT 0,
  value TEXT,
  UNIQUE(kind, record_key)
);
