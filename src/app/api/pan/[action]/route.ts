import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { readAccess, verified } from '@/lib/private-access';
import { checkedShare, shareFrom, validId, validPath, progressFrom, libraryRoot, inLibrary } from '@/lib/pan-model';
import { favorites, setFavorite, history, saveHistory, removeHistory } from '@/lib/pan-shelf';
import { libraryState, searchLibrary, LIBRARY_PROOF, TRANSFER_PROOF, rememberTransfer } from '@/lib/pan-server';
import { transfer } from '@/lib/pan-transfer';
import { PanUpstreamError, upstream, safeFailure, haisouCode } from '@/lib/pan-upstream';
import { filterValidShares, uniqueShares } from '@/lib/pan-validation';
import type { PanShare } from '@/lib/pan-model';
import { SESSION, STATE, configured, cookie, cookieOptions, authURL, exchange, seal, session, json, listFiles, streamFile, createLibrary, deleteLibraryVideo } from '@/lib/pan-server';

export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{action:string}>};
function back(req:Request,error?:string){
  const target=new URL('/',req.url);if(error)target.searchParams.set('panError',error);
  const response=NextResponse.redirect(target);response.headers.set('Cache-Control','private, no-store');response.headers.set('Referrer-Policy','no-referrer');return response;
}
async function denied(req:Request){
  try{
    return verified(req,await readAccess())?null:json({error:'请重新输入站点密码',code:'SITE_LOGIN'},401);
  }catch{return json({error:'站点验证暂时不可用',code:'SITE_UNAVAILABLE'},503)}
}
export async function GET(req:Request,{params}:Context){
  const {action}=await params,q=new URL(req.url).searchParams;
  const unauthorized=await denied(req);
  if(unauthorized)return ['login','callback'].includes(action)?back(req,'请重新验证站点密码'):unauthorized;
  if(action==='state'){
    return libraryState(req,session(req));
  }
  if(action==='login'){
    if(!configured())return back(req,'百度网盘开放平台尚未配置');
    const state=crypto.randomBytes(32).toString('hex'),res=NextResponse.redirect(authURL(state));
    res.cookies.set(STATE,state,{...cookieOptions,maxAge:600});res.headers.set('Cache-Control','private, no-store');res.headers.set('Referrer-Policy','no-referrer');return res;
  }
  if(action==='callback'){
    const code=q.get('code'),state=q.get('state'),expected=cookie(req,STATE);
    if(!configured()||!code||!state||state!==expected){const res=back(req,'授权取消或状态校验失败');res.cookies.delete(STATE);return res}
    try{
      const current=await exchange(code,state),res=back(req);
      const token=seal(current,req);if(token.length>3800)throw new PanUpstreamError('授权数据过长，请减少授权目录');
      res.cookies.set(SESSION,token,{...cookieOptions,maxAge:Math.floor((current.expires-Date.now())/1000)});res.cookies.delete(STATE);res.cookies.delete(LIBRARY_PROOF);res.cookies.delete(TRANSFER_PROOF);return res;
    }catch(error){const res=back(req,safeFailure(error,'百度授权完成后保存会话失败，请检查站点配置'));res.cookies.delete(STATE);return res}
  }
  const current=session(req);
  if(!current)return json({error:'请先登录百度网盘'},401);
  if(q.get('account')!==current.account.id)return json({error:'账号已切换，请刷新页面'},409);
  try{
    if(action==='files'){
      const dir=q.get('dir')||'',page=Number(q.get('page')||1);
      if((dir!==''&&!validPath(dir))||!Number.isInteger(page)||page<1||page>500)return json({error:'目录或页码无效'},400);
      return json(await listFiles(current,dir,page));
    }
    if(action==='history')return json({items:await history(current.account.id)});
    if(action==='favorites')return json({items:await favorites(current.account.id)});
    if(action==='media'){
      const id=q.get('id');if(!validId(id))return json({error:'无效文件编号'},400);
      return await streamFile(req,current,id,q.get('download')==='1');
    }
    return json({error:'未知接口'},404);
  }catch(error){return json({error:safeFailure(error,action==='history'?'观看历史读取失败':action==='favorites'?'收藏读取失败':'网盘读取失败，请检查目录授权和播放权限')},502)}
}
export async function POST(req:Request,{params}:Context){
  const unauthorized=await denied(req);if(unauthorized)return unauthorized;
  if(req.headers.get('content-type')?.split(';')[0]!=='application/json'||req.headers.get('sec-fetch-site')==='cross-site'||
     (req.headers.has('origin')&&req.headers.get('origin')!==new URL(req.url).origin))return json({error:'无效请求'},403);
  const {action}=await params;
  let body:Record<string,unknown>;
  try{const text=await req.text();if(text.length>16000)return json({error:'请求过大'},413);body=JSON.parse(text);if(!body||typeof body!=='object'||Array.isArray(body))throw Error()}catch{return json({error:'无效请求'},400)}
  const current=session(req);if(!current)return json({error:'请先登录百度网盘'},401);
  if(body.account!==current.account.id)return json({error:'账号已切换，请刷新页面'},409);
  if(action==='logout'){const res=json({ok:true});res.cookies.delete(SESSION);res.cookies.delete(STATE);res.cookies.delete(LIBRARY_PROOF);res.cookies.delete(TRANSFER_PROOF);return res}
  if(action==='favorite'){
    const share=checkedShare(body.share);
    if(!share||typeof body.saved!=='boolean')return json({error:'收藏信息无效'},400);
    try{await setFavorite(current.account.id,share,body.saved);return json({ok:true})}
    catch{return json({error:'收藏同步失败，请重试'},503)}
  }
  if(action==='transfer'){
    try{
      const response=json(await transfer(current,body));
      if(body.op==='pair'||body.op==='restore')rememberTransfer(req,response,current.expires);
      if(body.op==='unlink')response.cookies.delete(TRANSFER_PROOF);
      return response;
    }
    catch(error){return json({error:safeFailure(error,'暂时无法处理转存请求，请稍后重试。')},502)}
  }
  if(action==='library-search'){
    const query=typeof body.query==='string'?body.query.trim():'';
    if(!query||query.length>100)return json({error:'请输入搜索关键词'},400);
    try{return json(await searchLibrary(current,query,body.recent===true))}
    catch(error){return json({error:safeFailure(error,'暂时无法搜索影视库')},502)}
  }
  if(action==='search'){
    const query=typeof body.query==='string'?body.query.trim():'',page=Number(body.page||1);
    if(!query||query.length>100||!Number.isInteger(page)||page<1||page>500)return json({error:'关键词或页码无效'},400);
    const apiKey=process.env.HAISOU_API_KEY;if(!apiKey)return json({error:'服务器尚未设置 HAISOU_API_KEY'},503);
    try{
      const target=new URL('https://apiok.us/api/b9d1/search');target.searchParams.set('apikey',apiKey);
      const raw=await upstream(target,'海搜',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({query,platforms:['baidu'],searchIn:body.searchIn==='files'?'files':'title',page,pageSize:30})},65_000);
      let data;
      try{data=JSON.parse(raw)}catch{throw new PanUpstreamError('海搜返回非 JSON 响应，请在 API 调试助手中检查接口')}
      if(!data||data.code!==0||!Array.isArray(data.result?.items))throw haisouCode(data?.code);
      const items=uniqueShares((data.result.items as unknown[]).map(shareFrom).filter((item):item is PanShare=>item!==null)).slice(0,30);
      const totalPages=Math.max(1,Math.min(500,Number(data.result.pagination?.totalPages)||1));
      if(body.progressive===true){
        const encoder=new TextEncoder();
        let stopped=false;
        const stream=new ReadableStream({
          async start(controller){
            const write=(row:unknown)=>{if(!stopped)controller.enqueue(encoder.encode(JSON.stringify(row)+'\n'))};
            try{
              const result=await filterValidShares(items,apiKey,undefined,share=>write({share}));
              write({...result,totalPages});
              if(!stopped)controller.close();
            }catch{if(!stopped)controller.error(Error('资源校验中断'))}
          },
          cancel(){stopped=true}
        });
        return new Response(stream,{headers:{'Content-Type':'application/x-ndjson','Cache-Control':'private, no-store, no-transform','Referrer-Policy':'no-referrer'}});
      }
      return json({...await filterValidShares(items,apiKey),totalPages});
    }catch(error){return json({error:safeFailure(error,'海搜响应处理失败')},502)}
  }
  try{
    if(action==='create-library')return json(await createLibrary(current));
    if(action==='delete-video'){
      if(!validId(body.id)||!inLibrary(libraryRoot(current.account.paths),body.path)||body.confirm!==true)return json({error:'删除请求无效'},400);
      await deleteLibraryVideo(current,body.id,body.path);
      let historyRemoved=true;try{await removeHistory(current.account.id,body.id)}catch{historyRemoved=false}
      return json({ok:true,historyRemoved});
    }
    if(action==='progress'){const value=progressFrom(body);if(!value)return json({error:'观看进度无效'},400);await saveHistory(current.account.id,value);return json({ok:true})}
    if(action==='remove-history'){if(!validId(body.id))return json({error:'无效文件编号'},400);await removeHistory(current.account.id,body.id);return json({ok:true})}
  }catch(error){return json({error:action==='delete-video'||action==='create-library'?safeFailure(error,'影视库操作失败，请刷新后确认'):'观看历史同步失败'},503)}
  return json({error:'未知接口'},404);
}
