import {cleanTitle,type Film} from './screen';

// The order also canonicalizes member preferences and the shared AI cache key.
export const genres=['科幻','悬疑','喜剧','爱情','动作','动画','剧情','冒险','奇幻','惊悚','纪录','经典'] as const;
export type Genre=typeof genres[number];
export const tasteLimit=3;
export type PickReason={id:number;reason:string};
export type Discovery={films:Film[];ticket?:string;picks?:PickReason[];limited?:boolean};
export function tastes(value:unknown):Genre[]|null{
  if(!Array.isArray(value)||value.length>tasteLimit)return null;
  const result=genres.filter(item=>value.includes(item));
  return result.length===value.length?result:null;
}
export function savedTastes(value:unknown){
  return typeof value==='string'?tastes(value.split(','))||[]:[];
}
const patterns:Record<Genre,RegExp>={
  科幻:/科幻|科學幻想|赛博朋克|太空歌剧/,悬疑:/悬疑|懸疑|推理|侦探/,喜剧:/喜剧|喜劇|搞笑|喜感/,
  爱情:/爱情|愛情|浪漫|恋爱/,动作:/动作|動作|功夫|武侠|武俠/,动画:/动画|動畫|动漫电影|動漫電影|剧场版/,
  剧情:/剧情|劇情|文艺|传记/,冒险:/冒险|冒險|探险/,奇幻:/奇幻|魔幻|玄幻|神话/,
  惊悚:/惊悚|惊恐|驚悚|恐怖/,纪录:/纪录|紀錄|记录片|纪实/,经典:/经典|經典|老电影/
};
export function filmGenres(type:string,year='',tags=''):Genre[]{
  const label=type+' '+tags;
  return genres.filter(g=>patterns[g].test(label)||g==='经典'&&/^(18|19)\d\d$/.test(year));
}
export function movieType(type:string,remarks=''){
  return !/电视剧|连续剧|剧集|短剧|日剧|韩剧|大陆剧|国产剧|香港剧|台剧|港剧|欧美剧|泰剧|美剧|海外剧|综艺|预告|解说|伦理|写真|福利|情色|成人|直播|预览|音乐MV|动漫(?!电影)|动画剧/i.test(type)
    &&!/更新至|第\s*\d+\s*[集话]|全\s*\d+\s*集|解说|预告|抢先|枪版|TC版/i.test(remarks);
}
// Prefer intersections, then cover each selected interest in turn. Never pad
// sparse genres with unrelated titles. A yearless duplicate is not a new pick.
export function selectFilms(rows:Film[],likes:Genre[],max=30){
  const seen=new Set<string>(),buckets=likes.map(()=>[] as Film[]),others:Film[]=[],strong:Film[]=[];
  for(const f of rows){
    const title=cleanTitle(f.title);
    if(!title||seen.has(title)||!movieType(f.type,(f.updated||'')+' '+f.title))continue;
    const tags=f.genres??filmGenres(f.type,f.year);
    const relevant=likes.filter(g=>tags.includes(g));
    if(likes.length&&!relevant.length)continue;
    seen.add(title);
    if(relevant.length>1)strong.push(f);
    if(relevant.length)for(const g of relevant)buckets[likes.indexOf(g)].push(f);
    else others.push(f);
  }
  const results=new Set<Film>(strong.slice(0,3));
  if(!likes.length)return others.slice(0,max);
  for(let i=0;i<rows.length&&results.size<max;i++)for(const bucket of buckets){
    if(bucket[i])results.add(bucket[i]);
  }
  return [...results].slice(0,max);
}
export function orderedFilms(films:Film[],picks:PickReason[]=[]){
  const order=new Map(picks.map(p=>[p.id,p.reason]));
  return [...order.keys(),...films.map((_,id)=>id).filter(id=>!order.has(id))]
    .filter(id=>!!films[id]).map(id=>({film:films[id],reason:order.get(id)}));
}
