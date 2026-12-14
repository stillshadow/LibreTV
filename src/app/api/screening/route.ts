import { NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { guardRequest } from '@/lib/api-guard';
import { initialProgramme, published, validateProgramme } from '@/lib/screening';

export const runtime='nodejs';
export const dynamic='force-dynamic';
interface Statement{
  bind(...args:(number|string)[]):Statement;
  run():Promise<{meta:{changes:number}}>;
  first():Promise<{revision:number;films:string}|null>;
}
type Db={prepare:(query:string)=>Statement};
async function database(){
  const {env}=await getCloudflareContext({async:true});
  const db=(env as unknown as {HISTORY_DB:Db}).HISTORY_DB;
  if(!db)throw Error('No catalogue storage');
  return db;
}
const reply=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{
  'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'
}});
const init='CREATE TABLE IF NOT EXISTS yingge_screening (id INTEGER PRIMARY KEY CHECK (id=1), revision INTEGER NOT NULL, films TEXT NOT NULL)';
export async function GET(req:Request){
  const manage=new URL(req.url).searchParams.get('manage')==='1';
  if(manage){const error=guardRequest(req);if(error)return error}
  try{
    const db=await database();
    await db.prepare(init).run();
    const row=await db.prepare('SELECT revision,films FROM yingge_screening WHERE id=1').first();
    const programme=row?validateProgramme({revision:row.revision,films:JSON.parse(row.films)}):initialProgramme;
    if(!programme)throw Error('Invalid catalogue');
    return reply(manage?programme:published(programme));
  }catch{
    // With no storage available, don't accidentally re-list a hidden item.
    return reply({error:'暂时无法读取片单，请稍后重试'},503);
  }
}
export async function POST(req:Request){
  const error=guardRequest(req);if(error)return error;
  // Browsers cannot forge Sec-Fetch-Site. Require a non-simple request as
  // well, since Next / OpenNext may rewrite the Host to an internal address.
  const site=req.headers.get('sec-fetch-site');
  const sameSite=site?site==='same-origin':req.headers.get('origin')===new URL(req.url).origin;
  if(!sameSite||req.headers.get('x-screening-action')!=='publish'||
    req.headers.get('content-type')?.split(';')[0].trim()!=='application/json')return reply({error:'请在本站管理页保存'},403);
  let data;
  try{
    const text=await req.text();
    if(text.length>60000)return reply({error:'片单过长'},413);
    data=validateProgramme(JSON.parse(text));
  }catch{return reply({error:'片单格式错误'},400)}
  if(!data)return reply({error:'请检查影片标题、公开地址或重复条目'},400);
  try{
    const db=await database();
    await db.prepare(init).run();
    // A compare-and-swap also handles two devices publishing their first edit.
    const changes=data.revision===0?
      await db.prepare('INSERT OR IGNORE INTO yingge_screening(id,revision,films) VALUES(1,1,?)').bind(JSON.stringify(data.films)).run():
      await db.prepare('UPDATE yingge_screening SET revision=revision+1,films=? WHERE id=1 AND revision=?').bind(JSON.stringify(data.films),data.revision).run();
    if(changes.meta.changes!==1)return reply({error:'另一台设备已更新片单，请刷新后重试'},409);
    return reply({...data,revision:data.revision+1});
  }catch{return reply({error:'片单尚未保存，请稍后再试'},503)}
}
