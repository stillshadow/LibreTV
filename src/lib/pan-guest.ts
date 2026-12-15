import crypto from 'node:crypto';
import {database} from './private-access';
import {CLI_LIBRARY,validId,videoName,type PanFile,type PanShare} from './pan-model';
import {hostKey,hostReader,linkedSQL,live,type Guest} from './pan-host';
import {listingResult,selection,task,type Task,type Selection} from './pan-task';
import {listFiles,type PanSession} from './pan-server';
import {PanUpstreamError} from './pan-upstream';
import {wrap,unwrap} from './pan-seal';

type Body=Record<string,unknown>;
type Binding={account:string;scope:string;device:string;folder:string};
type QueueRow={job:string;epoch:string;visitor:string;kind:string;phase:string;expires:number;
  ref:string;file:string;payload:string;result:string};
type Input=Task & {guest:true;expected?:{name:string;size:number}};
type Page={dir:string;page:number;items:Selection[];more:boolean};
type Listing={items:Selection[];more:boolean;pages?:Page[]};
type Receipt={name:string;size:number};
const fail=(s:string):never=>{throw new PanUpstreamError(s)};
const folder=(ref:string)=>CLI_LIBRARY+'/访客点播/影阁-'+ref.slice(0,20);
const permit=(g:Guest,url:string,password:string)=>hostKey('source',g.id,url,password);
const receipt=(r:QueueRow)=>unwrap<Receipt>('receipt:'+r.job,r.result);
const payload=(r:QueueRow)=>unwrap<Input>(r.job,r.payload);
const validJob=(id:unknown):id is string=>typeof id==='string'&&/^g-[a-f0-9-]{36}$/.test(id);
const proof=(g:Guest,input:Task,dir:string,page:number,id:string,name:string,size:number)=>
  hostKey('choice',g.id,input.url,input.password,dir,page,id,name,size);
const unavailable='家庭主机暂时离线，已看过的视频可从观看历史继续播放。';

// Only the server's validated search results authorize a guest to ask the
// household runner about a share. An arbitrary pasted link cannot start a job.
export function allowShare(g:Guest,share:PanShare):PanShare{
  return {...share,permit:permit(g,share.url,share.password)};
}
export function permitted(g:Guest,s:PanShare){
  return s.permit===permit(g,s.url,s.password);
}
function choice(g:Guest,row:QueueRow){
  const input=payload(row),listing=unwrap<Listing>('listing:'+row.job,row.result);
  const decorate=(items:Selection[],dir:string,page:number)=>items.map(item=>item.folder?item:{
    ...item,choice:proof(g,input,dir,page,item.id,item.name,item.size)
  });
  return {phase:'choose',items:decorate(listing.items,input.dir,input.page),more:listing.more,
    ...(listing.pages?{pages:listing.pages.map(p=>({...p,items:decorate(p.items,p.dir,p.page)}))}:{})};
}
function guestTask(g:Guest,body:Body){
  const base=task(body,g.id);
  if(body.permit!==permit(g,base.url,base.password))return fail('请从本站搜索结果重新打开资源。');
  const link=new URL(base.url);
  const shareId=link.pathname.startsWith('/s/')?link.pathname.slice(3):'1'+link.searchParams.get('surl');
  if(!/^[a-zA-Z0-9_-]{2,256}$/.test(shareId))return fail('分享无效。');
  const ref=base.browse?hostKey('browse',g.id,base):hostKey('save',g.host.account,shareId,base.select);
  const input:Input={...base,guest:true,dest:folder(ref)};
  if(!base.browse){
    const {name,size}=body;
    if(body.confirm!==true||!validId(base.select)||typeof name!=='string'||!videoName(name)||
      typeof size!=='number'||!Number.isSafeInteger(size)||size<0||
      body.choice!==proof(g,input,input.dir,input.page,base.select,name,size))return fail('请从视频列表中点播一集。');
    input.expected={name,size};
  }
  return {ref,input};
}
function viewFile(id:string,value:Receipt):PanFile{
  return {id,name:value.name,path:'/'+value.name,size:value.size,folder:false};
}

// A receipt is created only after the provider confirms the exact single file
// under the dedicated destination. Never use a file ID supplied by a visitor.
async function reconcile(g:Guest,row:QueueRow){
  const db=await database();
  const expected=row.phase==='ready'?receipt(row):payload(row).expected;
  if(!expected)throw Error();
  const dest=folder(row.ref);
  let file;
  try{
    const listing=await listFiles(hostReader(g),dest,1);
    if(listing.files.length>1||listing.more)return fail('视频目录有变动，请联系站长核对。');
    file=listing.files[0];
  }catch(error){
    if(!(error instanceof PanUpstreamError&&error.errno===-9))throw error;
  }
  if(!file){
    if(row.phase==='ready'){
      await db.prepare("UPDATE yingge_guest_jobs SET phase='missing',expires=? WHERE job=? AND phase='ready' AND file=?")
        .bind(Date.now(),row.job,row.file).run();
      return fail('视频已移走或删除，再点一次可重新准备。');
    }
    return null;
  }
  if(file.folder||file.name!==expected.name||file.path!==dest+'/'+expected.name||file.size!==expected.size||
    (row.file&&row.file!==file.id))return fail('视频核对未通过，请联系站长。');
  if(row.phase!=='ready'){
    const sealed=wrap('receipt:'+row.job,{name:file.name,size:file.size});
    await db.prepare(`UPDATE yingge_guest_jobs SET phase='ready',file=?,result=?,payload=''
      WHERE job=? AND phase IN ('submitted','committed','uncertain')`).bind(file.id,sealed,row.job).run();
  }
  // Reuse is per resource, authorization is per visitor. Do not let knowledge
  // of a file number, a history entry or a different guest's link grant access.
  const grant=await db.prepare(`INSERT OR REPLACE INTO yingge_guest_views(visitor,file,job,expires)
    SELECT ?,file,job,? FROM yingge_guest_jobs WHERE job=? AND host=? AND phase='ready' AND file=?
    AND EXISTS(SELECT 1 FROM yingge_host WHERE epoch=? AND secret<>'')`)
    .bind(g.id,Date.now()+90*86400000,row.job,g.host.account,file.id,g.host.epoch).run();
  if(!grant.meta.changes)return fail('点播状态已变化，请重新打开。');
  return viewFile(file.id,expected);
}
const viewSQL=`SELECT j.job,j.ref,j.result,j.file FROM yingge_guest_views v JOIN yingge_guest_jobs j
  ON j.job=v.job AND j.file=v.file WHERE v.visitor=? AND v.expires>? AND j.host=? AND j.phase='ready'`;
export async function guestMedia(g:Guest,id:string):Promise<PanSession|null>{
  const db=await database();
  const row=await db.prepare(viewSQL+' AND v.file=?').bind(g.id,Date.now(),g.host.account,id).first<QueueRow>();
  if(!row)return null;
  const expected=receipt(row);
  return {...hostReader(g),receipt:{id,path:folder(row.ref)+'/'+expected.name,size:expected.size}};
}
export async function guestSearch(g:Guest,query:string){
  const db=await database();
  const rows=await db.prepare(viewSQL+' ORDER BY v.expires DESC LIMIT 300')
    .bind(g.id,Date.now(),g.host.account).all<QueueRow>();
  const items=rows.results.map(row=>viewFile(row.file,receipt(row))).filter(file=>file.name.toLowerCase().includes(query.toLowerCase()));
  return {items:items.slice(0,100),limited:rows.results.length>=300||items.length>100};
}
async function poll(g:Guest,row:QueueRow){
  if(row.phase==='unprepared')return fail('家庭主机无法创建访客点播目录，请联系站长。');
  if(row.phase==='failed')return fail('主机未能处理这个资源，请尝试其他分享。');
  if(row.phase==='choose'&&row.expires>Date.now())return choice(g,row);
  if(['ready','submitted','uncertain'].includes(row.phase)||row.phase==='committed'&&row.expires<=Date.now()){
    const file=await reconcile(g,row);
    if(file)return {phase:'ready',file};
    if(row.phase==='uncertain'||row.expires<=Date.now())return fail('暂未确认转存结果，请稍后再打开这一集。不会重复转存。');
  }
  if(row.expires<=Date.now())return fail('任务已过期，请重新打开资源。');
  return {phase:row.phase};
}
export async function guestTransfer(g:Guest,body:Body){
  const h=g.host,db=await database(),now=Date.now();
  const online=live(h.seen)&&h.expires>now;
  if(body.op==='status')return {online,expired:h.expires<=now};
  if(body.op==='poll'){
    if(!validJob(body.job))return fail('点播请求无效。');
    const row=await db.prepare('SELECT * FROM yingge_guest_jobs WHERE visitor=? AND epoch=? AND job=?')
      .bind(g.id,h.epoch,body.job).first<QueueRow>();
    if(!row)return fail('该任务不存在，请重新打开资源。');
    return poll(g,row);
  }
  if(body.op!=='browse'&&body.op!=='start')return fail('访客仅可点播。');
  const {ref,input}=guestTask(g,body);
  const previous=await db.prepare(`SELECT * FROM yingge_guest_jobs WHERE host=? AND ref=?
    AND (phase IN ('ready','committed','uncertain','submitted') OR (epoch=? AND expires>? AND phase IN ('queued','running','choose')))
    ORDER BY created DESC LIMIT 1`).bind(h.account,ref,h.epoch,now).first<QueueRow>();
  if(previous){
    if(previous.phase==='choose'){
      if(body.refresh!==true&&previous.visitor===g.id)return choice(g,previous);
    }else{
      if(['ready','committed','uncertain','submitted'].includes(previous.phase)){
        const file=await reconcile(g,previous);
        if(file)return {file};
        if(previous.expires<=now||previous.epoch!==h.epoch)return fail('这集仍在等待网盘确认，请稍后重试。');
      }
      if(previous.visitor===g.id)return {job:previous.job};
      return fail('这集正在准备中，请稍后打开，无需重复转存。');
    }
  }
  if(h.expires<=now)return fail('站长需要重新连接网盘，请稍后再试。');
  if(!online)return fail(unavailable);
  const job='g-'+crypto.randomUUID(),kind=input.browse?'browse':'save';
  // Atomic deduplication across devices. Each visitor retains an independent
  // queue result; one visitor can never replace another's in-flight job.
  const insert=await db.prepare(`INSERT INTO yingge_guest_jobs
      (job,epoch,host,visitor,ref,kind,phase,created,expires,payload)
    SELECT ?,h.epoch,h.account,?,?,?,'queued',?,?,? FROM yingge_host h
    WHERE h.id=1 AND h.epoch=? AND h.expires>? AND h.secret<>'' AND ${linkedSQL}
    AND NOT EXISTS(SELECT 1 FROM yingge_guest_jobs j WHERE j.host=h.account AND j.ref=?
      AND (j.phase IN ('committed','submitted','uncertain','ready') OR
      (j.epoch=h.epoch AND j.phase IN ('queued','running') AND j.expires>?)))`)
    .bind(job,g.id,ref,kind,now,now+120000,wrap(job,input),h.epoch,now,ref,now).run();
  if(!insert.meta.changes)return fail('这项点播正在处理中，请稍后重试。');
  return {job};
}

// Guest jobs never enter the legacy single-account slot. Only upgraded runners
// claim them. A live, single-use commit is required immediately before bdpan.
export async function guestRunner(binding:Binding,body:Body){
  const db=await database(),now=Date.now();
  if(!process.env.YINGGE_OWNER_FINGERPRINT)return body.op==='claim'?{}:null;
  let host;
  try{
    host=await db.prepare(`SELECT h.epoch,h.seen FROM yingge_host h WHERE h.id=1 AND h.account=?
      AND h.device=? AND h.folder=? AND h.scope=? AND h.issuer=? AND h.secret<>'' AND h.expires>? AND ${linkedSQL}`)
      .bind(binding.account,binding.device,binding.folder,binding.scope,process.env.YINGGE_OWNER_FINGERPRINT,now)
      .first<{epoch:string;seen:number}>();
  }catch(error){
    if(!/no such table: (?:main\.)?yingge_host\b/i.test(String(error)))throw error;
  }
  if(!host)return body.op==='claim'?{}:null;
  const epoch=host.epoch;
  if(body.op==='claim'){
    if(body.guest!==true||body.browse!==true)return {};
    if(host.seen<now-15000){
      await db.prepare('UPDATE yingge_host SET seen=? WHERE epoch=?').bind(now,epoch).run();
      if(!host.seen||Math.floor(now/3600000)!==Math.floor(host.seen/3600000)){
        await db.prepare("DELETE FROM yingge_guest_jobs WHERE expires<? AND phase IN ('choose','queued','running','failed','unprepared','missing')").bind(now).run();
        await db.prepare('DELETE FROM yingge_guest_views WHERE expires<?').bind(now).run();
      }
    }
    const row=await db.prepare(`SELECT * FROM yingge_guest_jobs WHERE epoch=? AND phase='queued' AND expires>?
      ORDER BY created,job LIMIT 1`).bind(epoch,now).first<QueueRow>();
    if(!row)return {};
    const changed=await db.prepare(`UPDATE yingge_guest_jobs SET phase='running',expires=? WHERE job=? AND phase='queued'
      AND expires>? AND epoch=? AND EXISTS (SELECT 1 FROM yingge_host WHERE epoch=? AND secret<>'')`)
      .bind(now+300000,row.job,now,epoch,epoch).run();
    if(!changed.meta.changes)return {};
    return {job:row.job,folder:binding.folder,task:payload(row)};
  }
  if(!validJob(body.job))return null;
  if(body.op==='prepare'){
    const pending=await db.prepare(`SELECT job FROM yingge_guest_jobs WHERE job=? AND epoch=?
      AND phase='running' AND kind='save' AND expires>?`).bind(body.job,epoch,now).first<{job:string}>();
    return pending?{ok:true}:null;
  }
  if(body.op==='commit'){
    const changed=await db.prepare(`UPDATE yingge_guest_jobs SET phase='committed',expires=? WHERE job=? AND epoch=?
      AND phase='running' AND kind='save' AND expires>? AND EXISTS
      (SELECT 1 FROM yingge_host h WHERE h.epoch=? AND h.expires>? AND h.secret<>'' AND ${linkedSQL})`)
      .bind(now+300000,body.job,epoch,now,epoch,now).run();
    return changed.meta.changes===1?{ok:true}:null;
  }
  if(body.op!=='finish')return null;
  const row=await db.prepare(`SELECT * FROM yingge_guest_jobs WHERE job=? AND epoch=?
    AND phase IN ('running','committed') AND expires>?`).bind(body.job,epoch,now).first<QueueRow>();
  if(!row)return null;
  const input=payload(row);
  let phase='',result='';
  if(body.phase==='unprepared'&&row.phase==='running'&&row.kind==='save')phase='unprepared';
  else if(body.phase==='failed')phase=row.phase==='committed'?'uncertain':'failed';
  else if(body.phase==='choose'&&input.browse&&row.phase==='running'){
    const listing=listingResult(input,body);
    if(!listing||listing.items.some(f=>f.path.slice(0,f.path.lastIndexOf('/'))!==input.dir))return null;
    result=wrap('listing:'+row.job,listing);phase='choose';
  }else if(body.phase==='submitted'&&!input.browse&&row.phase==='committed'){
    const item=selection(body.item);
    if(item.folder||item.id!==input.select||item.name!==input.expected?.name||item.size!==input.expected.size||
      item.path!==input.dir+'/'+item.name)return null;
    result=wrap('submitted:'+row.job,{taskId:validId(body.taskId)?body.taskId:''});phase='submitted';
  }else return null;
  const changed=await db.prepare(`UPDATE yingge_guest_jobs SET phase=?,result=?,expires=? WHERE job=? AND epoch=? AND phase=?`)
    .bind(phase,result,now+600000,row.job,epoch,row.phase).run();
  return changed.meta.changes===1?{ok:true}:null;
}
