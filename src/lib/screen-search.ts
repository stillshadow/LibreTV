import {collections,makeId,type Source} from './screen-catalog';
import {cleanTitle,episodeKey,filmKey,type Episode,type Film,type Line} from './screen';
import {isAdultContent,isRelevant} from './cms-parser';
import {mediaURL,issue,upstream,textBody} from './screen-network';
import {movies,extraMovies,openFilmLines,classics,classicLines,sky,skyLines} from './screen-open';
import {filmGenres} from './screen-taste';

const text=(v:unknown,max=120)=>String(v??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
export const validID=(id:string)=>/^[a-zA-Z0-9_-]{1,90}$/.test(id);
const cover=(raw:string,session:string,base?:string)=>{
  const url=mediaURL(raw,base);
  return url?'/api/media?t='+issue(session,url,'poster'):undefined;
};
function playable(url:string){
  return !!mediaURL(url)&&!/(?:\/share\/|\.(?:html?|php|aspx)(?:$|\?))/i.test(url);
}
export function extractLines(links:string,names:string,source:Source,session:string,preview=false):Line[]{
  const lines:Line[]=[],seen=new Set<string>();
  const labels=names.split('$$$');
  let remaining=3000;
  for(const [index,group] of links.split('$$$',32).entries()){
    if(preview&&lines.length>=3)break;
    const used=new Set<string>(),episodes:Episode[]=[],urls:string[]=[];
    for(const [i,row] of group.split('#',1200).entries()){
      if(preview&&episodes.length)break;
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
export function builtins(source:Source,session:string,q:string,id?:string,metadataOnly=false):Film[]{
  if(source.kind==='film'){
    const title=source.name,type='电影',year='';
    if(q&&!cleanTitle(title).includes(cleanTitle(q))||id&&id!==source.id)return [];
    return [{title,type,year,key:filmKey(title,year,type),id:source.id,source:source.id,
      ...(metadataOnly?{}:{lines:extractLines('正片$'+source.url,'直连',source,session)})}];
  }
  const titles=source.id===collections[1].id?classics.map(m=>({...m,image:m.poster||m.id+'.jpg',links:()=>classicLines(m)})):
    source.id===collections[2].id?sky.map(m=>({...m,type:'纪录短片',tags:'天文 纪实',image:m.id+'.jpg',links:()=>skyLines(m.code)})):
    (source.id===collections[0].id?extraMovies:movies).map(m=>({...m,image:m.id+(m.id==='dweebs'?'.jpg':'.webp'),
      credit:'© Blender Foundation',links:()=>openFilmLines(m)}));
  return titles.flatMap(movie=>{
    if(id&&id!==movie.id||q&&!cleanTitle(movie.title+movie.alias+movie.type+(movie.tags||'')).includes(cleanTitle(q)))return [];
    const {title,year,type}=movie,genres=filmGenres(type,year,movie.tags);
    const choices=metadataOnly?[]:movie.links();
    return [{title,type,year,key:filmKey(title,year,type),source:source.id,id:movie.id,genres,credit:movie.credit,
      summary:movie.summary+' · '+movie.alias,poster:'/stills/'+movie.image,
      ...(metadataOnly?{}:{lines:extractLines(choices.map(c=>'正片$'+c[1]).join('$$$'),choices.map(c=>c[0]).join('$$$'),source,session)})}];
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
    const preview=!id&&(films.length>=5||links.length>30000);
    const lines=links&&links.length<=320000?
      extractLines(links,String(row.vod_play_from||''),source,session,preview):[];
    films.push({title,type,year,key:filmKey(title,year,type),id:vod,source:source.id,
      summary:text(row.vod_content,260),poster:cover(text(row.vod_pic,1600),session,source.url),
      updated:text(row.vod_remarks,24),...(lines.length?(preview?{preview:lines}:{lines}):{})});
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
