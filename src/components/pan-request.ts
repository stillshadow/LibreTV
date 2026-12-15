import {recheckSession} from './auth';
import {checkedShare,type PanAccount,type PanShare} from '@/lib/pan-model';

export type PanState={
  guest?:boolean;online?:boolean;expired?:boolean;
  configured:boolean;searchConfigured:boolean;account:PanAccount|null;
  libraryRoot:string|null;canCreate:boolean;libraryError?:string;readOnly?:boolean;
};
export function media(account:string,id:string,download=false){
  return '/api/pan/media?'+new URLSearchParams({id,account,...(download?{download:'1'}:{})}).toString();
}

class Interrupted extends Error {}
function object(text:string,status:number){
  try{
    const data=JSON.parse(text.replace(/^\uFEFF/,''));
    if(data&&typeof data==='object'&&!Array.isArray(data))return data;
  }catch{/* A gateway may return an HTML error page or an empty response. */}
  throw new Interrupted(status===401?'登录过期，请重新登录。':
    '服务响应不完整（HTTP '+status+'），请稍后重试。');
}

export async function decode(res:Response,onShare?:(s:PanShare)=>void){
  if(res.status===401||res.status===409)recheckSession();
  if(res.ok&&res.body&&res.headers.get('content-type')?.includes('application/x-ndjson')){
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer='';
    try{
      for(;;){
        const {value,done}=await reader.read();
        buffer+=value||'';
        if(buffer.length>1024*1024)throw new Interrupted();
        const lines=buffer.split('\n');
        buffer=done?'':lines.pop()||'';
        for(const line of lines){
          if(!line.trim())continue;
          const row=object(line,res.status);
          if(Array.isArray(row.items))return row;
          if(row.share){
            const item=checkedShare(row.share);
            if(item)onShare?.(item);
          }
          if(row.error)throw new Interrupted();
        }
        if(done)throw new Interrupted();
      }
    }catch{throw new Interrupted('搜索连接中断，已保留收到的结果。请重试。')}
    finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
  }
  const result=object(await res.text(),res.status);
  if(!res.ok){
    if(result.code==='SITE_UNAVAILABLE')recheckSession();
    const message=typeof result.error==='string'&&result.error.length<=220&&!/Unexpected (token|end)|<html|\.json\b/i.test(result.error)?result.error:'';
    throw Error(message||'请求失败（HTTP '+res.status+'）');
  }
  return result;
}

export async function request<T>(action:string,body?:Record<string,unknown>,query?:Record<string,string>,onShare?:(share:PanShare)=>void,signal?:AbortSignal):Promise<T>{
  const url='/api/pan/'+action+(query?'?'+new URLSearchParams(query).toString():'');
  // Retry interrupted reads only. Never replay a transfer, mutation or paid search.
  const retry=!body||body.op==='poll'||body.op==='status';
  for(let attempt=0;;attempt++){
    const timeout=AbortSignal.timeout(action==='search'?110000:45000);
    const abort=signal?AbortSignal.any([signal,timeout]):timeout;
    let res:Response|undefined;
    try{
      res=await fetch(url,{cache:'no-store',redirect:'error',signal:abort,...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
      return await decode(res,onShare) as T;
    }catch(error){
      if(signal?.aborted)throw Error('已取消');
      if(timeout.aborted)throw Error('请求超时，请稍后重试。');
      if(retry&&!attempt&&![401,403,409].includes(res?.status||0)&&(error instanceof Interrupted||error instanceof TypeError||[502,503,504].includes(res?.status||0))){
        await new Promise(resolve=>setTimeout(resolve,320));continue;
      }
      if(error instanceof TypeError)throw Error('连接中断，请检查网络后重试。');
      throw error;
    }
  }
}
export function msg(error:unknown){return error instanceof Error&&!(error instanceof SyntaxError)?error.message:'服务响应异常，请重试。'}
export const displayTime=(seconds:number)=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
export const size=(bytes:number)=>!bytes?'':bytes<1048576?Math.ceil(bytes/1024)+' KiB':bytes<1073741824?(bytes/1048576).toFixed(1)+' MiB':(bytes/1073741824).toFixed(2)+' GiB';
