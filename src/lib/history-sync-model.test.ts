import { describe, expect, it } from 'vitest';
import { parseOperation, visibleRows, type SyncRow } from './history-sync-model';

const deletion = { id: 'history:a_b', kind: 'history', key: 'a_b', updatedAt: 100, opId: 'one', legacy: false, value: null };
describe('history sync model', () => {
  it('accepts deletion and rejects legacy deletion or invalid keys', () => {
    expect(parseOperation(deletion)).toMatchObject(deletion);
    expect(parseOperation({ ...deletion, legacy: true })).toBeNull();
    expect(parseOperation({ ...deletion, key: '' })).toBeNull();
  });
  it('validates progress and rejects invalid numeric values', () => {
    const op = { ...deletion, kind: 'progress', key: 'a_b_0', value: { key: 'a_b_0', position: 20, duration: 100, updatedAt: 100 } };
    expect(parseOperation(op)?.value).toEqual(op.value);
    expect(parseOperation({ ...op, value: { ...op.value, position: -1 } })).toBeNull();
  });
  it('does not restore tombstones or records at/before a global clear', () => {
    const rows: SyncRow[] = [
      { rev: 1, kind: 'history', record_key: 'old', updated_at: 10, value: '{}' },
      { rev: 2, kind: 'clear', record_key: '*', updated_at: 20, value: null },
      { rev: 3, kind: 'progress', record_key: 'same', updated_at: 20, value: '{}' },
      { rev: 4, kind: 'history', record_key: 'new', updated_at: 21, value: '{}' },
      { rev: 5, kind: 'progress', record_key: 'deleted', updated_at: 22, value: null },
    ];
    expect(visibleRows(rows).map(row => row.record_key)).toEqual(['new']);
  });
});
