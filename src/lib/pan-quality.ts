import crypto from 'node:crypto';
import {baiduMedia} from './pan-model';
import {wrap,unwrap} from './pan-seal';
import {PanUpstreamError} from './pan-upstream';
import type {PanSession} from './pan-server';

const unsupported=()=>new PanUpstreamError('百度未返回可播放的该档视频，请使用原画。');
const privateHeaders={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
function binding(session:PanSession,id:string){
  const tag=crypto.createHash('sha256').update(JSON.stringify([session.token,session.account.paths,session.receipt])).digest('hex');
  return 'video:'+session.account.id+':'+tag+':'+id;
}
const agent='xpanvideo;yingge;1.0;web;1.0;ts';
async function fetchMedia(target:URL,signal:AbortSignal){
  for(let i=0;i<4;i++){
    const response=await fetch(target,{headers:{'User-Agent':agent,'Accept-Encoding':'identity'},signal,redirect:'manual',cache:'no-store'});
    if(response.status===200&&response.body)return {response,target};
    await response.body?.cancel();
    const next=response.headers.get('location');
    if(![301,302,303,307,308].includes(response.status)||!next)break;
    target=baiduMedia(new URL(next,target).href);
  }
  throw unsupported();
}

// Accept a finite MPEG-TS media playlist only. Never forward provider URLs,
// metadata, arbitrary tags, encryption keys or a browser-supplied source URL.
export function rewritePlaylist(source:string,base:URL,session:PanSession,id:string){
  if(source.length>3_000_000||!source.trimStart().startsWith('#EXTM3U'))throw unsupported();
  const context=binding(session,id),expires=Math.min(session.expires,Date.now()+6*3600000);
  const out=['#EXTM3U'],prefix='/api/pan/segment?account='+session.account.id+'&id='+id+'&part=';
  let expectUri=false,count=0,end=false;
  for(const raw of source.trim().split(/\r?\n/).slice(1)){
    const line=raw.trim();
    if(!line)continue;
    if(end)throw unsupported();
    if(/^#EXT-X-(?:VERSION|TARGETDURATION|MEDIA-SEQUENCE|DISCONTINUITY-SEQUENCE):\d+$/.test(line)||
       /^#EXT-X-(?:PLAYLIST-TYPE:VOD|INDEPENDENT-SEGMENTS|DISCONTINUITY)$/.test(line)){
      out.push(line);continue;
    }
    if(line==='#EXT-X-ENDLIST'){end=true;out.push(line);continue}
    const duration=line.match(/^#EXTINF:(\d+(?:\.\d+)?),/);
    if(duration){
      if(expectUri||Number(duration[1])>3600)throw unsupported();
      out.push('#EXTINF:'+duration[1]+',');expectUri=true;continue;
    }
    if(line.startsWith('#EXT'))throw unsupported();
    if(line.startsWith('#'))continue;
    if(!expectUri||line.length>4096||++count>5000)throw unsupported();
    const url=baiduMedia(new URL(line,base).href);
    if(url.origin===base.origin&&url.pathname===base.pathname)throw unsupported();
    const part=wrap(context,{url:url.href,expires});
    out.push(prefix+part);expectUri=false;
  }
  if(!end||!count||expectUri)throw unsupported();
  return out.join('\n')+'\n';
}
export async function playlist(req:Request,session:PanSession,id:string,path:string,quality:string){
  if(!['480','720','1080'].includes(quality))throw unsupported();
  const url=new URL('https://pan.baidu.com/rest/2.0/xpan/file');
  url.search=new URLSearchParams({method:'streaming',access_token:session.token,path,type:'M3U8_AUTO_'+quality}).toString();
  const {response,target}=await fetchMedia(url,AbortSignal.any([req.signal,AbortSignal.timeout(15000)]));
  if(Number(response.headers.get('content-length'))>3_000_000||/html|json/i.test(response.headers.get('content-type')||'')){
    await response.body?.cancel();throw unsupported();
  }
  const body=rewritePlaylist(await response.text(),target,session,id);
  return new Response(body,{headers:{...privateHeaders,'Content-Type':'application/vnd.apple.mpegurl'}});
}
export async function segment(req:Request,session:PanSession,id:string,token:string){
  if(!token||token.length>8000)throw unsupported();
  const part=unwrap<{url:string;expires:number}>(binding(session,id),token);
  if(!Number.isSafeInteger(part.expires)||part.expires<=Date.now())throw unsupported();
  const {response}=await fetchMedia(baiduMedia(part.url),req.signal);
  if(!/^(?:video\/(?:mp2t|mpeg)|application\/(?:octet-stream|mp2t))(?:;|$)/i.test(response.headers.get('content-type')||'')){
    await response.body?.cancel();throw unsupported();
  }
  return new Response(response.body,{headers:{...privateHeaders,'Content-Type':'video/mp2t'}});
}
