import type { HistoryEntry, ProgressEntry } from './db';

export type SyncKind = 'history' | 'progress' | 'clear';
export interface SyncOperation {
  id: string;
  kind: SyncKind;
  key: string;
  opId: string;
  updatedAt: number;
  legacy: boolean;
  value: HistoryEntry | ProgressEntry | null;
}
export interface SyncRow {
  rev: number;
  kind: SyncKind;
  record_key: string;
  updated_at: number;
  value: string | null;
}

export const queueId = (kind: SyncKind, key: string) => kind + ':' + key;

export function makeOperation(kind: SyncKind, key: string, value: SyncOperation['value'], updatedAt = Date.now(), legacy = false): SyncOperation {
  return { id: queueId(kind, key), kind, key, value, updatedAt, legacy, opId: Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('') };
}

/** 清空是全局删除水位；同一时间戳下删除优先。 */
export function visibleRows(rows: SyncRow[]): SyncRow[] {
  const clear = rows.find(r => r.kind === 'clear')?.updated_at ?? 0;
  return rows.filter(r => r.kind !== 'clear' && r.value !== null && r.updated_at > clear);
}

const str = (v: unknown, limit: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= limit;
const optional = (v: unknown, limit: number) => v === undefined || (typeof v === 'string' && v.length <= limit);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const int = (v: unknown): v is number => num(v) && Number.isSafeInteger(v);
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 仅接受既有历史/进度字段，不接受任意对象或超大请求。 */
export function parseOperation(input: unknown): SyncOperation | null {
  if (!object(input)) return null;
  const { kind, key, opId, updatedAt, legacy, value } = input;
  if ((kind !== 'history' && kind !== 'progress' && kind !== 'clear') ||
      !str(key, 4096) || !str(opId, 100) || !int(updatedAt) || updatedAt === 0 || typeof legacy !== 'boolean') return null;
  const common: Omit<SyncOperation, 'value'> = { id: queueId(kind, key), kind, key, opId, updatedAt, legacy };
  if (kind === 'clear') return key === '*' && value === null && !legacy ? { ...common, value: null } : null;
  if (value === null) return !legacy ? { ...common, value: null } : null;
  if (!object(value)) return null;
  if (kind === 'history') {
    const { id, sourceKey, sourceUrl, vodId, title, pic, episodeIndex, totalEpisodes, playbackPosition, duration, timestamp } = value;
    if (id !== key || !str(sourceKey, 1024) || !str(vodId, 3072) || key !== sourceKey + '_' + vodId ||
        !(typeof title === 'string' && title.length <= 2048) || !optional(sourceUrl, 4096) || !optional(pic, 8192) ||
        !int(episodeIndex) || !int(totalEpisodes) || !num(playbackPosition) || !num(duration) || !int(timestamp)) return null;
    return { ...common, value: { id: key, sourceKey, sourceUrl: sourceUrl as string | undefined, vodId, title, pic: pic as string | undefined, episodeIndex, totalEpisodes, playbackPosition, duration, timestamp } };
  }
  const { key: progressKey, position, duration, updatedAt: progressTime } = value;
  if (progressKey !== key || !num(position) || !num(duration) || !int(progressTime)) return null;
  return { ...common, value: { key, position, duration, updatedAt: progressTime } };
}
