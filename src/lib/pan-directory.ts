import {rankConfig,rankStatus} from './pan-rank';
import {assist,clean,modelObject} from './pan-ai';
import {wrap,unwrap} from './pan-seal';
import {PanUpstreamError} from './pan-upstream';
import {videoName,type PanFile} from './pan-model';
import type {DirectoryAdvice} from './pan-suggestions';

type Item={name:string;folder:string;size:string};
type Proof={item:Item;revision:string;expires:number};
const invalid=()=>new PanUpstreamError('请重新打开分享后再试。');

// Only decorate the result of a server-verified share listing. Private library
// searches, watch history, downloaded files and arbitrary client data are excluded.
export async function annotateListing<T>(account:string,result:T):Promise<T>{
  const listing=result as {phase?:string;items?:PanFile[];pages?:{items:PanFile[]}[]};
  if(listing?.phase!=='choose'||!Array.isArray(listing.items))return result;
  const status=await rankStatus().catch(()=>null);
  if(!status?.enabled||!status.organize)return result;
  const expires=Date.now()+30*60000,revision=status.revision;
  const decorate=(files:PanFile[])=>files.map(file=>{
    if(file.folder||!videoName(file.name))return file;
    const name=clean(file.name,76);
    if(!name)return file;
    const folder=clean(file.path.split('/').at(-2)||'',24);
    const size=file.size<=0?'?':file.size<134217728?'<128MiB':Math.round(file.size/268435456)/4+'GiB';
    const proof:Proof={item:{name,folder,size},revision,expires};
    return {...file,analysis:wrap('directory:'+account,proof)};
  });
  try{
    return {...result,items:decorate(listing.items),
      ...(listing.pages?{pages:listing.pages.map(p=>({...p,items:decorate(p.items)}))}:{})};
  }catch{return result}
}
export function parseDirectory(json:unknown,length:number):DirectoryAdvice{
  const obj=modelObject(json);
  const index=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<length;
  const list=(value:unknown)=>{
    if(value===undefined)return [];
    if(!Array.isArray(value)||value.length>length||!value.every(index))throw Error();
    return [...new Set(value)];
  };
  const extras=list(obj.extras),series=list(obj.series),movies=list(obj.movies);
  if(series.some(i=>movies.includes(i)||extras.includes(i))||movies.some(i=>extras.includes(i)))throw Error();
  const pick=(value:unknown)=>{if(value==null)return;if(!index(value)||extras.includes(value))throw Error();return value};
  const main=pick(obj.main),light=pick(obj.light);
  if(main===undefined&&light===undefined&&!extras.length&&!series.length&&!movies.length)throw Error();
  return {main,light,extras,series,movies};
}
export async function organize(account:string,tokens:unknown,automatic:boolean){
  if(!Array.isArray(tokens)||tokens.length<2||tokens.length>20||new Set(tokens).size!==tokens.length)throw invalid();
  let proofs:Proof[];
  try{
    proofs=tokens.map(token=>{
      if(typeof token!=='string'||token.length>900)throw invalid();
      return unwrap<Proof>('directory:'+account,token);
    });
  }catch{throw invalid()}
  const revision=proofs[0].revision;
  if(proofs.some(p=>p.revision!==revision||p.expires<=Date.now()))throw invalid();
  const {config,key,organize:enabled}=await rankConfig(revision);
  if(!enabled)throw invalid();
  return assist({account,key,config,automatic,kind:'directory',payload:{files:proofs.map(p=>p.item)},
    prompt:'判断同一影视分享内视频的角色。返回 {"main":0,"light":1,"extras":[2],"series":[],"movies":[0,1]}。main 选正片原画质量较好的一版，light 选同一正片较流畅版本，优先 1080p H.264，剧集合集不选主片。extras 是预告、样片、花絮，series 是剧集，movies 是电影正片。只给确定的下标，各分类互斥，没把握的字段省略。不要把声道、年份、分辨率或电影续作当集数。',
    parse:json=>parseDirectory(json,proofs.length)});
}
