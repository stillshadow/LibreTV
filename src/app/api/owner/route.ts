import {approvedRelease} from '@/lib/screen-build';
import {changeDevices,readDevices,validFingerprint} from '@/lib/screen-devices';
import crypto from 'node:crypto';
import {json,memberCounts,watchHistory} from '@/lib/screen-member';
import {hasPassword,readAccess,rotate} from '@/lib/private-access';
import {catalog,adminSources,saveCatalog,active} from '@/lib/screen-catalog';
import {cinemaStatus,configureRank,validRankChange} from '@/lib/pan-rank';
import {tastes} from '@/lib/screen-taste';
import {discover} from '@/lib/screen-discover';
import {auditSource,priorAudit} from '@/lib/screen-audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// No bearer credential, visitor session, desktop query parameter or browser
// origin grants administration. Accept signed requests from trusted private releases or legacy paired installations.
function authentic(req: Request, body: string) {
  try {
    const fingerprint = process.env.YINGGE_OWNER_FINGERPRINT;
    const url = new URL(req.url);
    if (!validFingerprint(fingerprint) || url.origin !== process.env.YINGGE_OWNER_ORIGIN || url.pathname !== '/api/owner' || url.search) return false;
    const time = req.headers.get('x-yingge-time') || '';
    if (!/^\d{13}$/.test(time) || Math.abs(Date.now()-Number(time)) > 90_000) return false;
    const bytes = Buffer.from(req.headers.get('x-yingge-device') || '', 'base64url');
    if (bytes.length !== 44) return false;
    const key = crypto.createPublicKey({key: bytes, type: 'spki', format: 'der'});
    const signature = Buffer.from(req.headers.get('x-yingge-signature') || '', 'base64url');
    return key.asymmetricKeyType === 'ed25519' && signature.length === 64 && crypto.verify(
      null, Buffer.from('POST\n'+url.href+'\n'+time+'\n'+body), key, signature
    ) && {primary:fingerprint,caller:crypto.createHash('sha256').update(bytes).digest('hex')};
  } catch { return false; }
}

export async function POST(req: Request) {
  const denied = () => json({error:'未配对的管理设备'},403);
  if (req.headers.has('origin') || req.headers.has('cookie') || !req.headers.has('x-yingge-signature') ||
      req.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
      Number(req.headers.get('content-length')) > 4096) return denied();
  const body = await req.text().catch(()=>'');
  if (!body || body.length > 4096) return denied();
  const signer=authentic(req,body);
  if(!signer)return denied();
  const primary=signer.primary===signer.caller;
  let input;
  try { input = JSON.parse(body); } catch { return json({error:'请求无效'},400); }
  if (!['status','password','revoke','sources','audit','rank','coverage','devices','history'].includes(input?.action)) return json({error:'未知操作'},400);
  try {
    let registry=await readDevices(signer.primary);
    if(!primary&&(input.action==='devices'||(!registry.items.some(d=>d.fingerprint===signer.caller)&&!await approvedRelease(signer.caller))))return denied();
    if(input.action==='history'){
      if(input.revision!==(await readAccess()).revision)return json({error:'请刷新站点状态'},409);
      const before=input.before;
      if(before!==undefined&&(!Number.isSafeInteger(before?.row)||before.row<1||
        !Number.isSafeInteger(before?.updated)||before.updated<0))return json({error:'分页参数无效'},400);
      return json(await watchHistory(before));
    }
    if(input.action==='audit'){
      if(typeof input.id!=='string'||!/^(openfilms|[a-f0-9]{24})$/.test(input.id))return json({error:'请刷新目录'},409);
      const query=typeof input.query==='string'?input.query.trim().slice(0,80):'';
      const [session,sources,hit]=await Promise.all([readAccess(),catalog(),priorAudit(input.id,query)]);
      const source=active(sources).find(r=>r.id===input.id);
      if(!source||input.revision!==session.revision)return json({error:'请刷新目录'},409);
      return json(hit||await auditSource(source,query));
    }
    let access = await readAccess();
    // A signed catalogue check can warm the genre cache without ever
    // creating a visitor, reading a member or requesting a paid ranking.
    if(input.action==='coverage'){
      if(input.revision!==access.revision)return json({error:'请刷新目录'},409);
      const genres=tastes(input.genres);
      if(!genres)return json({error:'请选择有效类型'},400);
      const started=Date.now();
      const cards=await discover(crypto.randomUUID(),genres,req.signal);
      return json({count:cards.length,posters:cards.filter(f=>f.poster).length,
        indexed:cards.filter(f=>f.poster?.startsWith('/api/media?')).length,elapsedMs:Date.now()-started});
    }
    if(input.action==='devices'){
      if(input.revision!==access.revision||input.deviceRevision!==registry.revision)return json({error:'请刷新设备列表'},409);
      const next=await changeDevices(signer.primary,registry,input);
      if(next===null)return json({error:'设备名称或指纹无效'},400);
      if(!next)return json({error:'请刷新设备列表'},409);
      registry=next;
    }else if(input.action==='rank'){
      if(input.revision!==access.revision)return json({error:'请刷新站点设置'},409);
      if(typeof input.cinema!=='boolean'||input.automatic!==undefined||input.organize!==undefined||!validRankChange(input))
        return json({error:'请检查 DeepSeek 密钥和每日上限'},400);
      if(!await configureRank(input))return json({error:'选片设置已变化，请刷新后重试'},409);
    }else if(input.action==='sources'){
      if(input.revision!==access.revision)return json({error:'请刷新目录'},409);
      try{
        if(!await saveCatalog(input))return json({error:'目录已变更，请刷新后再试'},409);
      }catch{return json({error:'请检查来源是否有效、重复或可访问'},400)}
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
      access = next;
    }
    const [sources,ai,counts]=await Promise.all([catalog().then(adminSources),cinemaStatus(true).catch(()=>null),memberCounts().catch(()=>null)]);
    return json({version:process.env.APP_VERSION || 'dev',revision:access.revision,changed:access.changed,
      devices:primary?{primary,...registry}:{primary},protected:hasPassword(access),pan:false,search:sources.active>0,sources,ai,counts});
  } catch { return json({error:'访问设置暂时不可用'},503); }
}
