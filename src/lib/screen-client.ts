'use client';
import type {Discovery,Genre,PickReason} from './screen-taste';
import {recheckSession} from '@/components/auth';
import {cleanTitle,type Film,type Line,type Option,type Sample,type Entry,type View} from './screen';

export async function screen<T>(input:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
  const timeout=input.action==='curate'?30000:14000;
  const response=await fetch('/api/screen',{method:'POST',cache:'no-store',credentials:'same-origin',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(input),keepalive:input.action==='write',
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(timeout)]):AbortSignal.timeout(timeout)});
  if(response.status===401)recheckSession();
  const data=await response.json();
  if(!response.ok){
    if(response.status===409&&!Object.hasOwn(data,'entry'))recheckSession();
    throw Object.assign(Error(data.error||'网络请求未完成'),{status:response.status,entry:data.entry,issue:data.issue});
  }
  return data;
}
// The UI receives one final list. Never publish intermediate candidates or
// treat a superseded selection as a reason to display fallback posters.
export async function discoverFilms(viewer:string,genres:Genre[],useAI:boolean,signal:AbortSignal,cached?:Discovery)
  :Promise<{result:Discovery;failure?:unknown}>{
  const result=cached||await screen<Discovery>({action:'discover',viewer,genres},signal);
  signal.throwIfAborted();
  if(!useAI||!genres.length||!result.ticket||result.picks?.length)return {result};
  try{
    const {picks}=await screen<{picks:PickReason[]}>({action:'curate',viewer,ticket:result.ticket},signal);
    signal.throwIfAborted();
    return {result:{...result,picks,ticket:undefined}};
  }catch(failure){
    signal.throwIfAborted();
    return {result,failure};
  }
}
export const loadView=()=>screen<View>({action:'view'});
export async function parallel<T>(items:T[],count:number,signal:AbortSignal,process:(v:T)=>Promise<void>){
  let next=0;
  await Promise.all(Array.from({length:Math.min(items.length,count)},async()=>{
    while(!signal.aborted&&next<items.length)await process(items[next++]);
  }));
}
export async function films(viewer:string,source:string,query:string,signal:AbortSignal,id?:string,fresh=false){
  if(!id&&!query.trim())return [];
  const result=await screen<{films:Film[]}>({action:'films',viewer,source,query,id,fresh},signal);
  return result.films;
}
export async function lines(viewer:string,film:Film,signal:AbortSignal):Promise<Line[]>{
  if(film.lines?.length)return film.lines;
  const result=await films(viewer,film.source,'',signal,film.id);
  // Some CMS list endpoints omit the year or category. A detail lookup can
  // fill those gaps only for the very same provider, record and title.
  const match=result.find(row=>row.source===film.source&&row.id===film.id&&
    cleanTitle(film.title)===cleanTitle(row.title)&&(!row.year||!film.year||row.year===film.year));
  if(match?.lines){
    film.lines=match.lines;
    // Saved items deliberately omit artwork tokens and descriptions.
    // Restore attribution from the authenticated detail response on replay.
    if(match.credit)film.credit=match.credit;
    if(match.summary)film.summary=match.summary;
  }
  return match?.lines||[];
}
const cache=new Map<string,{value:Sample;until:number}>();
const active=new Map<string,Promise<Sample>>();
const probeKey=(viewer:string,film:Film,item:Option)=>[viewer,film.key,item.line.key,item.episode.key].join('\0');
export function invalidateSamples(viewer:string,film?:Film){
  const prefix=viewer+'\0'+(film?film.key+'\0':'');
  for(const key of cache.keys())if(key.startsWith(prefix))cache.delete(key);
}
export function cacheSample(viewer:string,film:Film,item:Option,value:Sample){
  if(cache.size>=600)cache.delete(cache.keys().next().value!);
  const key=probeKey(viewer,film,item);
  cache.set(key,{value,until:Math.min(value.until||Infinity,Date.now()+(value.failed?45000:value.measured?3600000:180000))});
  return value;
}
export async function sample(viewer:string,film:Film,item:Option,signal:AbortSignal,fresh=false):Promise<Sample>{
  const key=probeKey(viewer,film,item),hit=cache.get(key);
  if(hit&&hit.until>Date.now())return hit.value;
  const previous=item.episode.sample;
  if(!fresh&&previous?.until&&previous.until>Date.now())return previous;
  const token=item.episode.ticket;
  // Probes are shared by the poster and the player. A cancelled search must
  // not interrupt another consumer that has already started playback.
  if(signal.aborted)throw signal.reason;
  if(!active.has(token)){
    const promise=screen<Sample>({action:'measure',viewer,ticket:token,fresh})
      .then(value=>cacheSample(viewer,film,item,value))
      .finally(()=>active.delete(token));
    active.set(token,promise);
  }
  return active.get(token)!;
}

type Pending = Pick<Entry,'key'|'value'|'rev'|'updated'>;
export type Write=(key:string,value:Entry['value'])=>void;
export class Diary {
  private local=new Map<string,Entry>();
  private pending=new Map<string,Pending>();
  private sending=new Set<string>();
  private storage:string;
  private closed=false;
  constructor(private viewer:string,initial:Entry[],private change:(rows:Entry[],waiting:number)=>void,private conflict:()=>void){
    this.storage='screen-queue:'+viewer;
    for(const row of initial)this.local.set(row.key,row);
    try{
      const list=JSON.parse(localStorage.getItem(this.storage)||'[]');
      if(Array.isArray(list))for(const row of list){
        if(!row||typeof row.key!=='string'||!Number.isSafeInteger(row.rev)||row.rev<0||
          !Number.isFinite(row.updated)||!Object.hasOwn(row,'value'))continue;
        const {key,rev,value,updated}=row;
        const synced=this.local.get(key);
        if(synced&&synced.rev>rev&&JSON.stringify(synced.value)===JSON.stringify(value))continue;
        this.pending.set(key,{key,rev,value,updated});
      }
    }catch{/* Storage is optional. */}
  }
  sync(rows:Entry[]){
    if(this.closed)return;
    for(const row of rows)if(row.rev>(this.local.get(row.key)?.rev||0))this.local.set(row.key,row);
    this.publish();this.flush();
  }
  write:Write=(key,value)=>{
    if(this.closed)return;
    const old=this.pending.get(key)||this.local.get(key);
    this.pending.set(key,{key,value,rev:old?.rev||0,updated:Date.now()});
    this.publish();this.flush();
  };
  private publish(){
    const merged=new Map(this.local);
    for(const [k,row] of this.pending)merged.set(k,row);
    try{
      if(!this.pending.size)localStorage.removeItem(this.storage);
      else localStorage.setItem(this.storage,JSON.stringify([...this.pending.values()]));
    }catch{/* Server writes still work in private mode. */}
    if(!this.closed)this.change([...merged.values()].filter(e=>e.value!==null).sort((a,b)=>b.updated-a.updated),this.pending.size);
  }
  flush=()=>{
    if(this.closed||!navigator.onLine)return;
    for(const [key,row] of this.pending){
      if(this.sending.size>=4)break;
      if(this.sending.has(key))continue;
      this.sending.add(key);
      void screen<{entry:Entry}>({action:'write',viewer:this.viewer,...row}).then(result=>{
        if(this.closed)return;
        if((this.local.get(key)?.rev||0)<result.entry.rev)this.local.set(key,result.entry);
        const newer=this.pending.get(key);
        if(newer===row)this.pending.delete(key);
        else if(newer)newer.rev=result.entry.rev;
      }).catch(error=>{
        if(this.closed)return;
        if(error.status===409&&error.entry!==undefined){
          this.pending.delete(key);
          if(error.entry)this.local.set(key,error.entry);
          else this.local.delete(key);
          if(!error.entry||JSON.stringify(error.entry.value)!==JSON.stringify(row.value))this.conflict();
        }else if(error.status===400&&this.pending.get(key)===row)this.pending.delete(key);
      }).finally(()=>{
        this.sending.delete(key);
        if(this.closed)return;
        this.publish();
        if(this.pending.get(key)!==row)this.flush();
      });
    }
  };
  close(){this.closed=true}
}
