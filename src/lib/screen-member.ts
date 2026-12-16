import crypto from 'node:crypto';
import {NextResponse} from 'next/server';
import {SESSION_COOKIE} from './auth';
import {database,readAccess,verified} from './private-access';
import {wrap,unwrap} from './pan-seal';
import {filmKey,saved,type Entry,type Member,type Progress,type Setting} from './screen';

import {tastes} from './screen-taste';

const profileCookie='yingge_profile';
export function json(data:unknown,status=200){
  return NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
export async function siteSession(req:Request){
  if(!verified(req,await readAccess()))return '';
  const token=cookie(req,SESSION_COOKIE);
  return crypto.createHash('sha256').update(token).digest('hex');
}
function cookie(req:Request,name:string){
  const parts=(req.headers.get('cookie')||'').split(';').map(v=>v.trim());
  return parts.find(v=>v.startsWith(name+'='))?.slice(name.length+1)||'';
}
export function sameSite(req:Request){
  const origin=req.headers.get('origin');
  return (!origin||origin===new URL(req.url).origin)&&req.headers.get('sec-fetch-site')!=='cross-site'
    &&req.headers.get('content-type')?.split(';')[0]==='application/json';
}
type Profile={id:string;name:string};
const digest=(key:string)=>crypto.createHmac('sha256',process.env.PROXY_SECRET!).update('profile:'+key).digest('hex');
export function currentMember(req:Request,session:string):Member{
  try{
    const {id,name}=unwrap<Profile>('viewer:'+session,cookie(req,profileCookie));
    if(/^[a-f0-9]{32}$/.test(id))return {id,name,guest:false};
  }catch{/* No member credential for this site login. */}
  return {id:digest(session).slice(0,32),name:'访客',guest:true};
}
const ensureMembers=(db:DB)=>db.prepare('CREATE TABLE IF NOT EXISTS yingge_members (id TEXT PRIMARY KEY,proof TEXT UNIQUE NOT NULL,name TEXT NOT NULL)').run();
export async function memberAction(req:Request,session:string,member:Member|null,input:Record<string,unknown>){
  const name=typeof input.name==='string'?input.name.trim().normalize('NFC'):'';
  if(input.op!=='use'||!name||name.length>20||/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(name))
    return json({error:'请输入 1 至 20 个字符的用户名'},400);
  const db=await database();
  await ensureMembers(db);
  // Old releases allowed duplicate nicknames. Never pick one of those histories at random.
  const find=()=>db.prepare('SELECT id,name FROM yingge_members WHERE name=? LIMIT 2').bind(name).all<Profile>();
  let matches=(await find()).results;
  if(!matches.length){
    const id=crypto.randomBytes(16).toString('hex');
    // The existing unique proof column serializes simultaneous first logins by name.
    const create=db.prepare('INSERT OR IGNORE INTO yingge_members(id,proof,name) VALUES(?,?,?)')
      .bind(id,digest('username:'+name),name);
    if(member?.guest){
      await ensureEntries(db);
      await db.batch([create,db.prepare('UPDATE yingge_entries SET viewer=? WHERE viewer=? AND EXISTS (SELECT 1 FROM yingge_members WHERE id=?)')
        .bind(id,member.id,id)]);
    }else await create.run();
    matches=(await find()).results;
  }
  if(matches.length!==1)return json({error:'旧用户重名，请换一个用户名。原有记录仍保留在原设备的用户下。'},422);
  const res=json({ok:true});
  const secure=process.env.COOKIE_SECURE==='true'||new URL(req.url).protocol==='https:';
  res.cookies.set(profileCookie,wrap('viewer:'+session,matches[0]),{httpOnly:true,secure,path:'/',sameSite:'strict',maxAge:90*86400});
  return res;
}
type DB=Awaited<ReturnType<typeof database>>;
const ensureEntries=(db:DB)=>db.prepare('CREATE TABLE IF NOT EXISTS yingge_entries(viewer TEXT NOT NULL,k TEXT NOT NULL,v TEXT,rev INTEGER NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(viewer,k))').run();
type Row={k:string;v:string|null;rev:number;updated:number};
const entry=(row:Row):Entry=>({key:row.k,value:row.v?JSON.parse(row.v):null,rev:row.rev,updated:row.updated});
const small=(v:unknown,n:number)=>typeof v==='string'&&v.length<=n;
const seconds=(n:number,max:number)=>Number.isFinite(n)&&n>=0&&n<=max;
export function validateEntry(key:string,value:unknown):Entry['value']|undefined{
  if(typeof key!=='string'||key.length>300||!(/^(fav|play|query):.+$/.test(key)||key==='settings'||key==='tastes'))return;
  if(value===null)return null;
  if(key==='tastes'){
    const parsed=typeof value==='string'&&value.length<=32?tastes(value.split(',')):null;
    return parsed?.length?parsed.join(','):undefined;
  }
  if(key.startsWith('query:')){
    if(typeof value==='string'&&value.trim()&&value.length<=80&&key==='query:'+value)return value;
    return;
  }
  if(!value||typeof value!=='object')return;
  if(key==='settings'){
    const {preference,intro,outro,next}=value as Setting;
    if(['auto','smooth','quality'].includes(preference)&&seconds(intro,600)&&seconds(outro,600)&&typeof next==='boolean')return {preference,intro,outro,next};
    return;
  }
  const f=value as Progress;
  if(!small(f.title,120)||!f.title||!small(f.type,30)||!small(f.year,16)||!small(f.source,32)||!small(f.id,90)||
    f.key!==filmKey(f.title,f.year,f.type)||!key.endsWith(':'+f.key))return;
  if(key==='fav:'+f.key)return saved(f);
  const {episode,label,line,time,duration}=f;
  if(key==='play:'+f.key&&small(episode,72)&&small(label,64)&&small(line,32)&&seconds(time,604800)&&seconds(duration,604800))
    return {...saved(f),episode,label,line,time,duration};
}
export async function entries(viewer:string){
  const db=await database();
  const read=()=>db.prepare('SELECT k,v,rev,updated FROM yingge_entries WHERE viewer=? ORDER BY updated DESC LIMIT 1000').bind(viewer).all<Row>();
  let result;
  try{result=await read()}catch(e){
    if(!/no such table: (?:main\.)?yingge_entries\b/.test(String(e)))throw e;
    await ensureEntries(db);result=await read();
  }
  return result.results.map(entry);
}
export async function writeEntry(viewer:string,input:Record<string,unknown>){
  const {rev,key}=input;
  if(typeof key!=='string'||typeof rev!=='number'||!Number.isSafeInteger(rev)||rev<0)return json({error:'记录无效'},400);
  const v=validateEntry(key,input.value);
  if(v===undefined)return json({error:'记录无效'},400);
  const db=await database();
  const now=Date.now(),encoded=v===null?null:JSON.stringify(v);
  // Compare-and-swap is per key. A stale tab cannot overwrite a more recent
  // device's position or resurrect a favourite that was just removed.
  const statement=rev===0?
    db.prepare('INSERT OR IGNORE INTO yingge_entries(viewer,k,v,rev,updated) VALUES(?,?,?,1,?)').bind(viewer,key,encoded,now):
    db.prepare('UPDATE yingge_entries SET v=?,rev=rev+1,updated=? WHERE viewer=? AND k=? AND rev=?').bind(encoded,now,viewer,key,rev);
  if((await statement.run()).meta.changes)return json({entry:{key,value:v,updated:now,rev:rev+1}});
  const row=await db.prepare('SELECT k,v,rev,updated FROM yingge_entries WHERE viewer=? AND k=?').bind(viewer,key).first<Row>();
  return json({entry:row?entry(row):null,error:'另一台设备已更新这条记录'},409);
}
export async function memberCounts(){
  const db=await database();
  await ensureEntries(db);
  return db.prepare("SELECT COUNT(DISTINCT viewer) AS accounts,COUNT(*) AS records FROM yingge_entries WHERE v IS NOT NULL AND k LIKE 'play:%'")
    .first<{accounts:number;records:number}>();
}

export async function watchHistory(before?:{updated:number;row:number}){
  const db=await database();
  await Promise.all([ensureEntries(db),ensureMembers(db)]);
  const page=await db.prepare(`SELECT e.rowid AS row,e.updated,e.v, m.name,substr(e.viewer,1,6) AS guest
    FROM yingge_entries e LEFT JOIN yingge_members m ON m.id=e.viewer
    WHERE e.v IS NOT NULL AND e.k LIKE 'play:%' AND (e.updated,e.rowid)<(?,?)
    ORDER BY e.updated DESC,e.rowid DESC LIMIT 31`)
    .bind(before?.updated??Number.MAX_SAFE_INTEGER,before?.row??Number.MAX_SAFE_INTEGER)
    .all<{row:number;updated:number;v:string;name:string|null;guest:string}>();
  const rows=page.results.slice(0,30);
  const items=rows.flatMap(r=>{
    try{
      const {title,label,time,duration,year}=JSON.parse(r.v) as Progress;
      if(typeof title!=='string'||typeof label!=='string'||!seconds(time,604800)||!seconds(duration,604800))return [];
      return [{name:r.name||'访客 · '+r.guest,title,label,time,duration,year,updated:r.updated}];
    }catch{return []}
  });
  const last=rows.at(-1);
  return {items,next:page.results.length>30&&last?{row:last.row,updated:last.updated}:null};
}
