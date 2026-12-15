import crypto from 'node:crypto';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { checkPassword, getPassword, sessionFromCookieHeader } from './auth';

type Access = { revision: string; verifier: string | null; changed: number };
type Statement = {
  bind(...args: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{results:T[]}>;
  run(): Promise<{ meta: { changes: number } }>;
};
type Store = { prepare(query: string): Statement; batch(statements:Statement[]):Promise<unknown> };
const initial: Access = { revision: 'initial', verifier: null, changed: 0 };
const storageRequired = () => process.env.YINGGE_ACCESS_D1 === '1' || !!process.env.YINGGE_OWNER_FINGERPRINT;

export async function database(): Promise<Store> {
  const { env } = await getCloudflareContext({ async: true });
  const db = (env as unknown as { HISTORY_DB?: Store }).HISTORY_DB;
  if (!db) throw Error('站点访问设置不可用');
  return db;
}

// On a managed deployment, a database failure must never silently restore PASSWORD.
export async function readAccess(): Promise<Access> {
  if (!storageRequired()) return initial;
  const db = await database();
  let value: Access | null;
  try {
    value = await db.prepare('SELECT revision,verifier,changed FROM yingge_access WHERE id=1').first<Access>();
  } catch (error) {
    if (!/no such table: (?:main\.)?yingge_access\b/i.test(String(error))) throw error;
    await db.prepare('CREATE TABLE IF NOT EXISTS yingge_access (id INTEGER PRIMARY KEY CHECK(id=1),revision TEXT NOT NULL,verifier TEXT,changed INTEGER NOT NULL)').run();
    value = await db.prepare('SELECT revision,verifier,changed FROM yingge_access WHERE id=1').first<Access>();
  }
  if (!value) return initial;
  if (!/^[a-f0-9]{32}$/.test(value.revision) || !Number.isSafeInteger(value.changed) ||
    (value.verifier !== null && (!process.env.PROXY_SECRET || !/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(value.verifier)))) {
    throw Error('站点访问设置无效');
  }
  return value;
}

export const hasPassword = (access: Access) => Boolean(access.verifier || getPassword());
export function sessionScope(access: Access) {
  return crypto.createHash('sha256').update(access.revision + ':' + (access.verifier || getPassword())).digest('hex');
}
export function verified(req: Request, access: Access) {
  return hasPassword(access) && sessionFromCookieHeader(req.headers.get('cookie'), sessionScope(access));
}

async function derive(password: string, salt: string) {
  const secret = process.env.PROXY_SECRET;
  if (!secret) throw Error('站点未配置独立密钥');
  const input = crypto.createHmac('sha256',secret).update('yingge-access-v1\0'+password).digest();
  const key = await crypto.subtle.importKey('raw', input, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(salt,'hex'), iterations: 100_000,
  }, key, 256);
  return Buffer.from(bits);
}
export async function accepts(access: Access, password: string) {
  if (!access.verifier) return checkPassword(password);
  const [salt, hash] = access.verifier.split(':');
  return crypto.timingSafeEqual(await derive(password, salt), Buffer.from(hash,'hex'));
}

// A successful update consumes the signed revision. Concurrent writes and replay
// of a previous password change cannot overwrite a later decision.
export async function rotate(access: Access, password?: string) {
  if (!storageRequired()) throw Error('未启用访问设置');
  const db = await database();
  let verifier = access.verifier;
  if (password !== undefined) {
    const salt = crypto.randomBytes(16).toString('hex');
    verifier = salt + ':' + (await derive(password,salt)).toString('hex');
  }
  const next = {revision: crypto.randomBytes(16).toString('hex'), verifier, changed: Date.now()};
  const args = [next.revision,next.verifier,next.changed];
  const query = access.revision === initial.revision
    ? db.prepare('INSERT OR IGNORE INTO yingge_access (id,revision,verifier,changed) VALUES(1,?,?,?)').bind(...args)
    : db.prepare('UPDATE yingge_access SET revision=?,verifier=?,changed=? WHERE id=1 AND revision=?').bind(...args,access.revision);
  return (await query.run()).meta.changes === 1 ? next : null;
}

export async function historyCounts() {
  const db = await database();
  try {
    return await db.prepare('SELECT COUNT(DISTINCT account) AS accounts,COUNT(*) AS records FROM yingge_history')
      .first<{accounts: number; records: number}>();
  } catch (error) {
    if (/no such table: (?:main\.)?yingge_history\b/i.test(String(error))) return {accounts:0, records:0};
    throw error;
  }
}
