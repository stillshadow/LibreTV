import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { SESSION_COOKIE } from './auth';
import { PanUpstreamError, upstream, baiduCode } from './pan-upstream';
import { CLI_LIBRARY, baiduMedia, fileFrom, parseBaidu, validId, validPath, videoName, libraryRoot, readRoot, inLibrary, libraryChild, type PanAccount, type PanHistory } from './pan-model';

export const SESSION = 'yingge_pan';
export const STATE = 'yingge_oauth_state';
const PAN = 'https://pan.baidu.com';
export const callback = () => process.env.BAIDU_REDIRECT_URI || 'https://tv.stillshadow.com/api/pan/callback';
export const configured = () => Boolean(process.env.BAIDU_APP_KEY && process.env.BAIDU_APP_SECRET && process.env.PROXY_SECRET);
export const cookieOptions = { httpOnly:true, secure:true, sameSite:'lax' as const, path:'/' };
export const json = (body:unknown,status=200) => NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
export function cookie(req:Request,name:string) {
  return (req.headers.get('cookie') || '').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1);
}
type PanSession = { token:string; expires:number; account:PanAccount };
function key() {
  if (!process.env.PROXY_SECRET) throw Error('站点未配置安全密钥');
  return crypto.createHash('sha256').update('yingge-pan-v1:'+process.env.PROXY_SECRET).digest();
}
export function accountId(uk:string) { return crypto.createHmac('sha256',key()).update('baidu:'+uk).digest('hex'); }
function siteBinding(req:Request){
  const site=cookie(req,SESSION_COOKIE);
  if(!site)throw Error('请先验证站点密码');
  return Buffer.from('yingge-site:'+site);
}
export function seal(value:PanSession,req:Request) {
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key(),iv);
  cipher.setAAD(siteBinding(req));
  const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');
}
export function session(req:Request):PanSession|null {
  try {
    const raw=cookie(req,SESSION);
    if(!raw||raw.length>8192)return null;
    const bytes=Buffer.from(raw,'base64url'),cipher=crypto.createDecipheriv('aes-256-gcm',key(),bytes.subarray(0,12));
    cipher.setAAD(siteBinding(req));
    cipher.setAuthTag(bytes.subarray(12,28));
    const value=JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8')) as PanSession;
    if(!value.token||value.expires<=Date.now()||!/^[a-f0-9]{64}$/.test(value.account?.id))return null;
    return value;
  }catch{return null}
}
export function authURL(state:string) {
  const url=new URL('/union/oauth/authorize',PAN);
  url.search=new URLSearchParams({response_type:'code',client_id:process.env.BAIDU_APP_KEY||'',redirect_uri:callback(),scope:'basic,netdisk',authorization_type:'directory',state}).toString();
  return url;
}
async function baidu(route:string,params:Record<string,string>,body?:URLSearchParams) {
  const url=new URL(route,PAN);url.search=new URLSearchParams(params).toString();
  const label=route==='/xpan/oauth/get'?'百度授权换令牌':params.method==='uinfo'?'百度账号信息':'百度网盘接口';
  const raw=await upstream(url,label,{headers:{'Accept':'application/json'},...(body?{method:'POST',body}: {})});
  let data:Record<string,unknown>;
  try{data=parseBaidu(raw)}catch{throw new PanUpstreamError(label+'返回非 JSON 或格式错误')}
  baiduCode(data,label);
  return data;
}
export async function exchange(code:string,state:string):Promise<PanSession> {
  const reply=await baidu('/xpan/oauth/get',{method:'token',client_id:process.env.BAIDU_APP_KEY||'',client_secret:process.env.BAIDU_APP_SECRET||'',code,state,redirect_uri:callback()});
  const data=(reply.data||reply) as Record<string,unknown>,token=data.access_token,seconds=Number(data.expires_in);
  baiduCode(data,'百度授权换令牌');
  if(typeof token!=='string'||!token||!Number.isFinite(seconds)||seconds<1)throw new PanUpstreamError('百度授权响应缺少有效令牌或有效期');
  const accountReply=await baidu('/rest/2.0/xpan/nas',{method:'uinfo',access_token:token});
  const info=accountReply.data&&typeof accountReply.data==='object'?accountReply.data as Record<string,unknown>:accountReply;
  baiduCode(info,'百度账号信息');
  const uk=String(info.uk||'');if(!validId(uk))throw new PanUpstreamError('百度账号信息缺少有效用户 ID');
  const paths=data.authorized_paths||reply.authorized_paths;
  const allowed=Array.isArray(paths)?paths.filter(validPath).slice(0,20):[];
  return {token,expires:Date.now()+Math.min(seconds,30*86400)*1000,account:{id:accountId(uk),name:String(info.netdisk_name||info.baidu_name||'百度网盘用户').slice(0,128),membership:Number(info.vip_type)||0,paths:allowed}};
}
function rootFor(current:PanSession){
  const root=libraryRoot(current.account.paths);
  if(!root)throw Error('请在百度网盘创建并授权名为「池边影的影视小站」的专属目录，或授权根目录后在本站创建影视库');
  return root;
}
export async function createLibrary(current:PanSession){
  const root=rootFor(current);
  // The only directory we create is the canonical dedicated folder. Never
  // create anything inside an unrelated authorized project/notes directory.
  if(!current.account.paths.includes('/'))return {root};
  const data=await baidu('/rest/2.0/xpan/file',{method:'create',access_token:current.token},new URLSearchParams({path:root,isdir:'1',rtype:'0'}));
  if(data.path!==root||Number(data.isdir)!==1)throw Error('无法确认影视库目录创建成功');
  return {root};
}
export async function listFiles(current:PanSession,dir:string,page:number) {
  const target=dir||rootFor(current),root=readRoot(current.account.paths,target);
  if(!root||!inLibrary(root,target,true))throw Error('目录超出影视库范围');
  const data=await baidu('/rest/2.0/xpan/file',{method:'list',dir:target,order:'name',start:String((page-1)*100),limit:'100',access_token:current.token});
  if(!Array.isArray(data.list))throw Error('网盘目录读取失败');
  return {files:data.list.map(fileFrom).filter(file=>file&&libraryChild(root,target,file)&&(file.folder||videoName(file.name))),more:data.list.length===100,root};
}
async function libraryVideo(current:PanSession,id:string,download:boolean){
  const primary=rootFor(current);
  if(!download&&primary===CLI_LIBRARY)throw Error('转存影视库为只读目录');
  const meta=await baidu('/rest/2.0/xpan/multimedia',{method:'filemetas',fsids:'['+id+']',dlink:download?'1':'0',access_token:current.token});
  const row=Array.isArray(meta.list)?meta.list[0]:null,file=fileFrom(row);
  if(!file||file.id!==id||file.folder||!videoName(file.name)||!inLibrary(download?readRoot(current.account.paths,file.path):primary,file.path))throw Error('该文件不存在或不属于影视库');
  return {row,file};
}
export async function deleteLibraryVideo(current:PanSession,id:string,expectedPath:string){
  const {file}=await libraryVideo(current,id,false);
  if(file.path!==expectedPath)throw Error('文件已移动，请刷新影视库后重试');
  const data=await baidu('/rest/2.0/xpan/file',{method:'filemanager',opera:'delete',access_token:current.token},new URLSearchParams({async:'0',filelist:JSON.stringify([file.path])}));
  if(Number(data.errno)!==0||!Array.isArray(data.info)||!data.info.some(item=>item&&item.path===file.path&&Number(item.errno)===0)||data.info.some(item=>!item||Number(item.errno)!==0))throw Error('未确认网盘删除成功，请刷新影视库核对');
}
export async function streamFile(req:Request,current:PanSession,id:string,download:boolean) {
  const {row,file}=await libraryVideo(current,id,true);
  if(typeof row.dlink!=='string')throw Error('无法读取该视频的下载链接');
  let target=baiduMedia(row.dlink);target.searchParams.set('access_token',current.token);
  const range=req.headers.get('range');
  if(range&&!/^bytes=(?:\d+-\d*|-\d+)$/.test(range))return json({error:'无效的读取范围'},416);
  const headers:Record<string,string>={'User-Agent':'pan.baidu.com','Accept-Encoding':'identity'};
  if(range)headers.Range=range;
  for(let hop=0;hop<5;hop++){
    const response=await fetch(target,{headers,redirect:'manual',cache:'no-store',signal:req.signal});
    if([301,302,303,307,308].includes(response.status)){
      const location=response.headers.get('location');await response.body?.cancel();
      if(!location)throw Error('网盘下载链接失效');
      target=baiduMedia(new URL(location,target).href);continue;
    }
    if(response.status===416){await response.body?.cancel();return new Response(null,{status:416,headers:{'Content-Range':response.headers.get('content-range')||'bytes */'+file.size,'Cache-Control':'private, no-store'}})}
    if(![200,206].includes(response.status)||!response.body){await response.body?.cancel();throw Error('网盘未授权播放或下载，请检查会员与应用权限')}
    const sourceType=response.headers.get('content-type')||'';
    if(/json|text\/html|text\/plain/i.test(sourceType)){await response.body.cancel();throw Error('网盘拒绝读取此视频，请在官网确认权限')}
    const ext=file.name.split('.').at(-1)?.toLowerCase()||'';
    const mime:Record<string,string>={mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',ogv:'video/ogg',mov:'video/quicktime'};
    const out=new Headers({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Type':download?'application/octet-stream':mime[ext]||'application/octet-stream'});
    for(const key of ['content-range','accept-ranges','content-length']){const value=response.headers.get(key);if(value)out.set(key,value)}
    if(download)out.set('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(file.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16)));
    return new Response(response.body,{status:response.status,headers:out});
  }
  throw Error('网盘下载链接重定向过多');
}
interface Statement { bind(...values:(string|number)[]):Statement; run():Promise<unknown>; all():Promise<{results:unknown[]}> }
interface Database { prepare(sql:string):Statement }
async function database():Promise<Database> {
  const {env}=await getCloudflareContext({async:true});
  const db=(env as unknown as {HISTORY_DB?:Database}).HISTORY_DB;
  if(!db)throw Error('观看历史数据库尚未配置');
  await db.prepare('CREATE TABLE IF NOT EXISTS yingge_history (account TEXT NOT NULL, file_id TEXT NOT NULL, name TEXT NOT NULL, position REAL NOT NULL, duration REAL NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(account,file_id))').run();
  return db;
}
export async function history(account:string) {
  const db=await database();
  const rows=await db.prepare('SELECT file_id AS id,name,position,duration,updated FROM yingge_history WHERE account=? ORDER BY updated DESC LIMIT 200').bind(account).all();
  return rows.results as PanHistory[];
}
export async function saveHistory(account:string,value:Omit<PanHistory,'updated'>) {
  const db=await database();
  await db.prepare('INSERT INTO yingge_history(account,file_id,name,position,duration,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(account,file_id) DO UPDATE SET name=excluded.name,position=excluded.position,duration=excluded.duration,updated=excluded.updated').bind(account,value.id,value.name,value.position,value.duration,Date.now()).run();
}
export async function removeHistory(account:string,id:string) {
  const db=await database();await db.prepare('DELETE FROM yingge_history WHERE account=? AND file_id=?').bind(account,id).run();
}
