import crypto from 'node:crypto';
import { database, readAccess, sessionScope } from './private-access';
import { listFiles, verifyTransferDirectory, type PanSession } from './pan-server';
import { baiduShare, CLI_LIBRARY, validId, validPath, videoName, readableLibraries } from './pan-model';
import { PanUpstreamError } from './pan-upstream';

type Row = { account:string; device:string; folder:string; scope:string; seen:number;
  job:string; phase:string; expires:number; payload:string; result:string };
type Selection = { id:string; name:string; folder:boolean; size:number; path:string };
type Task = { browse?:boolean; url:string; password:string; dir:string; page:number; select:string; dest:string };
type Body = Record<string,unknown>;
const hash=(text:string)=>crypto.createHash('sha256').update(text).digest('hex');
const fail=(message:string):never=>{throw new PanUpstreamError(message)};
const validKey=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const now=()=>Date.now();
const online=(row:Row)=>row.seen>now()-45000;
const active=(row:Row)=>row.expires>now()&&['queued','running','submitted'].includes(row.phase);
const schema=`CREATE TABLE IF NOT EXISTS yingge_runner (
 account TEXT PRIMARY KEY, device TEXT UNIQUE NOT NULL, folder TEXT NOT NULL, scope TEXT NOT NULL,
 seen INTEGER NOT NULL DEFAULT 0, job TEXT NOT NULL DEFAULT '', phase TEXT NOT NULL DEFAULT '',
 expires INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL DEFAULT '', result TEXT NOT NULL DEFAULT '')`;
async function store(){
  const db=await database();
  await db.prepare(schema).run();
  return db;
}
// D1 contains no provider credentials. Seal transient share details per job.
function key(){
  if(!process.env.PROXY_SECRET)throw Error();
  return crypto.createHash('sha256').update('yingge-transfer:'+process.env.PROXY_SECRET).digest();
}
function wrap(job:string,body:unknown){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key(),iv);
  cipher.setAAD(Buffer.from(job));
  const data=Buffer.concat([cipher.update(JSON.stringify(body),'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');
}
function unwrap<T>(job:string,text:string):T{
  const data=Buffer.from(text,'base64url'),cipher=crypto.createDecipheriv('aes-256-gcm',key(),data.subarray(0,12));
  cipher.setAAD(Buffer.from(job));cipher.setAuthTag(data.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString());
}
function task(body:Body,account:string):Task{
  const url=baiduShare(body.url),password=body.password??'',dir=body.dir??'',page=Number(body.page??1),select=body.select??'';
  if(!url||url.length>2048||typeof password!=='string'||!/^([a-zA-Z0-9]{4})?$/.test(password)
    ||typeof dir!=='string'||(dir&&!validPath(dir))||!Number.isInteger(page)||page<1||page>500||
    typeof select!=='string'||(select&&!validId(select)))return fail('分享链接、提取码或选集无效');
  const tag=hash(JSON.stringify([account,url,select])).slice(0,20);
  if(body.op==='browse'&&select)fail('查看资源不能转存');
  return {...(body.op==='browse'?{browse:true}:{}),url,password,dir,page,select,dest:CLI_LIBRARY+'/影阁-'+tag};
}
function selection(item:unknown):Selection{
  const v=item as Selection;
  if(!v||!validId(v.id)||!validPath(v.path)||v.path==='/'||v.path.split('/').at(-1)!==v.name||
    typeof v.folder!=='boolean'||(!v.folder&&!videoName(v.name))||!Number.isSafeInteger(v.size)||v.size<0)throw Error();
  return {id:v.id,name:v.name,path:v.path,size:v.size,folder:v.folder};
}
async function saved(session:PanSession,dest:string,expected?:Selection){
  try{
    const files=(await listFiles(session,dest,1)).files.filter(file=>file&&!file.folder);
    const file=files.length===1?files[0]:null;
    if(file&&(!expected||(file.name===expected.name&&(!expected.size||expected.size===file.size))))return file;
    if(files.length)fail('转存目录中的文件与选择不符，请在影视库核对。');
  }catch(e){
    if(!(e instanceof PanUpstreamError&&e.errno===-9))throw e;
  }
  return null;
}
export async function transfer(session:PanSession,body:Body){
  const account=session.account.id,scope=sessionScope(await readAccess()),db=await store();
  if(body.op==='pair'){
    if(typeof body.code!=='string'||body.code.length>160)return fail('配对码无效');
    const pair=Buffer.from(body.code.trim(),'base64url').toString().split('.');
    if(pair.length!==2||!validId(pair[0])||!validKey(pair[1]))return fail('配对码无效');
    await verifyTransferDirectory(session,pair[0],true);
    await db.prepare(`INSERT INTO yingge_runner(account,device,folder,scope) VALUES(?,?,?,?)
      ON CONFLICT(account) DO UPDATE SET device=excluded.device,folder=excluded.folder,scope=excluded.scope,
      seen=0,phase='',job='',payload='',result='',expires=0`).bind(account,pair[1],pair[0],scope).run();
    return {paired:true,online:false};
  }
  if(body.op==='unlink'){
    await db.prepare('DELETE FROM yingge_runner WHERE account=?').bind(account).run();
    return {paired:false,online:false};
  }
  const row=await db.prepare('SELECT * FROM yingge_runner WHERE account=? AND scope=?').bind(account,scope).first<Row>();
  const granted=readableLibraries(session.account.paths).includes(CLI_LIBRARY);
  if(body.op==='status')return {paired:!!row,online:!!row&&online(row),granted,job:row&&active(row)?row.job:''};
  if(row&&body.op==='restore'){
    await verifyTransferDirectory(session,row.folder,true);
    return {paired:true,online:online(row)};
  }
  if(!row||!granted)return fail('请先授权转存影视库并配对本机工具。');
  if(body.op==='start'||body.op==='browse'){
    const input=task(body,account);
    if(active(row)){
      const previous=unwrap<Task>(row.job,row.payload);
      if(JSON.stringify(previous)===JSON.stringify(input))return {job:row.job};
      return fail('另一个转存任务正在执行，请稍后再试。');
    }
    if(input.browse&&row.phase==='choose'&&row.expires>now()&&JSON.stringify(unwrap<Task>(row.job,row.payload))===JSON.stringify(input))
      return {phase:'choose',...unwrap<Body>(row.job,row.result)};
    if(!input.browse&&((!input.dir&&input.page===1)||input.select)){
      const file=await saved(session,input.dest);
      if(file)return {file};
    }
    if(!online(row))return fail('转存工具离线，请在配对电脑上启动。');
    await verifyTransferDirectory(session,row.folder);
    const job=crypto.randomUUID();
    const updated=await db.prepare(`UPDATE yingge_runner SET job=?,phase='queued',expires=?,payload=?,result=''
      WHERE account=? AND device=? AND scope=? AND job=? AND phase=?`)
      .bind(job,now()+90000,wrap(job,input),account,row.device,scope,row.job,row.phase).run();
    if(!updated.meta.changes)return fail('任务状态已变化，请刷新后重试。');
    return {job};
  }
  if(body.op!=='poll'||!row.job||row.job!==body.job||row.expires<=now())
    return fail('任务已结束或过期，请核对影视库后再试。');
  const phase=row.phase;
  if(phase==='upgrade')return fail('请更新配对电脑的转存工具后查看资源。未转存任何文件。');
  if(phase==='failed')return fail('百度工具未能完成操作，请检查登录、分享和空间。若已提交，请先核对影视库。');
  if(phase==='choose')return {phase,...unwrap<Body>(row.job,row.result)};
  if(phase==='submitted'||phase==='ready'){
    const input=unwrap<Task>(row.job,row.payload);
    const file=await saved(session,input.dest,unwrap<Selection>(row.job,row.result));
    if(file){
      await db.prepare("UPDATE yingge_runner SET phase='ready' WHERE account=? AND job=? AND phase='submitted'").bind(account,row.job).run();
      return {phase:'ready',file};
    }
  }
  return {phase};
}

// Only a paired device holding the private random token can claim its row.
// Never reissue a claimed write, even if the connection drops.
export async function runner(token:string,body:Body){
  if(!validKey(token))return null;
  const db=await database(),device=hash(token),scope=sessionScope(await readAccess());
  // Before the first authenticated visit the pairing table does not exist.
  // An unpaired poll must not create tables or look like an outage.
  const row=await db.prepare('SELECT * FROM yingge_runner WHERE device=? AND scope=?').bind(device,scope).first<Row>()
    .catch(error=>{
      if(/no such table: (?:main\.)?yingge_runner\b/i.test(String(error)))return null;
      throw error;
    });
  if(!row)return null;
  if(body.op==='claim'){
    if(row.expires&&row.expires<=now()){
      await db.prepare("UPDATE yingge_runner SET payload='',result='',phase='',expires=0 WHERE device=? AND job=? AND expires<=?").bind(device,row.job,now()).run();
    }
    if(row.seen<now()-15000)await db.prepare('UPDATE yingge_runner SET seen=? WHERE device=? AND scope=?').bind(now(),device,scope).run();
    if(row.phase!=='queued'||row.expires<=now())return {};
    const task=unwrap<Task>(row.job,row.payload);
    if(task.browse&&body.browse!==true){
      await db.prepare("UPDATE yingge_runner SET phase='upgrade' WHERE device=? AND scope=? AND job=? AND phase='queued'").bind(device,scope,row.job).run();
      return {};
    }
    const claim=await db.prepare("UPDATE yingge_runner SET phase='running',expires=? WHERE device=? AND scope=? AND job=? AND phase='queued' AND expires>?")
      .bind(now()+300000,device,scope,row.job,now()).run();
    if(!claim.meta.changes)return {};
    return {job:row.job,folder:row.folder,task};
  }
  if(body.op!=='finish'||row.job!==body.job||row.phase!=='running'||row.expires<=now())return null;
  const phase=body.phase;
  let result='';
  if(phase==='choose'&&Array.isArray(body.items)&&body.items.length<=100){
    result=wrap(row.job,{items:body.items.map(selection),more:body.more===true});
  }else if(phase==='submitted'){
    const item=selection(body.item),input=unwrap<Task>(row.job,row.payload);
    if(input.browse||item.folder||(input.select&&input.select!==item.id))return null;
    result=wrap(row.job,item);
  }else if(phase!=='failed')return null;
  await db.prepare("UPDATE yingge_runner SET phase=?,result=?,expires=?,seen=? WHERE device=? AND scope=? AND job=? AND phase='running'")
    .bind(phase,result,now()+600000,now(),device,scope,row.job).run();
  return {ok:true};
}
