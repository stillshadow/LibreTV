import {makeId,type Source} from './screen-catalog';
import {cleanTitle,episodeKey,filmKey,type Episode,type Film,type Line} from './screen';
import {isAdultContent,isRelevant} from './cms-parser';
import {mediaURL,issue,upstream,textBody} from './screen-network';

const movies=[
  {id:'bunny',title:'大雄兔',alias:'Big Buck Bunny 大兔子 兔子 桃子',type:'动画',year:'2008',
   path:'c/c0/Big_Buck_Bunny_4K.webm',alt:'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'},
  {id:'steel',title:'钢铁之泪',alias:'Tears of Steel',type:'科幻片',year:'2012',
   path:'1/10/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm',alt:'https://test-streams.mux.dev/tos_ismc/main.m3u8'},
  {id:'dream',title:'大象之梦',alias:'Elephants Dream',type:'动画',year:'2006',
   path:'2/28/Elephants_Dream_%282006%29_1080p24.webm',alt:''}
];
const artwork={
  bunny:'92/96/9296b1255fff3ef0e25da43f70616349_m.webp',
  steel:'3c/83/3c833d978e7de4b58eaa1a12be541664_m.webp',
  dream:'04/77/0477dfea1d88a94ba1a75f99f433b8f6_m.webp'
};
const text=(v:unknown,max=120)=>String(v??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
export const validID=(id:string)=>/^[a-zA-Z0-9_-]{1,90}$/.test(id);
const cover=(raw:string,session:string,base?:string)=>{
  const url=mediaURL(raw,base);
  return url?'/api/media?t='+issue(session,url,'poster'):undefined;
};
function playable(url:string){
  return !!mediaURL(url)&&!/(?:\/share\/|\.(?:html?|php|aspx)(?:$|\?))/i.test(url);
}
export function extractLines(links:string,names:string,source:Source,session:string):Line[]{
  const lines:Line[]=[],seen=new Set<string>();
  const labels=names.split('$$$');
  let remaining=3000;
  for(const [index,group] of links.split('$$$',32).entries()){
    const used=new Set<string>(),episodes:Episode[]=[],urls:string[]=[];
    for(const [i,row] of group.split('#',1200).entries()){
      const sep=row.indexOf('$');
      const name=text(sep<0?'':row.slice(0,sep),64)||(!group.includes('#')?'正片':'第'+(i+1)+'集');
      const url=row.slice(sep+1).trim();
      if(!playable(url)||!remaining)continue;
      const key=episodeKey(name);
      if(!key||used.has(key))continue;
      used.add(key);urls.push(url);remaining--;
      episodes.push({key,name,ticket:issue(session,url),hls:/\.m3u8\b/i.test(url),webm:/\.webm\b/i.test(url)});
    }
    if(!episodes.length)continue;
    const fingerprint=makeId(JSON.stringify(urls));
    if(seen.has(fingerprint))continue;
    seen.add(fingerprint);
    const label=text(labels[index],40).replace(/https?:\/\/\S+/ig,'')||'线路 '+(index+1);
    lines.push({source:source.name,key:makeId(source.id+':'+index+':'+label),name:label,episodes});
  }
  return lines;
}
function builtins(source:Source,session:string,q:string,id?:string):Film[]{
  if(source.kind==='film'){
    const title=source.name,type='电影',year='';
    if(q&&!cleanTitle(title).includes(cleanTitle(q))||id&&id!==source.id)return [];
    return [{title,type,year,key:filmKey(title,year,type),id:source.id,source:source.id,
      lines:extractLines('正片$'+source.url,'直连',source,session)}];
  }
  return movies.flatMap(movie=>{
    if(id&&id!==movie.id||q&&!cleanTitle(movie.title+movie.alias).includes(cleanTitle(q)))return [];
    const {title,year,type,path,alt}=movie;
    const host='https://upload.wikimedia.org/wikipedia/commons/';
    const urls=[host+path,host+'transcoded/'+path+'/'+path.split('/').at(-1)+'.1080p.vp9.webm',alt].filter(Boolean);
    return [{title,type,year,key:filmKey(title,year,type),source:source.id,id:movie.id,
      summary:movie.alias.split(' 大兔子')[0]+' · © Blender Foundation · CC BY，详见影片署名。',
      poster:cover('https://studio.blender.org/files/public/thumbnail/'+artwork[movie.id as keyof typeof artwork],session),
      lines:extractLines(urls.map(url=>'正片$'+url).join('$$$'),'开放电影原版$$$兼容版$$$自适应 HLS',source,session)}];
  });
}
export function parseFilms(raw:unknown,source:Source,session:string,query='',id?:string):Film[]{
  const list=(raw as {list?:Record<string,unknown>[]})?.list;
  if(!Array.isArray(list))return [];
  const films:Film[]=[];
  for(const row of list.slice(0,48)){
    if(!row)continue;
    const title=text(row.vod_name),type=text(row.type_name,30),vod=text(row.vod_id,90);
    const year=text(row.vod_year,16).match(/\d{4}/)?.[0]||'';
    if(!validID(vod)||!cleanTitle(title)||isAdultContent(type)||id&&id!==vod||
      query&&!isRelevant(title,query)&&!cleanTitle(title).includes(cleanTitle(query)))continue;
    const links=String(row.vod_play_url||'');
    const lines=links&&(id||films.length<5)&&links.length<=320000?
      extractLines(links,String(row.vod_play_from||''),source,session):[];
    films.push({title,type,year,key:filmKey(title,year,type),id:vod,source:source.id,
      summary:text(row.vod_content,260),poster:cover(text(row.vod_pic,1600),session,source.url),
      updated:text(row.vod_remarks,24),lines:lines.length?lines:undefined});
    if(id||films.length>=24)break;
  }
  return films;
}
export async function fetchFilms(source:Source,session:string,signal:AbortSignal,query='',id?:string):Promise<Film[]>{
  if(source.kind!=='cms')return builtins(source,session,query,id);
  const api=new URL(source.url);
  api.searchParams.set('ac','videolist');
  if(id){
    if(!validID(id))throw Error('无效编号');
    api.searchParams.set('ids',id);
  }else{
    if(query)api.searchParams.set('wd',query);
    api.searchParams.set('pg','1');
  }
  const read=async()=>{
    const {res}=await upstream(api.href,signal);
    return parseFilms(JSON.parse(await textBody(res,4*1024*1024)),source,session,query,id);
  };
  try{
    const results=await read();
    if(results.length||!query||id)return results;
  }catch{if(signal.aborted||id)throw Error('来源不可用')}
  api.searchParams.set('ac','list');
  return read();
}
