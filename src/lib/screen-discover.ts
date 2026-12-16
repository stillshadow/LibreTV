import {database} from './private-access';
import {favoriteRef,unwrap,wrap} from './pan-seal';
import {active,catalog,publicSources,type Source} from './screen-catalog';
import {prioritized} from './screen-audit';
import {mediaURL,upstream,textBody} from './screen-network';
import {builtins,parseFilms,validID} from './screen-search';
import {isAdultContent} from './cms-parser';
import {filmGenres,movieType,selectFilms,shuffled,type Genre} from './screen-taste';
import type {Film} from './screen';

// The shared index contains only bounded, encrypted catalogue metadata. It
// cannot store a stream, a user's selection, a search query or a media ticket.
type Category={id:string;name:string};
type Card={vod_id:string;vod_name:string;type_name:string;vod_pic:string;vod_year:string;vod_remarks:string;vod_content:string;genres:Genre[]};
type Feed={class?:unknown;list?:unknown};
const schema='CREATE TABLE IF NOT EXISTS yingge_discovery (id TEXT PRIMARY KEY,expires INTEGER NOT NULL,body TEXT NOT NULL)';
const safeText=(input:unknown,n:number)=>String(input??'').replace(/<[^>]*>/g,' ').replace(/(?:https?:\/\/|www\.)\S+/gi,'')
  .replace(/[\s\x00-\x1f]+/g,' ').trim().slice(0,n);

async function cached<T>(key:string,read:()=>Promise<T[]>,ttl:number,emptyTtl=180000){
  const id=favoriteRef('discover-v1',key),now=Date.now(),db=await database(),ctx='discover:'+id;
  try{
    const hit=await db.prepare('SELECT body FROM yingge_discovery WHERE id=? AND expires>?').bind(id,now).first<{body:string}>();
    if(hit)return unwrap<T[]>(ctx,hit.body);
  }catch{/* The first read on a new site initializes the index below. */}
  const rows=await read();
  try{
    const body=wrap(ctx,rows);
    if(body.length<92000){
      const updates=[db.prepare('INSERT OR REPLACE INTO yingge_discovery(id,expires,body) VALUES(?,?,?)')
        .bind(id,now+(rows.length?ttl:emptyTtl),body),db.prepare('DELETE FROM yingge_discovery WHERE expires<=?').bind(now)];
      try{await db.batch(updates)}catch(error){
        if(/no such table/i.test(String(error)))await db.batch([db.prepare(schema),...updates]);
      }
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
// Some catalogues only have a broad "电影" category. These terms are
// lookups, not titles to render. Require a matching movie and its poster
// from an enabled provider before adding the editorial genre.
const searches:Record<Genre,string[]>={
  冒险:['加勒比海盗','夺宝奇兵','侏罗纪公园','侏罗纪世界','古墓丽影','国家宝藏'],
  奇幻:['指环王','霍比特人','纳尼亚传奇','神奇动物','哈利·波特','爱丽丝梦游仙境'],
  经典:['霸王别姬','罗马假日','教父','阿甘正传','大话西游','肖申克的救赎'],
  科幻:['流浪地球','星际穿越','黑客帝国','沙丘','银翼杀手','火星救援'],
  悬疑:['无间道','看不见的客人','利刃出鞘','致命魔术','误杀','福尔摩斯'],
  爱情:['爱在黎明破晓前','情书','花样年华','泰坦尼克号','初恋这件小事','爱乐之城'],
  喜剧:['功夫','喜剧之王','飞驰人生','唐人街探案','夏洛特烦恼','疯狂的石头'],
  动作:['叶问','碟中谍','速度与激情','警察故事','谍影重重','卧虎藏龙'],
  动画:['千与千寻','哪吒','玩具总动员','疯狂动物城','龙猫','冰雪奇缘'],
  剧情:['活着','美丽人生','海上钢琴师','楚门的世界','绿皮书','当幸福来敲门'],
  惊悚:['寂静之地','惊魂记','闪灵','异形','逃出绝命镇','釜山行'],
  纪录:['地球脉动','蓝色星球','海洋','迁徙的鸟','家园','帝企鹅日记']
};
type Seed={genre:Genre;title:string};
const comparable=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s·•:：._-]/g,'');
export function catalogueCards(raw:Feed,source:Source,category?:Category,seed?:Seed):Card[]{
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
    if(seed){
      const match=comparable(title),expected=comparable(seed.title);
      if(!match.startsWith(expected)||/解说|花絮|预告|特辑|幕后|宣传片|速看/.test(title))continue;
      if(!genres.includes(seed.genre))genres.push(seed.genre);
    }
    // General movie categories can lack genre tags. They are still valid on the unfiltered home page.
    if(!genres.length&&(category||seed||!/电影|影片|片$|movie|film/i.test(type)))continue;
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
function cardsForSession(rows:Card[],source:Source,session:string){
  const byId=new Map(rows.map(r=>[r.vod_id,r.genres]));
  return parseFilms({list:rows},source,session).map(f=>({...f,genres:byId.get(f.id)}));
}

// Never put session tickets or playback URLs into the shared index. Read the
// latest catalogue, then try movie categories if the first page is mostly TV.
async function homeFeed(source:Source,session:string,signal:AbortSignal,offset:number){
  const day=Math.floor((Date.now()+28800000)/86400000);
  const rows=await cached(source.id+':home:v1',async()=>{
    const read=async(category?:Category)=>{
      const params:Record<string,string>={ac:'videolist',pg:'1'};
      if(category)params.t=category.id;
      const page=await feed(source,signal,params);
      return catalogueCards(page,source,category);
    };
    const first=await read().catch(()=>[] as Card[]);
    if(first.length>=12||signal.aborted)return first;
    const list=await cached(source.id+':classes',async()=>categories(await feed(source,signal,{ac:'list',pg:'1'})),86400000).catch(()=>[]);
    const choices=rotate(list.filter(c=>filmGenres(c.name).length||/电影|片$|movie|film/i.test(c.name)),day+offset*2);
    const extra=await Promise.all(choices.slice(0,2).map(c=>read(c).catch(()=>[] as Card[])));
    const unique=new Map<string,Card>();
    for(const item of interleave([first,...extra]))if(!unique.has(item.vod_id))unique.set(item.vod_id,item);
    return [...unique.values()].slice(0,24);
  },20*60000,15000);
  return shuffled(cardsForSession(rows,source,session));
}
async function fromProvider(source:Source,session:string,signal:AbortSignal,genres:Genre[],offset:number){
  const list=await cached(source.id+':classes',async()=>categories(await feed(source,signal,{ac:'list',pg:'1'})),86400000).catch(()=>[]);
  const day=Math.floor((Date.now()+28800000)/86400000);
  type Lane={category?:Category;seed?:Seed;pg:number};
  const targets:Lane[]=[];
  for(const genre of genres){
    const category=list.find(c=>filmGenres(c.name).includes(genre));
    const sparse=genre==='经典'||genre==='奇幻'||genre==='冒险';
    if(category)targets.push({category,pg:[1,4+day%4,12+day%7][offset]});
    if(!category||sparse){
      // At most two known titles per source on a single sparse interest.
      const pool=searches[genre],start=offset*2;
      const count=genres.length===1&&!category?2:1;
      for(const title of pool.slice(start,start+count))targets.push({seed:{genre,title},pg:1});
    }
  }
  const sections=await Promise.all(targets.slice(0,4).map(async ({category,seed,pg})=>{
    const params:Record<string,string>={ac:'videolist',pg:String(pg)};
    if(category)params.t=category.id;
    if(seed)params.wd=seed.title;
    const key=source.id+':movies:'+(category?.id||seed?.genre+':'+seed?.title)+':'+pg;
    const rows=await cached(key,async()=>{
      const page=catalogueCards(await feed(source,signal,params),source,category,seed);
      if(page.length||pg===1||signal.aborted)return page;
      return catalogueCards(await feed(source,signal,{...params,pg:'1'}),source,category);
    },12*3600000);
    return rotate(cardsForSession(rows,source,session),day+offset*7);
  }).map(task=>task.catch(()=>[] as Film[])));
  return interleave(sections);
}
function interleave<T>(groups:T[][]){
  const all:T[]=[];
  for(let i=0;i<Math.max(0,...groups.map(row=>row.length));i++)
    for(const group of groups)if(group[i])all.push(group[i]);
  return all;
}
export async function discover(session:string,genres:Genre[],requestSignal:AbortSignal){
  const sources=await catalog(),all=active(sources);
  const signal=AbortSignal.any([requestSignal,AbortSignal.timeout(4600)]);
  const collections=()=>interleave(all.filter(s=>s.kind==='collection').map(s=>builtins(s,session,'',undefined,true)));
  const ranked=await prioritized(publicSources(sources));
  const providers=ranked.filter(s=>s.kind==='cms').slice(0,6).map(s=>all.find(rule=>rule.id===s.id)!);
  if(!genres.length){
    const direct=all.filter(s=>s.kind==='film').flatMap(s=>builtins(s,session,'',undefined,true));
    for(let start=0;start<providers.length&&!signal.aborted;start+=3){
      const batchSignal=providers.length>3?AbortSignal.any([signal,AbortSignal.timeout(2200)]):signal;
      const groups=await Promise.all(providers.slice(start,start+3).map((s,i)=>homeFeed(s,session,batchSignal,start+i).catch(()=>[] as Film[])));
      const films=selectFilms(interleave(shuffled(groups)),[]);
      if(films.length)return selectFilms([...films,...direct],[]);
    }
    const films=selectFilms(shuffled(direct),[]);
    return films.length?films:selectFilms(shuffled(collections()),[]);
  }
  const results=await Promise.all(providers.slice(0,3).map((source,i)=>fromProvider(source,session,signal,genres,i).catch(()=>[])));
  return selectFilms(interleave([...results,collections()]),genres);
}
