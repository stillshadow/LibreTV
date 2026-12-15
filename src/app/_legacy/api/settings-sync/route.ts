import { NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { guardRequest } from '@/lib/api-guard';
import { parseSettings } from '@/lib/settings-sync-model';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
interface Statement {
  bind(...values: (string|number)[]): Statement;
  run(): Promise<unknown>;
  first<T>(): Promise<T|null>;
}
interface Database {
  prepare(sql:string):Statement;
  batch(statements:Statement[]):Promise<{results?:unknown[];meta?:{changes?:number}}[]>;
}
const schema = 'CREATE TABLE IF NOT EXISTS settings_sync (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, value TEXT NOT NULL)';
interface Row {revision:number;value:string}
const json = (body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(req:Request) {
  const denied=guardRequest(req);
  if(denied){denied.headers.set('Cache-Control','private, no-store');return denied}
  if(!req.headers.get('content-type')?.startsWith('application/json') ||
      req.headers.get('sec-fetch-site')==='cross-site')return json({error:'Invalid request'},403);
  let db:Database|undefined;
  try {
    const {env}=await getCloudflareContext({async:true});
    db=(env as unknown as {HISTORY_DB?:Database}).HISTORY_DB;
  } catch { /* non-Cloudflare deployment */ }
  if(!db)return json({enabled:false});
  let body:Record<string,unknown>;
  try{
    if(Number(req.headers.get('content-length')||0)>900000)return json({error:'Too large'},413);
    const raw=await req.text();
    if(new TextEncoder().encode(raw).length>900000)return json({error:'Too large'},413);
    body=JSON.parse(raw);
    if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'Invalid request'},400);
  }catch{return json({error:'Invalid request'},400)}
  try{
    await db.prepare(schema).run();
    const read=db.prepare('SELECT revision,value FROM settings_sync WHERE id=1');
    let row:Row|null;
    let accepted=true;
    if(body.action==='read'){
      row=await read.first<Row>();
    }else if(body.action==='write'){
      const revision=body.revision;
      const value=parseSettings(body.value);
      if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0||!value)return json({error:'Invalid settings'},400);
      // CAS: revision=0 只允许新建，已有数据必须匹配版本。batch 内取得一致结果。
      const write=revision===0
        ? db.prepare('INSERT OR IGNORE INTO settings_sync(id,revision,value) VALUES(1,1,?)').bind(JSON.stringify(value))
        : db.prepare('UPDATE settings_sync SET revision=revision+1,value=? WHERE id=1 AND revision=?').bind(JSON.stringify(value),revision);
      const results=await db.batch([write,read]);
      accepted=results[0].meta?.changes===1;
      row=(results[1].results?.[0] as Row|undefined)??null;
    }else return json({error:'Invalid action'},400);
    return json({enabled:true,accepted,revision:row?.revision??0,value:row?JSON.parse(row.value):null});
  }catch{return json({error:'Settings sync temporarily unavailable'},503)}
}
