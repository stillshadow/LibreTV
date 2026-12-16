import crypto from 'node:crypto';
import {database} from './private-access';
import {wrap,unwrap} from './pan-seal';
import type {PanShare} from './pan-model';
import {PanUpstreamError} from './pan-upstream';

import {assist,clean,lastCinemaRequest,modelObject,today,type RankSettings as Settings} from './pan-ai';
import type {SearchAdvice} from './pan-suggestions';

type Ticket={revision:string;expires:number;query:string;titles:string[];automatic?:boolean};
type Options={key:string;automatic:boolean;organize:boolean;cinema?:boolean};
const initial:Settings={revision:'initial',secret:'',cap:20,day:'',used:0};
const keyContext='yingge:deepseek:settings:v1:';
const schema='CREATE TABLE IF NOT EXISTS yingge_ai (id INTEGER PRIMARY KEY CHECK(id=1),revision TEXT NOT NULL,secret TEXT NOT NULL,cap INTEGER NOT NULL,day TEXT NOT NULL,used INTEGER NOT NULL)';
async function settings(){
  const db=await database();
  try{return await db.prepare('SELECT revision,secret,cap,day,used FROM yingge_ai WHERE id=1').first<Settings>()||initial}
  catch(error){
    if(/no such table: (?:main\.)?yingge_ai\b/i.test(String(error)))return initial;
    throw error;
  }
}
function options(row:Settings):Options{
  const value=row.secret?unwrap<string|Options>(keyContext+row.revision,row.secret):'';
  return typeof value==='string'?{key:value,automatic:false,organize:false}:value;
}
export async function rankConfig(revision:string){
  const row=await settings();
  if(!row.secret||row.revision!==revision)throw new PanUpstreamError('智能辅助设置已过期，请刷新。');
  return {config:row,...options(row)};
}
export async function rankStatus(){
  const row=await settings();
  const {automatic,organize}=options(row);
  return {revision:row.revision,enabled:!!row.secret,automatic,organize,limit:row.cap,used:row.day===today()?row.used:0};
}
// Legacy search/directory keys stay dormant until a signed, explicit opt-in.
export async function cinemaStatus(diagnostics=false){
  const row=await settings();
  const configured=!!row.secret,cinema=configured&&options(row).cinema===true;
  const lastRequest=diagnostics&&cinema?await lastCinemaRequest(row.revision).catch(()=>undefined):undefined;
  return {revision:row.revision,configured,cinema,enabled:cinema,limit:row.cap,used:row.day===today()?row.used:0,
    ...(lastRequest?{lastRequest}:{})};
}
export function validRankChange(input:Record<string,unknown>){
  return typeof input.aiRevision==='string'&&/^(initial|[a-f0-9]{32})$/.test(input.aiRevision)&&
    typeof input.key==='string'&&(/^(?:sk-)?[a-zA-Z0-9_-]{16,240}$/.test(input.key)||input.key==='')&&
    typeof input.limit==='number'&&Number.isInteger(input.limit)&&input.limit>=1&&input.limit<=500&&
    (input.cinema===undefined||typeof input.cinema==='boolean'&&(!input.remove||!input.cinema))&&
    (input.automatic===undefined||typeof input.automatic==='boolean')&&
    (input.organize===undefined||typeof input.organize==='boolean')&&
    typeof input.remove==='boolean'&&(!input.remove||input.key==='');
}
// Independent compare-and-swap. Rotating the AI key must not invalidate
// site sessions, change the daily counter or let a signed request be replayed.
export async function configureRank(input:{aiRevision:string;key:string;limit:number;remove:boolean;automatic?:boolean;organize?:boolean;cinema?:boolean}){
  if(!validRankChange(input))return false;
  const previous=await settings();
  if(previous.revision!==input.aiRevision)return false;
  const prior:Options=input.remove?{key:'',automatic:false,organize:false}:options(previous);
  const key=input.remove?'':input.key||prior.key;
  const automatic=input.automatic??prior.automatic,organize=input.organize??prior.organize;
  if(!key&&!input.remove)return false;
  const cinema=input.cinema??prior.cinema;
  const revision=crypto.randomBytes(16).toString('hex'),secret=key?wrap(keyContext+revision,{key,automatic,organize,cinema}):'';
  const db=await database();
  await db.prepare(schema).run();
  const statement=input.aiRevision==='initial'?
    db.prepare("INSERT OR IGNORE INTO yingge_ai (id,revision,secret,cap,day,used) VALUES (1,?,?,?,'',0)").bind(revision,secret,input.limit):
    db.prepare('UPDATE yingge_ai SET revision=?,secret=?,cap=? WHERE id=1 AND revision=?').bind(revision,secret,input.limit,input.aiRevision);
  return (await statement.run()).meta.changes===1;
}
export function rankTicket(account:string,query:string,items:PanShare[],status:Awaited<ReturnType<typeof rankStatus>>|null,firstPage=true){
  if(!status?.enabled||!clean(query))return {};
  // No unverified client titles, share passwords or links in the model prompt.
  const automatic=firstPage&&status.automatic&&items.length!==1;
  const ticket:Ticket={revision:status.revision,expires:Date.now()+5*60_000,query:clean(query),
    titles:items.slice(0,30).map(s=>clean(s.title)),automatic};
  return {ticket:wrap('rank:'+account,ticket),automatic,rankLimited:status.used>=status.limit};
}
function indexes(order:unknown,length:number){
  if(!Array.isArray(order)||(!order.length&&length>0)||order.length>length||new Set(order).size!==order.length||
     order.some(i=>!Number.isInteger(i)||i<0||i>=length))throw Error();
  return order as number[];
}
export function parseOrder(data:unknown,length:number){
  return indexes(modelObject(data).order,length);
}
function advice(data:unknown,ticket:Ticket):SearchAdvice{
  const obj=modelObject(data),order=indexes(obj.order,ticket.titles.length);
  const aliases=Array.isArray(obj.aliases)?Array.from(new Set(obj.aliases
    .filter((s):s is string=>typeof s==='string'&&s.length<=48&&clean(s)===s&&s!==ticket.query&&
      !/(?:www|\.com\b|\.cn\b|百度网盘|链接|加群|搜索|下载|关注|微信|提取码)/i.test(s)&&
      /^[\p{L}\p{N}][\p{L}\p{N} ·.:'’!！?？&()（）-]*$/u.test(s)))).slice(0,3):[];
  if(!order.length&&!aliases.length)throw Error();
  const light=typeof obj.light==='number'&&order.includes(obj.light)?obj.light:null;
  return {order,...(aliases.length?{aliases}:{}),...(light!==null?{light}:{})};
}
export async function refine(account:string,token:unknown,automatic=false){
  const invalid=new PanUpstreamError('本次搜索已过期，请重新搜索。');
  if(typeof token!=='string'||token.length>14000)throw invalid;
  let ticket:Ticket;
  try{ticket=unwrap('rank:'+account,token)}catch{throw invalid}
  if(ticket.expires<=Date.now()||automatic&&!ticket.automatic)throw invalid;
  const {config,key,automatic:enabled}=await rankConfig(ticket.revision);
  if(automatic&&!enabled)throw invalid;
  return assist({config,key,account,kind:'search',automatic,payload:{query:ticket.query,titles:ticket.titles},
    prompt:'按片名、别名、年份、季数、完整度排序，排除无关、诱导下载、解说和非影视资源。返回 {"order":[0,2],"aliases":["别名"],"light":2}。order 为匹配标题下标，不重复。无候选时给空数组。aliases 为同一作品可靠的原名、译名或带年份的搜索词，最多 3 个，没把握则留空。light 选匹配且更流畅的正片版本下标，倾向 1080p H.264，证据不足省略。',
    parse:json=>advice(json,ticket)});
}
