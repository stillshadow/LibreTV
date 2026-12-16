import crypto from 'node:crypto';
import {database} from './private-access';
import {wrap,unwrap} from './pan-seal';
import {mediaURL,upstream,textBody} from './screen-network';
import {getEnvSources} from './env-sources';
import {getEnvSubscriptions} from './env-subscriptions';
import {parseSubscriptionPayload,parseSubscriptionJson} from './tvbox-parser';
import {keyBelongsToSubscription,subKeyPrefix} from './source-key';
import type {CatalogItem} from './screen';

type Kind='cms'|'film'|'subscription'|'collection';
export type Source = { id:string; kind:Kind; name:string; url:string; enabled:boolean; parent?:string; refreshed?:number; collectionsSeeded?:boolean };
type Catalog={revision:string;rows:Source[]};
export const makeId=(raw:string)=>crypto.createHash('sha256').update(raw).digest('hex').slice(0,24);
const version=()=>crypto.randomBytes(16).toString('hex');
const unique=(rows:Source[])=>[...new Map(rows.map(r=>[r.id,r])).values()];
const label=(text:string)=>text.replace(/https?:\/\/\S+|[\x00-\x1f]/gi,'').trim().slice(0,55);
function source(name:string,url:string,kind:Kind,enabled=true,parent?:string):Source|null{
  const safe=mediaURL(url);
  if(!safe||safe.length>1800||!label(name))return null;
  return {id:makeId(kind+':'+safe),kind,name:label(name),url:safe,enabled,parent};
}
type Legacy={customAPIs?:{key:string;url:string;name:string;isAdult?:boolean}[];selectedKeys?:string[];subscriptions?:{url:string;name?:string;enabled?:boolean}[]};
export function fromLegacy(settings:Legacy):Source[]{
  const rows:Source[]=[];
  const subs=Array.isArray(settings.subscriptions)?settings.subscriptions:[];
  const selected=new Set(Array.isArray(settings.selectedKeys)?settings.selectedKeys:[]);
  for(const s of [...getEnvSubscriptions(),...subs]){
    if(typeof s?.url!=='string'||!mediaURL(s.url))continue;
    const row=source(String(s.name||'片源订阅 '+(rows.length+1)),s.url,'subscription',!('enabled' in s&&s.enabled===false));
    if(row)rows.push(row);
  }
  const custom=Array.isArray(settings.customAPIs)?settings.customAPIs:[];
  for(const item of [...getEnvSources(),...custom]){
    if(!item||item.isAdult||typeof item.key!=='string'||typeof item.name!=='string'||typeof item.url!=='string')continue;
    const parent=rows.find(r=>r.kind==='subscription'&&keyBelongsToSubscription(item.key,subKeyPrefix(r.url)));
    const enabled=Array.isArray(settings.selectedKeys)?selected.has(item.key):true;
    const row=source(item.name,item.url,'cms',enabled,parent?.id);
    if(row)rows.push(row);
  }
  rows.push({id:'openfilms',name:'Blender 开放电影',kind:'collection',url:'',enabled:true});
  return unique(rows);
}
export const collections=[
  {id:makeId('open:v1:blender'),name:'Blender · 动画短片'},
  {id:makeId('open:v1:classic'),name:'Wikimedia · 经典电影'},
  {id:makeId('open:v1:sky'),name:'ESO · 天文纪录短片'}
];
export function includeCollections(rows:Source[]){
  const base=rows.find(row=>row.kind==='collection'&&row.id==='openfilms');
  if(!base||base.collectionsSeeded)return rows;
  // Preserve existing opt-outs on upgrade. Each new collection can subsequently
  // be toggled separately by the paired owner.
  const added:Source[]=collections.filter(item=>!rows.some(r=>r.id===item.id))
    .map(item=>({...item,kind:'collection',enabled:base.enabled,url:''}));
  return rows.map(row=>row===base?{...row,collectionsSeeded:true}:row)
    .concat(added.slice(0,Math.max(0,1000-rows.length)));
}
export function active(c:Catalog):Source[]{
  const disabled=new Set(c.rows.filter(r=>!r.enabled).map(r=>r.id));
  return c.rows.filter(r=>r.enabled&&r.kind!=='subscription'&&(!r.parent||!disabled.has(r.parent)));
}
export function publicSources(c:Catalog):CatalogItem[]{
  return active(c).map(({id,name,kind})=>({id,name,kind:kind as CatalogItem['kind']}));
}
export function adminSources(c:Catalog){
  return {revision:c.revision,active:active(c).length,items:c.rows.map(({id,name,enabled,kind,parent,refreshed})=>({id,name,enabled,kind,parent,refreshed}))};
}
async function readLegacy(db:Awaited<ReturnType<typeof database>>){
  try{
    const old=await db.prepare('SELECT value FROM settings_sync WHERE id=1').first<{value:string}>();
    if(!old)return {};
    return JSON.parse(old.value)||{};
  }catch(e){
    if(/no such table: (?:main\.)?settings_sync\b/.test(String(e)))return {};
    throw e;
  }
}
export async function catalog():Promise<Catalog>{
  const db=await database();
  const query=()=>db.prepare('SELECT revision,body FROM yingge_catalog WHERE id=1').first<{revision:string;body:string}>();
  let row;
  try{row=await query()}catch(e){
    if(!/no such table: (?:main\.)?yingge_catalog\b/.test(String(e)))throw e;
    await db.prepare('CREATE TABLE IF NOT EXISTS yingge_catalog(id INTEGER PRIMARY KEY CHECK(id=1),revision TEXT NOT NULL,body TEXT NOT NULL)').run();
    row=await query();
  }
  if(!row){
    // Only the source list is reused. Never copy legacy shared history, skip
    // marks, favourites or a user's viewing data into a family profile.
    // Seed only once. Rebuilding collections on reads would undo explicit removals.
    const original=includeCollections(fromLegacy(await readLegacy(db)));
    await db.prepare('INSERT OR IGNORE INTO yingge_catalog(id,revision,body) VALUES(1,?,?)')
      .bind(version(),wrap('screen-catalog',original)).run();
    row=await query();
  }
  if(!row)throw Error('片源目录不可用');
  return {revision:row.revision,rows:includeCollections(unwrap<Source[]>('screen-catalog',row.body))};
}
export async function expandSubscription(parent:Source,current:Source[]){
  const {res}=await upstream(parent.url,AbortSignal.timeout(8000));
  const parsed=parseSubscriptionPayload(parseSubscriptionJson(await textBody(res)));
  const retained=current.filter(s=>s.parent!==parent.id);
  const used=new Set(retained.map(s=>s.id));
  const incoming:Source[]=[];
  for(const entry of parsed.sources){
    if(entry.isAdult)continue;
    const next=source(entry.name,entry.url,'cms',true,parent.id);
    if(!next||used.has(next.id))continue;
    const old=current.find(row=>row.id===next.id);
    next.enabled=old?.enabled??true;
    incoming.push(next);used.add(next.id);
  }
  if(!incoming.length)throw Error('订阅没有可用的点播接口');
  parent.refreshed=Date.now();
  return retained.concat(incoming);
}
export async function saveCatalog(input:Record<string,unknown>){
  const current=await catalog();
  if(current.revision!==input.catalogRevision)return false;
  let rows=current.rows;
  if(input.op==='add'){
    if((input.kind!=='cms'&&input.kind!=='film'&&input.kind!=='subscription')||
       typeof input.name!=='string'||typeof input.url!=='string')throw Error();
    const item=source(input.name,input.url,input.kind);
    if(!item||rows.some(r=>r.id===item.id))throw Error('无效或重复的来源');
    rows=[item,...rows];
    if(item.kind==='subscription')rows=await expandSubscription(item,rows);
  }else{
    const item=rows.find(r=>r.id===input.id);
    if(!item)throw Error();
    if(input.op==='refresh'&&item.kind==='subscription')rows=await expandSubscription(item,rows);
    else if(input.op==='enable'&&typeof input.enabled==='boolean')item.enabled=input.enabled;
    else if(input.op==='remove'&&input.confirmed===true)rows=rows.filter(r=>r.id!==item.id&&r.parent!==item.id);
    else throw Error();
  }
  const body=wrap('screen-catalog',rows);
  if(rows.length>1000||body.length>1400000)throw Error('目录过大');
  const db=await database();
  const result=await db.prepare('UPDATE yingge_catalog SET revision=?,body=? WHERE id=1 AND revision=?')
    .bind(version(),body,current.revision).run();
  return result.meta.changes===1;
}
