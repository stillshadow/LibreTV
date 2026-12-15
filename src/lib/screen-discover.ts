import {database} from './private-access';
import {favoriteRef,unwrap,wrap} from './pan-seal';
import {active,catalog,publicSources,type Source} from './screen-catalog';
import {prioritized} from './screen-audit';
import {mediaURL,upstream,textBody} from './screen-network';
import {builtins,parseFilms,validID} from './screen-search';
import {isAdultContent} from './cms-parser';
import {filmGenres,movieType,selectFilms,type Genre} from './screen-taste';
import type {Film} from './screen';

// The shared index contains only bounded, encrypted catalogue metadata. It
// cannot store a stream, a user's selection, a search query or a media ticket.
type Category={id:string;name:string};
type Card={vod_id:string;vod_name:string;type_name:string;vod_pic:string;vod_year:string;vod_remarks:string;vod_content:string;genres:Genre[]};
type Feed={class?:unknown;list?:unknown};
const schema='CREATE TABLE IF NOT EXISTS yingge_discovery (id TEXT PRIMARY KEY,expires INTEGER NOT NULL,body TEXT NOT NULL)';
const safeText=(input:unknown,n:number)=>String(input??'').replace(/<[^>]*>/g,' ').replace(/(?:https?:\/\/|www\.)\S+/gi,'')
  .replace(/[\s\x00-\x1f]+/g,' ').trim().slice(0,n);

async function cached<T>(key:string,read:()=>Promise<T[]>,ttl:number){
  const id=favoriteRef('discover-v1',key),now=Date.now(),db=await database(),ctx='discover:'+id;
  try{
    const hit=await db.prepare('SELECT body FROM yingge_discovery WHERE id=? AND expires>?').bind(id,now).first<{body:string}>();
    if(hit)return unwrap<T[]>(ctx,hit.body);
  }catch{/* The first read on a new site initializes the index below. */}
  const rows=await read();
  try{
    const body=wrap(ctx,rows);
    if(body.length<92000){
      await db.prepare(schema).run();
      await db.prepare('INSERT OR REPLACE INTO yingge_discovery(id,expires,body) VALUES(?,?,?)')
        .bind(id,now+(rows.length?ttl:180000),body).run();
      await db.prepare('DELETE FROM yingge_discovery WHERE expires<=?').bind(now).run();
    }
  }catch{/* An unavailable cache must not hide playable choices. */}
  return rows;
}
export function categories(raw:Feed):Category[]{
  if(!Array.isArray(raw?.class))return [];
  const rows:Category[]=[];
  for(const item of raw.class.slice(0,200)){
    const id=String(item?.type_id??''),name=safeText(item?.type_name,30);
    if(/^\d{1,9}$/.test(id)&&name&&movieType(name)&&!isAdultContent(name))rows.push({id,name});
  }
  return rows;
}
export function catalogueCards(raw:Feed,source:Source,category?:Category):Card[]{
  if(!Array.isArray(raw?.list))return [];
  const rows:Card[]=[];
  for(const item of raw.list.slice(0,48)){
    if(!item)continue;
    const id=String(item.vod_id??''),title=safeText(item.vod_name,90);
    const type=safeText(item.type_name,30)||category?.name||'电影',remarks=safeText(item.vod_remarks,24);
    const tags=safeText(item.vod_class,100),year=safeText(item.vod_year,16).match(/\d{4}/)?.[0]||'';
    const image=mediaURL(String(item.vod_pic||''),source.url);
    if(!validID(id)||!title||!image||image.length>1500||isAdultContent(type)||isAdultContent(tags)||
      !movieType(type+tags,title+' '+remarks)||!item.vod_pic)continue;
    const typeMatches=category&&String(item.type_id||'')===category.id;
    const genres=filmGenres(type,year,tags+(typeMatches?' '+category.name:''));
    if(!genres.length)continue;
    rows.push({vod_id:id,vod_name:title,type_name:type,vod_pic:image,vod_year:year,vod_remarks:remarks,
      vod_content:safeText(item.vod_content,168),genres});
    if(rows.length===24)break;
  }
  return rows;
}
async function feed(source:Source,signal:AbortSignal,params:Record<string,string>):Promise<Feed>{
  const url=new URL(source.url);
  for(const [key,value] of Object.entries(params))url.searchParams.set(key,value);
  const {res}=await upstream(url.href,signal);
  return JSON.parse(await textBody(res,4194304));
}
function rotate<T>(list:T[],seed:number){
  const offset=seed%Math.max(1,list.length);
  return list.slice(offset).concat(list.slice(0,offset));
}
async function fromProvider(source:Source,session:string,signal:AbortSignal,genres:Genre[],offset:number){
  const list=await cached(source.id+':classes',async()=>categories(await feed(source,signal,{ac:'list',pg:'1'})),86400000).catch(()=>[]);
  const targets=genres.map(g=>list.find(c=>filmGenres(c.name).includes(g))||
    list.find(c=>/^(电影|電影|影片|电影片)$/.test(c.name)));
  const unique=[...new Map(targets.map(c=>[c?.id,c])).values()];
  const day=Math.floor((Date.now()+28800000)/86400000);
  const sections=await Promise.all(unique.map(async category=>{
    const params:Record<string,string>={ac:'videolist',pg:'1'};
    if(category)params.t=category.id;
    const key=source.id+':movies:'+(category?.id||'mixed');
    const rows=await cached(key,async()=>catalogueCards(await feed(source,signal,params),source,category),12*3600000);
    const byId=new Map(rows.map(r=>[r.vod_id,r.genres]));
    return rotate(parseFilms({list:rows},source,session).map(f=>({...f,genres:byId.get(f.id)})),day+offset*7);
  }).map(task=>task.catch(()=>[] as Film[])));
  return sections.flat();
}
function interleave(groups:Film[][]){
  const all:Film[]=[];
  for(let i=0;i<Math.max(0,...groups.map(row=>row.length));i++)
    for(const group of groups)if(group[i])all.push(group[i]);
  return all;
}
export async function discover(session:string,genres:Genre[],requestSignal:AbortSignal){
  const sources=await catalog(),all=active(sources);
  const signal=AbortSignal.any([requestSignal,AbortSignal.timeout(4600)]);
  const curated=interleave(all.filter(s=>s.kind==='collection').map(s=>builtins(s,session,'',undefined,true)));
  if(!genres.length)return selectFilms(curated,[]);
  const ranked=await prioritized(publicSources(sources));
  const providers=ranked.filter(s=>s.kind==='cms').slice(0,3).map(s=>all.find(rule=>rule.id===s.id)!);
  const results=await Promise.all(providers.map((source,i)=>fromProvider(source,session,signal,genres,i).catch(()=>[])));
  return selectFilms(interleave([...results,curated]),genres);
}
