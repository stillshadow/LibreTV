import { NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { guardRequest } from '@/lib/api-guard';
import { parseOperation, type SyncOperation, type SyncRow } from '@/lib/history-sync-model';
import { CREATE_HISTORY_SYNC, UPSERT_HISTORY_SYNC } from '@/lib/history-sync-sql';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  run(): Promise<unknown>;
}
interface HistoryDatabase {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ results?: unknown[] }[]>;
}

const initialized = new WeakMap<HistoryDatabase, Promise<unknown>>();
function ensureSchema(db: HistoryDatabase) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = db.prepare(CREATE_HISTORY_SYNC).run().catch(error => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, pending);
  }
  return pending;
}
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function POST(req: Request) {
  const denied = guardRequest(req);
  if (denied) {
    denied.headers.set('Cache-Control', 'private, no-store');
    return denied;
  }
  if (!req.headers.get('content-type')?.startsWith('application/json') ||
      req.headers.get('sec-fetch-site') === 'cross-site') return json({ error: 'Invalid request' }, 403);

  let db: HistoryDatabase | undefined;
  try {
    const { env } = await getCloudflareContext({ async: true });
    db = (env as unknown as { HISTORY_DB?: HistoryDatabase }).HISTORY_DB;
  } catch {
    // 普通 Node/Docker 部署不提供 Cloudflare binding。
  }
  if (!db) return json({ enabled: false });

  let cursor: number;
  let operations: SyncOperation[];
  try {
    if (Number(req.headers.get('content-length') || 0) > 300_000) return json({ error: 'Request too large' }, 413);
    const raw = await req.text();
    if (raw.length > 300_000) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(raw);
    if (!body || !Number.isSafeInteger(body.cursor) || body.cursor < 0 ||
        !Array.isArray(body.operations) || body.operations.length > 20) return json({ error: 'Invalid request' }, 400);
    cursor = body.cursor;
    const parsed = body.operations.map(parseOperation);
    if (parsed.some((op: SyncOperation | null) => op === null)) return json({ error: 'Invalid operation' }, 400);
    operations = parsed as SyncOperation[];
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }

  try {
    // 首次请求自动创建表，无需额外 Cloudflare API token 或人工执行 SQL。
    await ensureSchema(db);
    const statements = operations.map(op => db.prepare(UPSERT_HISTORY_SYNC).bind(
      op.kind, op.key, op.opId, op.updatedAt, op.legacy ? 1 : 0,
      op.value === null ? null : JSON.stringify(op.value)
    ));
    // 同一 D1 batch 中读写，取得一致的云端快照。空闲且版本不变时不读全表。
    statements.push(db.prepare('SELECT COALESCE(MAX(rev), 0) AS revision FROM history_sync'));
    statements.push(db.prepare(
      'SELECT rev, kind, record_key, updated_at, value FROM history_sync WHERE ?1 = 1 OR (SELECT COALESCE(MAX(rev), 0) FROM history_sync) <> ?2'
    ).bind(operations.length ? 1 : 0, cursor));
    const results = await db.batch(statements);
    const revision = (results[operations.length].results?.[0] as { revision: number } | undefined)?.revision ?? 0;
    const rows = results[operations.length + 1].results as SyncRow[] | undefined;
    return json({ enabled: true, revision, rows: operations.length || revision !== cursor ? rows ?? [] : null });
  } catch {
    return json({ error: 'History sync temporarily unavailable' }, 503);
  }
}
