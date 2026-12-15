import {recheckSession} from './auth';
import type {PanAccount,PanShare} from '@/lib/pan-model';

export type PanState={
  configured:boolean;searchConfigured:boolean;account:PanAccount|null;
  libraryRoot:string|null;canCreate:boolean;libraryError?:string;readOnly?:boolean;
};
export function media(account:string,id:string,download=false){
  return '/api/pan/media?'+new URLSearchParams({id,account,...(download?{download:'1'}:{})}).toString();
}

export async function request<T>(action:string,body?:Record<string,unknown>,query?:Record<string,string>,onShare?:(share:PanShare)=>void):Promise<T>{
  const url='/api/pan/'+action+(query?'?'+new URLSearchParams(query).toString():'');
  const res=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'}:{cache:'no-store'});
  if(res.ok&&res.body&&res.headers.get('content-type')?.includes('application/x-ndjson')){
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer='';
    try{
      for(;;){
        const {value,done}=await reader.read();
        if(done)throw Error('搜索中断，请重试');
        buffer+=value;
        const lines=buffer.split('\n');
        buffer=lines.pop()||'';
        for(const line of lines){
          const row=JSON.parse(line);
          if(Array.isArray(row.items))return row as T;
          if(row.share)onShare?.(row.share);
        }
      }
    }finally{reader.releaseLock()}
  }
  const result=await res.json();
  if(!res.ok){
    if(res.status===401||res.status===409||result.code==='SITE_UNAVAILABLE')recheckSession();
    throw Error(result.error||'请求失败');
  }
  return result as T;
}
export function msg(error:unknown){return error instanceof Error?error.message:'请求失败'}
export const displayTime=(seconds:number)=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
export const size=(bytes:number)=>!bytes?'':bytes<1048576?Math.ceil(bytes/1024)+' KiB':bytes<1073741824?(bytes/1048576).toFixed(1)+' MiB':(bytes/1073741824).toFixed(2)+' GiB';
