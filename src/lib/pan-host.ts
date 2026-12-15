import crypto from 'node:crypto';
import {SESSION_COOKIE} from './auth';
import {database} from './private-access';
import {CLI_LIBRARY,readableLibraries} from './pan-model';
import {cookie,verifyTransferDirectory,type PanSession} from './pan-server';
import {wrap,unwrap} from './pan-seal';
import {PanUpstreamError} from './pan-upstream';

export const live=(seen:number)=>seen>Date.now()-45000;
export const hostKey=(...values:unknown[])=>{
  if(!process.env.PROXY_SECRET)throw Error();
  return crypto.createHmac('sha256',process.env.PROXY_SECRET).update('yingge:guest:v1:'+JSON.stringify(values)).digest('hex');
};
const nonce=()=>crypto.randomBytes(16).toString('hex');
const fingerprint=()=>process.env.YINGGE_OWNER_FINGERPRINT||'';
type Pair={device:string;folder:string};
type Grant=Pair & {account:string;expires:number;token:string;until:number};
type Host=Pair & {revision:string;epoch:string;account:string;scope:string;issuer:string;
  secret:string;expires:number;seen:number};
export type Guest={id:string;host:Host};
type Change={hostRevision:string;op:'connect'|'disable';link?:string};
const schema=[
  `CREATE TABLE IF NOT EXISTS yingge_host(
    id INTEGER PRIMARY KEY CHECK(id=1),revision TEXT NOT NULL,epoch TEXT NOT NULL,scope TEXT NOT NULL,
    account TEXT NOT NULL,device TEXT NOT NULL,folder TEXT NOT NULL,issuer TEXT NOT NULL,
    secret TEXT NOT NULL,expires INTEGER NOT NULL,seen INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS yingge_guest_jobs(
    job TEXT PRIMARY KEY,epoch TEXT NOT NULL,host TEXT NOT NULL,visitor TEXT NOT NULL,
    ref TEXT NOT NULL,kind TEXT NOT NULL,phase TEXT NOT NULL,created INTEGER NOT NULL,
    expires INTEGER NOT NULL,payload TEXT NOT NULL,
    result TEXT NOT NULL DEFAULT '',file TEXT NOT NULL DEFAULT '')`,
  'CREATE INDEX IF NOT EXISTS yg_guest_queue ON yingge_guest_jobs(epoch,phase,created)',
  'CREATE INDEX IF NOT EXISTS yg_guest_ref ON yingge_guest_jobs(host,ref,created)',
  `CREATE TABLE IF NOT EXISTS yingge_guest_views(
    visitor TEXT NOT NULL,file TEXT NOT NULL,job TEXT NOT NULL,expires INTEGER NOT NULL,
    PRIMARY KEY(visitor,file))`
];
const missing=(error:unknown)=>/no such table: (?:main\.)?yingge_(?:host|runner)\b/i.test(String(error));
async function settings(){
  const db=await database();
  try{return await db.prepare('SELECT * FROM yingge_host WHERE id=1').first<Host>()}
  catch(error){if(missing(error))return null;throw error}
}
async function pair(account:string,scope:string){
  const db=await database();
  try{return await db.prepare('SELECT device,folder FROM yingge_runner WHERE account=? AND scope=?').bind(account,scope).first<Pair>()}
  catch(error){if(missing(error))return null;throw error}
}
const linkContext=(scope:string,revision:string)=>['guest:connect',fingerprint(),scope,revision].join(':');
const tokenContext=(epoch:string)=>'guest:token:'+epoch;
const enabled=(row:Host,scope:string)=>!!row.secret&&row.scope===scope&&row.issuer===fingerprint()&&!!row.issuer;
export const linkedSQL='EXISTS (SELECT 1 FROM yingge_runner r WHERE r.account=h.account AND r.device=h.device AND r.folder=h.folder AND r.scope=h.scope)';

// A signed desktop operation must redeem this envelope against the same settings
// revision and password. It never acts as a browser session or a runner token.
export async function hostLink(current:PanSession,scope:string,revision:unknown){
  if(!fingerprint()||!readableLibraries(current.account.paths).includes(CLI_LIBRARY))return null;
  const existing=await settings();
  if(revision!==(existing?.revision??'initial'))return null;
  const device=await pair(current.account.id,scope);
  if(!device)return null;
  await verifyTransferDirectory(current,device.folder,true);
  return wrap(linkContext(scope,String(revision)),{...device,account:current.account.id,
    token:current.token,expires:current.expires,until:Date.now()+90000});
}

export function validHostChange(input:Change){
  return typeof input.hostRevision==='string'&&/^(initial|[a-f0-9]{32})$/.test(input.hostRevision)&&
    ['connect','disable'].includes(input.op)&&
    (input.op==='connect'?typeof input.link==='string'&&/^[a-zA-Z0-9_-]{80,3600}$/.test(input.link):input.link===undefined);
}
export async function configureHost(input:Change,scope:string){
  if(!validHostChange(input)||!fingerprint())return false;
  const old=await settings(),revision=nonce();
  if((old?.revision??'initial')!==input.hostRevision)return false;
  const db=await database();
  if(input.op==='disable'){
    if(!old)return false;
    const result=await db.prepare("UPDATE yingge_host SET revision=?,epoch=?,secret='',expires=0,seen=0 WHERE id=1 AND revision=?")
      .bind(revision,nonce(),old.revision).run();
    return result.meta.changes===1;
  }
  let grant:Grant;
  try{grant=unwrap<Grant>(linkContext(scope,input.hostRevision),input.link!)}catch{return false}
  if(grant.until<=Date.now()||grant.expires<=Date.now())return false;
  const device=await pair(grant.account,scope);
  if(!device||device.device!==grant.device||device.folder!==grant.folder)return false;
  for(const statement of schema)await db.prepare(statement).run();
  const epoch=nonce(),secret=wrap(tokenContext(epoch),grant.token);
  const args=[revision,epoch,scope,grant.account,grant.device,grant.folder,fingerprint(),secret,grant.expires];
  const statement=old?db.prepare(`UPDATE yingge_host SET revision=?,epoch=?,scope=?,account=?,device=?,folder=?,issuer=?,
      secret=?,expires=?,seen=0 WHERE id=1 AND revision=?`).bind(...args,old.revision):
    db.prepare(`INSERT OR IGNORE INTO yingge_host(id,revision,epoch,scope,account,device,folder,issuer,secret,expires)
      VALUES(1,?,?,?,?,?,?,?,?,?)`).bind(...args);
  return (await statement.run()).meta.changes===1;
}

// Retiring the pairing must not allow a later re-pair of that same computer
// to silently turn guest access back on. Keep playback receipts.
export async function retireHost(scope:string,account?:string){
  if(!fingerprint())return;
  const db=await database();
  try{
    await db.prepare(`UPDATE yingge_host SET revision=?,epoch=?,secret='',expires=0,seen=0
      WHERE scope=? AND secret<>'' AND (? IS NULL OR account=?)`)
      .bind(nonce(),nonce(),scope,account??null,account??null).run();
  }catch(error){if(!missing(error))throw error}
}

export async function hostStatus(scope:string){
  const row=await settings();
  if(!row)return {revision:'initial',enabled:false,online:false,expires:0};
  const paired=enabled(row,scope)?await pair(row.account,scope):null;
  const active=paired?.device===row.device&&paired.folder===row.folder;
  return {revision:row.revision,enabled:active,online:active&&live(row.seen),expires:active?row.expires:0};
}

// Call only after verification of the site password. The visitor identity is
// local to one signed browser login. No host identifier is exposed to visitors.
export async function guestFor(req:Request,scope:string):Promise<Guest|null>{
  const login=cookie(req,SESSION_COOKIE);
  if(!login||!fingerprint())return null;
  const db=await database();
  try{
    const host=await db.prepare(`SELECT h.* FROM yingge_host h WHERE h.id=1 AND h.scope=? AND h.issuer=?
      AND h.secret<>'' AND ${linkedSQL}`).bind(scope,fingerprint()).first<Host>();
    return host?{host,id:hostKey('visitor',host.account,login)}:null;
  }catch(error){if(missing(error))return null;throw error}
}

// Only server-side directory verification and receipt-scoped video reads use
// this token. The guest never receives a general PanSession.
export function hostReader(guest:Guest):PanSession{
  const h=guest.host;
  if(h.expires<=Date.now())throw new PanUpstreamError('站长需要重新连接网盘，请稍后再试。');
  return {token:unwrap<string>(tokenContext(h.epoch),h.secret),expires:h.expires,readOnly:true,
    account:{id:guest.id,paths:[CLI_LIBRARY],name:'访客',membership:0}};
}
