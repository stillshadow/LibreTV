/** 同一条记录只保留最新版本；旧数据迁移不能覆盖正式写入或删除。
 * REPLACE 分配新的 rev，未实际生效的重试不增加 rev。
 */
export const CREATE_HISTORY_SYNC = `CREATE TABLE IF NOT EXISTS history_sync (
  rev INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('history','progress','clear')),
  record_key TEXT NOT NULL,
  op_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  legacy INTEGER NOT NULL DEFAULT 0,
  value TEXT,
  UNIQUE(kind, record_key)
);`;
export const UPSERT_HISTORY_SYNC = `
INSERT OR REPLACE INTO history_sync (kind, record_key, op_id, updated_at, legacy, value)
SELECT ?1, ?2, ?3, ?4, ?5, ?6
WHERE NOT EXISTS (
  SELECT 1 FROM history_sync AS current
  WHERE current.kind = ?1 AND current.record_key = ?2
    AND (
      (?5 = 1 AND (current.legacy = 0 OR current.value IS NULL))
      OR current.updated_at > ?4
      OR (current.updated_at = ?4 AND (
        (current.value IS NULL AND ?6 IS NOT NULL)
        OR ((current.value IS NULL) = (?6 IS NULL) AND current.op_id >= ?3)
      ))
    )
)
AND (?1 = 'clear' OR NOT EXISTS (
  SELECT 1 FROM history_sync AS cleared
  WHERE cleared.kind = 'clear' AND (?5 = 1 OR cleared.updated_at >= ?4)
))
`;
