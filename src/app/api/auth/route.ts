import { SESSION_COOKIE, checkRateLimit, signSession, clearRateLimit } from '@/lib/auth';
import {createHash} from 'node:crypto';
import {json,memberAction} from '@/lib/screen-member';
import { accepts, hasPassword, readAccess, sessionScope, verified } from '@/lib/private-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function cookieOptions(req: Request) {
  const secure = process.env.COOKIE_SECURE === 'true' || (process.env.COOKIE_SECURE !== 'false' &&
    (new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'https'));
  return {httpOnly:true, secure, sameSite:'lax' as const, path:'/'};
}
function clearPan(req: Request) {
  const response=json({success:true});
  for(const name of ['yingge_profile','yingge_pan','yingge_oauth_state','yingge_library','yingge_transfer']) response.cookies.set(name,'',{...cookieOptions(req),maxAge:0});
  return response;
}
function external(req: Request) {
  const origin = req.headers.get('origin');
  return (origin && origin !== new URL(req.url).origin) || req.headers.get('sec-fetch-site') === 'cross-site';
}

export async function POST(req: Request) {
  if (external(req) || req.headers.get('content-type')?.split(';')[0] !== 'application/json') return json({error:'无效请求'},403);
  const ip = req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') || 'unknown';
  if (!checkRateLimit(ip)) return json({error:'尝试次数过多，请 10 分钟后再试'},429);
  let password: unknown,name:unknown;
  try {
    if (Number(req.headers.get('content-length')) > 4096) throw Error();
    const text = await req.text();
    if (text.length > 4096) throw Error();
    const input=JSON.parse(text);
    password=input?.password;name=input?.name;
    if(typeof password !== 'string' || password.length > 1024) throw Error();
  } catch { return json({error:'请求格式错误'},400); }
  try {
    const access = await readAccess();
    if (!hasPassword(access)) return json({error:'站点尚未设置访问密码'},503);
    if (!await accepts(access, password)) return json({error:'站点密码错误'},401);
    clearRateLimit(ip);
    const {token,expiresAt} = signSession(sessionScope(access));
    const res = clearPan(req);
    if(name!==undefined){
      const profile=await memberAction(req,createHash('sha256').update(token).digest('hex'),null,{op:'use',name});
      if(!profile.ok)return profile;
      const cookie=profile.cookies.get('yingge_profile');
      if(!cookie)throw Error();
      res.cookies.set(cookie);
    }
    res.cookies.set(SESSION_COOKIE,token,{...cookieOptions(req),maxAge:Math.floor((expiresAt-Date.now())/1000)});
    return res;
  } catch { return json({error:'暂时无法验证站点密码'},503); }
}

export async function GET(req: Request) {
  try { return json({success:true,verified:verified(req,await readAccess())}); }
  catch { return json({error:'站点验证暂时不可用'},503); }
}

export async function DELETE(req: Request) {
  if (external(req)) return json({error:'无效请求'},403);
  const res=clearPan(req);
  res.cookies.set(SESSION_COOKIE,'',{...cookieOptions(req),maxAge:0});
  return res;
}
