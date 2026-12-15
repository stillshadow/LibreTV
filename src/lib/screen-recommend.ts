import {assist,clean,modelObject} from './pan-ai';
import {cinemaStatus,rankConfig} from './pan-rank';
import {unwrap,wrap} from './pan-seal';
import type {Film} from './screen';
import type {Genre,PickReason,Discovery} from './screen-taste';

type Ticket={revision:string;expires:number;genres:Genre[];movies:{title:string;year:string;genres:Genre[]}[]};
const context=(session:string,member:string)=>'screen-picks:v1:'+session+':'+member;
const unsafe=/(?:https?:|www\.|\.com\b|\.cn\b|链接|网盘|提取码|加入群|加群|下载|微信|公众号|私信|扫码|sk-|[<>@\/\\])/i;

export function parsePicks(value:unknown,count:number):PickReason[]{
  const picks=modelObject(value).picks;
  if(!Array.isArray(picks))throw Error();
  const used=new Set<number>(),result:PickReason[]=[];
  for(const row of picks.slice(0,12)){
    const {id,reason}=row||{};
    if(!Number.isInteger(id)||id<0||id>=count||used.has(id)||typeof reason!=='string'||
      !reason.trim()||reason.length>60||unsafe.test(reason)||clean(reason)!==reason.normalize('NFKC').trim())continue;
    used.add(id);result.push({id,reason:reason.trim()});
  }
  if(!result.length)throw Error();
  return result;
}
async function run(ticket:Ticket,cachedOnly:boolean){
  const {config,key,cinema}=await rankConfig(ticket.revision);
  if(!cinema)throw Error();
  const {genres,movies}=ticket;
  // Members choosing exactly the same interests with the same candidate pool
  // share one result. No identifiers, personal records or source data go out.
  return assist({config,key,account:'screen-picks-v1',kind:'cinema',automatic:false,cachedOnly,
    payload:{genres,movies},prompt:'你是电影策展人。根据 genres 的偏好，仅从 movies 中选出最合适的 12 部，不足则少选。优先兼顾多种偏好，兼顾风格和年代多样性，不按上新时间排序。返回 {"picks":[{"id":0,"reason":"一句无剧透的推荐理由"}]}。id 是不重复的 movies 数组下标。每条理由用自然中文，结合偏好写出这部电影的独特看点，限 32 字，不编造剧情、奖项或画质。',
    parse:data=>parsePicks(data,movies.length)});
}
export async function preparePicks(session:string,member:string,genres:Genre[],films:Film[]):Promise<Discovery>{
  const base={films};
  if(!genres.length||!films.length)return base;
  const status=await cinemaStatus().catch(()=>null);
  if(!status?.enabled)return base;
  const movies=films.slice(0,30).map(f=>({
    title:clean(f.title,52).replace(unsafe,'').slice(0,52),year:/^\d{4}$/.test(f.year)?f.year:'',
    genres:(f.genres||[]).slice(0,4)
  }));
  const ticket:Ticket={revision:status.revision,expires:Date.now()+5*60000,genres,movies};
  // Restoring a member's preferences and paging never spend a request.
  const picks=await run(ticket,true).catch(()=>null);
  if(picks)return {films,picks};
  if(status.used>=status.limit)return {films,limited:true};
  const token=wrap(context(session,member),ticket);
  return token.length<=14500?{films,ticket:token}:base;
}
export async function curate(session:string,member:string,token:unknown){
  if(typeof token!=='string'||token.length>14500||!/^[A-Za-z0-9_-]+$/.test(token))throw Error();
  const ticket=unwrap<Ticket>(context(session,member),token);
  if(!(ticket.expires>Date.now()))throw Error();
  return run(ticket,false);
}
