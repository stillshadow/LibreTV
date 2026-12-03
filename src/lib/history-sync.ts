'use client';

import { db, MAX_HISTORY, type HistoryEntry, type ProgressEntry } from './db';
import { queueId, visibleRows, parseOperation, type SyncOperation, type SyncRow } from './history-sync-model';

interface SyncResponse { enabled: boolean; revision: number; rows: SyncRow[] | null }
let active = false;
let epoch = 0;
let inFlight: Promise<void> | null = null;
let requested = false;
let lastPoll = 0;
let disabled = false;

/** 只确认实际发送且尚未被新写入替换的队列项。 */
async function applyResponse(response: SyncResponse, sent: SyncOperation[], session: number) {
  await db.transaction('rw', [db.history, db.progress, db.historySyncQueue, db.historySyncMeta], async () => {
    if (!active || session !== epoch) return;
    const meta = await db.historySyncMeta.get('cloud');
    // 其他标签页可能已经应用更新的快照。
    if (meta && meta.revision > response.revision) return;
    for (const op of sent) {
      if ((await db.historySyncQueue.get(op.id))?.opId === op.opId) {
        await db.historySyncQueue.delete(op.id);
      }
    }
    if (response.rows === null) return;
    const pending = new Set((await db.historySyncQueue.toArray()).map(op => op.id));
    // 尚未上传的本地清空不能被任何远端快照撤销。
    if (pending.has(queueId('clear', '*'))) return;
    const history = new Map<string, HistoryEntry>();
    const progress = new Map<string, ProgressEntry>();
    for (const row of visibleRows(response.rows)) {
      if (row.kind === 'history') history.set(row.record_key, JSON.parse(row.value!) as HistoryEntry);
      if (row.kind === 'progress') progress.set(row.record_key, JSON.parse(row.value!) as ProgressEntry);
    }
    // 保留所有尚未确认的本地修改；远端写回直接操作表，不进入同步队列。
    for (const local of await db.history.toArray()) {
      if (!pending.has(queueId('history', local.id)) && !history.has(local.id)) await db.history.delete(local.id);
    }
    for (const local of await db.progress.toArray()) {
      if (!pending.has(queueId('progress', local.key)) && !progress.has(local.key)) await db.progress.delete(local.key);
    }
    await db.history.bulkPut([...history.values()].filter(row => !pending.has(queueId('history', row.id))));
    await db.progress.bulkPut([...progress.values()].filter(row => !pending.has(queueId('progress', row.key))));
    const count = await db.history.count();
    if (count > MAX_HISTORY) {
      const oldest = await db.history.orderBy('timestamp').limit(count - MAX_HISTORY).toArray();
      await db.history.bulkDelete(oldest.map(row => row.id));
    }
    await db.historySyncMeta.put({ id: 'cloud', revision: response.revision });
  });
}

async function runSync(session: number, force: boolean) {
  if (disabled || !active || !navigator.onLine) return;
  for (let page = 0; page < 5; page++) {
    if (!active || session !== epoch) return;
    const queued = (await db.historySyncQueue.toArray()).sort((a, b) => a.updatedAt - b.updatedAt);
    const operations = queued.filter(op => parseOperation(op) !== null).slice(0, 20);
    if (!operations.length && !force && Date.now() - lastPoll < 60_000) return;
    const cursor = (await db.historySyncMeta.get('cloud'))?.revision ?? 0;
    const body = JSON.stringify({ cursor, operations });
    const res = await fetch('/api/history', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body,
      signal: AbortSignal.timeout(4000),
      keepalive: new TextEncoder().encode(body).length < 60_000,
    });
    if (!res.ok || !active || session !== epoch) return;
    const response = await res.json() as SyncResponse;
    if (!response.enabled) { disabled = true; return; }
    if (!Number.isSafeInteger(response.revision) || (response.rows !== null && !Array.isArray(response.rows))) return;
    await applyResponse(response, operations, session);
    lastPoll = Date.now();
    if (operations.length < 20) return;
  }
}

/** 单标签页合并并发同步请求，断网/服务端失败时保留持久化队列。 */
export function syncHistory(force = true): Promise<void> {
  if (!active || disabled) return Promise.resolve();
  if (inFlight) {
    if (force) requested = true;
    return inFlight;
  }
  const session = epoch;
  const task = runSync(session, force).catch(() => {}).finally(() => {
    if (inFlight !== task) return;
    inFlight = null;
    if (requested && active && session === epoch) {
      requested = false;
      void syncHistory();
    }
  });
  inFlight = task;
  return task;
}

/** 仅在现有 Cookie 鉴权通过后启动。 */
export function startHistorySync(): () => void {
  active = true;
  disabled = false;
  epoch++;
  const refresh = () => { void syncHistory(); };
  const visibility = () => { if (document.visibilityState === 'visible') refresh(); };
  void syncHistory();
  const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void syncHistory(false); }, 15_000);
  window.addEventListener('online', refresh);
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    active = false;
    epoch++;
    inFlight = null;
    requested = false;
    window.clearInterval(timer);
    window.removeEventListener('online', refresh);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', visibility);
  };
}
