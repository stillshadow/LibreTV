CREATE TABLE IF NOT EXISTS yingge_history (
  account TEXT NOT NULL,
  file_id TEXT NOT NULL,
  name TEXT NOT NULL,
  position REAL NOT NULL,
  duration REAL NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY(account,file_id)
);
CREATE INDEX IF NOT EXISTS yingge_history_account_updated ON yingge_history(account,updated DESC);
