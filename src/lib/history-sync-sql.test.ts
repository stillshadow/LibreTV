import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { CREATE_HISTORY_SYNC, UPSERT_HISTORY_SYNC } from './history-sync-sql';

// Node 22 includes SQLite; skip this integration test on older local Node versions.
const require = createRequire(import.meta.url);
type TestDb = { exec(sql: string): void; prepare(sql: string): { run(...params: unknown[]): unknown; get(...params: unknown[]): unknown }; close(): void };
let Sqlite: (new (name: string) => TestDb) | undefined;
try { Sqlite = require('node:sqlite').DatabaseSync; } catch { /* Node <22 */ }

describe.skipIf(!Sqlite)('history sync SQLite conflict rules', () => {
  it('preserves newer progress, tombstones, clear watermark and retry idempotence', () => {
    const db = new Sqlite!(':memory:');
    try {
      db.exec(CREATE_HISTORY_SYNC);
      const write = (kind: string, key: string, id: string, time: number, legacy: number, value: string | null) => {
        // SQLite's numbered parameters can be bound by name from Node.
        db.prepare(UPSERT_HISTORY_SYNC).run({ '?1': kind, '?2': key, '?3': id, '?4': time, '?5': legacy, '?6': value });
      };
      const get = (kind: string, key: string) => db.prepare('SELECT rev, value FROM history_sync WHERE kind=? AND record_key=?').get(kind, key);
      write('progress', 'p', 'a', 100, 0, 'new');
      const before = get('progress', 'p');
      write('progress', 'p', 'a', 100, 0, 'new');
      write('progress', 'p', 'b', 90, 0, 'old');
      expect(get('progress', 'p')).toEqual(before);
      write('progress', 'p', 'c', 100, 0, null);
      write('progress', 'p', 'd', 200, 1, 'legacy');
      expect(get('progress', 'p')).toMatchObject({ value: null });
      write('clear', '*', 'e', 300, 0, null);
      write('history', 'h', 'f', 299, 0, 'old');
      write('history', 'h', 'g', 400, 1, 'legacy');
      expect(get('history', 'h')).toBeUndefined();
      write('history', 'h', 'h', 301, 0, 'fresh');
      expect(get('history', 'h')).toMatchObject({ value: 'fresh' });
    } finally { db.close(); }
  });
});
