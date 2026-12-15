import crypto from 'node:crypto';
import {wrap,unwrap} from './pan-seal';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE } from './auth';
import { DEFAULT_LIBRARY, libraryGrants, readableLibraries, type PanFile } from './pan-model';
import { PanUpstreamError, upstream, baiduCode } from './pan-upstream';
import { CLI_LIBRARY, baiduMedia, fileFrom, parseBaidu, validId, videoName, libraryRoot, readRoot, inLibrary, libraryChild, type PanAccount } from './pan-model';

export const SESSION = 'yingge_pan';
export const STATE = 'yingge_oauth_state';
export const LIBRARY_PROOF = 'yingge_library';
export const TRANSFER_PROOF = 'yingge_transfer';
const PAN = 'https://pan.baidu.com';
export const callback = () => process.env.BAIDU_REDIRECT_URI || 'https://tv.stillshadow.com/api/pan/callback';
export const configured = () => Boolean(process.env.BAIDU_APP_KEY && process.env.BAIDU_APP_SECRET && process.env.PROXY_SECRET);
export const cookieOptions = { httpOnly:true, secure:true, sameSite:'lax' as const, path:'/' };
export const json = (body:unknown,status=200) => NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
export function cookie(req:Request,name:string) {
  return (req.headers.get('cookie') || '').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1);
}
export type PanSession = { token:string; expires:number; account:PanAccount; readOnly?:boolean; grantIssue?:'ambiguous'|'unrelated';
  receipt?:{id:string;path:string;size:number} };
// A late directory check must never overwrite the OAuth cookie after a logout
// or account switch. Bind the read-only result to this exact encrypted session.
function proof(req:Request,root=DEFAULT_LIBRARY){
  return crypto.createHmac('sha256',key()).update('library:'+root+':'+cookie(req,SESSION)).digest('hex');
}
export function rememberTransfer(req:Request,res:NextResponse,expires:number){
  res.cookies.set(TRANSFER_PROOF,proof(req,CLI_LIBRARY),{...cookieOptions,maxAge:Math.floor((expires-Date.now())/1000)});
}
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
    value.account.paths=libraryGrants(value.account.paths);
    if(!value.grantIssue&&!value.account.paths.length&&cookie(req,LIBRARY_PROOF)===proof(req)){
      value.account.paths=[DEFAULT_LIBRARY];
      value.readOnly=true;
    }
    if(cookie(req,TRANSFER_PROOF)===proof(req,CLI_LIBRARY)&&!value.account.paths.includes(CLI_LIBRARY)){
      value.account.paths.push(CLI_LIBRARY);
    }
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
  const paths=Array.isArray(data.authorized_paths)?data.authorized_paths:reply.authorized_paths;
  const grants=libraryGrants(paths);
  // Select before limiting cookie size. Retain ambiguity, never pick an arbitrary directory.
  const allowed=grants.includes('/')?['/',...grants.filter(p=>p===CLI_LIBRARY)]:readableLibraries(grants);
  const grantIssue=allowed.length||!grants.length?undefined:grants.some(p=>p.endsWith(DEFAULT_LIBRARY))?'ambiguous':'unrelated';
  return {token,grantIssue,expires:Date.now()+Math.min(seconds,30*86400)*1000,account:{id:accountId(uk),name:String(info.netdisk_name||info.baidu_name||'百度网盘用户').slice(0,128),membership:Number(info.vip_type)||0,paths:allowed}};
}
export async function libraryState(req:Request,current:PanSession|null){
  let libraryError='',checked=false;
  if(current&&!current.grantIssue&&!current.account.paths.length){
    // Legacy sessions dropped encoded or slash-terminated grants. Only try
    // the canonical directory with this user's token, never list '/'.
    try{
      const data=await baidu('/rest/2.0/xpan/file',{method:'list',dir:DEFAULT_LIBRARY,start:'0',limit:'1',access_token:current.token});
      if(data.errno!==0||!Array.isArray(data.list)||data.list.some(row=>{
        const file=fileFrom(row);
        return !file||!libraryChild(DEFAULT_LIBRARY,DEFAULT_LIBRARY,file);
      }))throw new PanUpstreamError('未能确认专属目录，请稍后重新检测。');
      current.account.paths=[DEFAULT_LIBRARY];current.readOnly=true;checked=true;
    }catch(error){
      libraryError=error instanceof PanUpstreamError?error.message:'暂时无法检测影视库，请稍后重试。';
    }
  }
  const paths=current?.account.paths??[],root=libraryRoot(paths);
  if(current&&!root&&!libraryError)libraryError=current.grantIssue==='ambiguous'||paths.filter(p=>p.endsWith(DEFAULT_LIBRARY)).length>1
    ?'已授权多个同名影视库，请只选择要使用的那个文件夹。'
    :'已登录百度网盘，但授权清单中没有「池边影的影视小站」。请选中这个文件夹本身。';
  const response=json({configured:configured(),searchConfigured:!!process.env.HAISOU_API_KEY,
    account:current?{...current.account,paths:readableLibraries(paths)}:null,
    libraryRoot:root,libraryError,readOnly:!!current?.readOnly,canCreate:paths.includes('/')});
  if(checked&&current)response.cookies.set(LIBRARY_PROOF,proof(req),{...cookieOptions,maxAge:Math.floor((current.expires-Date.now())/1000)});
  return response;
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
// Search only the dedicated directories. A newly saved share may not be
// indexed yet, so include a direct listing on return from the save page.
export async function searchLibrary(current:PanSession,query:string,recent:boolean){
  const roots=readableLibraries(current.account.paths);
  if(!roots.length)throw new PanUpstreamError('尚未连接影视库，请在「我的影视库」检测目录。');
  const term=query.toLowerCase();
  let key='';
  for(const char of query){
    if(Buffer.byteLength(key+char)>30)break;
    key+=char;
  }
  const results=await Promise.allSettled(roots.map(async root=>{
    const get=async(params:Record<string,string>,direct:boolean)=>{
      const data=await baidu('/rest/2.0/xpan/file',{...params,dir:root,access_token:current.token});
      if(!Array.isArray(data.list))throw new PanUpstreamError('百度未返回目录列表');
      return data.list.map(fileFrom).filter((file):file is PanFile=>!!file&&
        (direct?libraryChild(root,root,file):inLibrary(root,file.path))&&(file.folder||videoName(file.name)));
    };
    const list=()=>get({method:'list',order:'time',desc:'1',start:'0',limit:'100'},true);
    if(recent)return {items:(await list()).slice(0,12),limited:false};
    const matches=(file:PanFile)=>file.name.toLowerCase().includes(term);
    try{
      const found=(await get({method:'search',key,recursion:'1',num:'500'},false)).filter(matches);
      if(found.length)return {items:found,limited:found.length>=500};
    }catch{
      return {items:(await list()).filter(matches),limited:true};
    }
    return {items:(await list()).filter(matches),limited:false};
  }));
  const files=new Map<string,PanFile>();
  let limited=false;
  for(const result of results){
    if(result.status==='rejected'){limited=true;continue}
    limited ||= result.value.limited;
    for(const file of result.value.items)files.set(file.id,file);
  }
  if(results.every(r=>r.status==='rejected'))throw results[0].reason;
  return {items:[...files.values()].slice(0,100),limited:limited||files.size>100};
}
export async function verifyTransferDirectory(current:PanSession,id:string,pairing=false){
  if(!validId(id)||(!pairing&&!readableLibraries(current.account.paths).includes(CLI_LIBRARY)))
    throw new PanUpstreamError('请在百度授权页选中「我的应用数据 / bdpan / 池边影的影视小站」，可同时保留原影视库。');
  if(pairing){
    // Only after explicit pairing, check access with the website token.
    // CLI credentials and the pairing code never substitute for that grant.
    const data=await baidu('/rest/2.0/xpan/file',{method:'list',dir:CLI_LIBRARY,start:'0',limit:'1',access_token:current.token});
    if(data.errno!==0||!Array.isArray(data.list)||data.list.some(row=>{
      const f=fileFrom(row);
      return !f||!libraryChild(CLI_LIBRARY,CLI_LIBRARY,f);
    }))throw new PanUpstreamError('无法读取转存目录，请选择「我的应用数据 / bdpan / 池边影的影视小站」。');
  }
  const meta=await baidu('/rest/2.0/xpan/multimedia',{method:'filemetas',fsids:'['+id+']',dlink:'0',access_token:current.token});
  const file=fileFrom(Array.isArray(meta.list)?meta.list[0]:null);
  if(!file?.folder||file.id!==id||file.path!==CLI_LIBRARY)throw new PanUpstreamError('两端未能核对同一影视库，请确认百度账号和目录。');
}
export async function libraryVideo(current:PanSession,id:string,download:boolean|'playlist'){
  const primary=rootFor(current);
  if(current.receipt&&(!download||current.receipt.id!==id))throw Error('点播记录不匹配');
  if(!download&&(primary===CLI_LIBRARY||current.readOnly))throw Error('此影视库为只读目录');
  const meta=await baidu('/rest/2.0/xpan/multimedia',{method:'filemetas',fsids:'['+id+']',dlink:download===true?'1':'0',access_token:current.token});
  const row=Array.isArray(meta.list)?meta.list[0]:null,file=fileFrom(row);
  if(!file||file.id!==id||file.folder||!videoName(file.name)||!inLibrary(download?readRoot(current.account.paths,file.path):primary,file.path))throw Error('该文件不存在或不属于影视库');
  if(current.receipt&&(file.path!==current.receipt.path||file.size!==current.receipt.size))throw Error('视频已移动或更改');
  return {row,file};
}
export async function deleteLibraryVideo(current:PanSession,id:string,expectedPath:string){
  const {file}=await libraryVideo(current,id,false);
  if(file.path!==expectedPath)throw Error('文件已移动，请刷新影视库后重试');
  const data=await baidu('/rest/2.0/xpan/file',{method:'filemanager',opera:'delete',access_token:current.token},new URLSearchParams({async:'0',filelist:JSON.stringify([file.path])}));
  if(Number(data.errno)!==0||!Array.isArray(data.info)||!data.info.some(item=>item&&item.path===file.path&&Number(item.errno)===0)||data.info.some(item=>!item||Number(item.errno)!==0))throw Error('未确认网盘删除成功，请刷新影视库核对');
}
// Browsers often read a short prefix, the MP4 index at the end and then the
// body. Reuse the verified final redirect for those probes only. Each request
// still passes the site/login/guest receipt gates. No media bytes are cached.
const redirects=new Map<string,{until:number;sealed:string}>();
type VideoTarget={href:string;file:PanFile};
function rangeKey(req:Request,current:PanSession,id:string,download:boolean){
  const nonce=new URL(req.url).searchParams.get('play');
  if(download||!process.env.PROXY_SECRET||!nonce||!/^[a-f0-9-]{36}$/.test(nonce))return '';
  return crypto.createHash('sha256').update(JSON.stringify(['media-range',nonce,current.token,current.account.id,
    current.account.paths,current.receipt,id])).digest('hex');
}
async function videoTarget(current:PanSession,id:string){
  const {row,file}=await libraryVideo(current,id,true);
  if(typeof row.dlink!=='string')throw Error('无法读取该视频的下载链接');
  const target=baiduMedia(row.dlink);target.searchParams.set('access_token',current.token);
  return {href:target.href,file};
}
export async function streamFile(req:Request,current:PanSession,id:string,download:boolean) {
  if(current.receipt&&download)return json({error:'访客仅可播放'},403);
  const range=req.headers.get('range');
  if(range&&!/^bytes=(?:\d+-\d*|-\d+)$/.test(range))return json({error:'无效的读取范围'},416);
  const key=rangeKey(req,current,id,download),entry=key&&redirects.get(key);
  let warm:VideoTarget|undefined;
  if(entry&&entry.until>Date.now()&&range&&!range.startsWith('bytes=0-')){
    try{warm=unwrap<VideoTarget>('probe:'+key,entry.sealed)}catch{redirects.delete(key)}
  }
  let {href,file}=warm??await videoTarget(current,id);
  let target=baiduMedia(href);
  const headers:Record<string,string>={'User-Agent':'pan.baidu.com','Accept-Encoding':'identity'};
  if(range)headers.Range=range;
  for(let hop=0;hop<5;hop++){
    const response=await fetch(target,{headers,redirect:'manual',cache:'no-store',signal:req.signal});
    if([301,302,303,307,308].includes(response.status)){
      const location=response.headers.get('location');await response.body?.cancel();
      if(!location)throw Error('网盘下载链接失效');
      target=baiduMedia(new URL(location,target).href);continue;
    }
    if(warm&&(![200,206].includes(response.status)||/json|text\/(?:html|plain)/i.test(response.headers.get('content-type')||''))){
      await response.body?.cancel();redirects.delete(key);warm=undefined;
      ({href,file}=await videoTarget(current,id));target=baiduMedia(href);hop=-1;continue;
    }
    if(response.status===416){await response.body?.cancel();return new Response(null,{status:416,headers:{'Content-Range':response.headers.get('content-range')||'bytes */'+file.size,'Cache-Control':'private, no-store'}})}
    if(![200,206].includes(response.status)||!response.body){await response.body?.cancel();throw Error('网盘未授权播放或下载，请检查会员与应用权限')}
    const sourceType=response.headers.get('content-type')||'';
    if(/json|text\/html|text\/plain/i.test(sourceType)){await response.body.cancel();throw Error('网盘拒绝读取此视频，请在官网确认权限')}
    const ext=file.name.split('.').at(-1)?.toLowerCase()||'';
    if(key&&!warm&&response.status===206&&target.href.length<=8192){
      for(const [id,row] of redirects)if(row.until<=Date.now())redirects.delete(id);
      if(redirects.size>=64)redirects.delete(redirects.keys().next().value!);
      redirects.set(key,{until:Math.min(current.expires,Date.now()+15000),sealed:wrap('probe:'+key,{href:target.href,file})});
    }
    const mime:Record<string,string>={mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',ogv:'video/ogg',mov:'video/quicktime',mkv:'video/x-matroska',ts:'video/mp2t'};
    const out=new Headers({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Type':download?'application/octet-stream':mime[ext]||'application/octet-stream'});
    for(const key of ['content-range','accept-ranges','content-length']){const value=response.headers.get(key);if(value)out.set(key,value)}
    if(download)out.set('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(file.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16)));
    return new Response(response.body,{status:response.status,headers:out});
  }
  throw Error('网盘下载链接重定向过多');
}
