import {configureRank,rankStatus,validRankChange} from '@/lib/pan-rank';
import crypto from 'node:crypto';
import { configured, json } from '@/lib/pan-server';
import { hasPassword, historyCounts, readAccess, rotate, sessionScope } from '@/lib/private-access';
import { configureHost, hostStatus, retireHost, validHostChange } from '@/lib/pan-host';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// No bearer credential, visitor session, desktop query parameter or browser
// origin grants administration. Only the paired installation can sign a request.
function authentic(req: Request, body: string) {
  try {
    const fingerprint = process.env.YINGGE_OWNER_FINGERPRINT;
    const url = new URL(req.url);
    if (!fingerprint || url.origin !== process.env.YINGGE_OWNER_ORIGIN || url.pathname !== '/api/owner' || url.search) return false;
    const time = req.headers.get('x-yingge-time') || '';
    if (!/^\d{13}$/.test(time) || Math.abs(Date.now()-Number(time)) > 90_000) return false;
    const bytes = Buffer.from(req.headers.get('x-yingge-device') || '', 'base64url');
    if (bytes.length !== 44 || crypto.createHash('sha256').update(bytes).digest('hex') !== fingerprint) return false;
    const key = crypto.createPublicKey({key: bytes, type: 'spki', format: 'der'});
    const signature = Buffer.from(req.headers.get('x-yingge-signature') || '', 'base64url');
    return key.asymmetricKeyType === 'ed25519' && signature.length === 64 && crypto.verify(
      null, Buffer.from('POST\n'+url.href+'\n'+time+'\n'+body), key, signature
    );
  } catch { return false; }
}

export async function POST(req: Request) {
  const denied = () => json({error:'未配对的管理设备'},403);
  if (req.headers.has('origin') || req.headers.has('cookie') || !req.headers.has('x-yingge-signature') ||
      req.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
      Number(req.headers.get('content-length')) > 4096) return denied();
  const body = await req.text().catch(()=>'');
  if (!body || body.length > 4096 || !authentic(req,body)) return denied();
  let input;
  try { input = JSON.parse(body); } catch { return json({error:'请求无效'},400); }
  if (!['status','password','revoke','rank','host'].includes(input?.action)) return json({error:'未知操作'},400);
  try {
    let access = await readAccess();
    if(input.action==='host'){
      if(!validHostChange(input)||!hasPassword(access))return json({error:'家庭主机设置无效'},400);
      if(input.revision!==access.revision||!await configureHost(input,sessionScope(access)))return json({error:'设置已变更，请刷新后再试'},409);
    }else if(input.action==='rank'){
      if(!validRankChange(input))return json({error:'智能精排设置无效'},400);
      if(input.revision!==access.revision||!await configureRank(input))return json({error:'设置已变更，请刷新后再试'},409);
    }else if (input.action !== 'status') {
      const conflict = () => json({error:'访问设置已变更，请刷新后再试'},409);
      if (input.revision !== access.revision) return conflict();
      const password = input.action === 'password' ? input.password : undefined;
      if (input.action === 'password' && (typeof password !== 'string' || password.trim().length < 8 ||
          password.length > 128 || password !== password.trim() || /[\x00-\x1f]/.test(password))) {
        return json({error:'密码须为 8 至 128 个字符，首尾不能有空格'},400);
      }
      const next = await rotate(access, password);
      if (!next) return conflict();
      await retireHost(sessionScope(access)).catch(()=>{}); // The new scope already invalidates previous grants.
      access = next;
    }
    return json({version:process.env.APP_VERSION || 'dev',revision:access.revision,changed:access.changed,
      protected:hasPassword(access),pan:configured(),search:!!process.env.HAISOU_API_KEY,
      host:await hostStatus(sessionScope(access)).catch(()=>null),
      ai:await rankStatus().catch(()=>null),counts:await historyCounts().catch(()=>null)});
  } catch { return json({error:'访问设置暂时不可用'},503); }
}
