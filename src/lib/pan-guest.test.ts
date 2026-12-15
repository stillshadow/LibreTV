import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import type {DatabaseSync} from 'node:sqlite';
import crypto from 'node:crypto';
import {getCloudflareContext} from '@opennextjs/cloudflare';
import {GET,POST} from '@/app/_legacy/api/pan/[action]/route';
import {POST as admin} from '@/app/_legacy/api/pan-owner/route';
import {POST as login} from '@/app/api/auth/route';
import {CLI_LIBRARY,type PanShare,type PanFile} from './pan-model';
import {SESSION,accountId,seal} from './pan-server';
import {runner} from './pan-transfer';
import {createRunner,newListing,scanVideos} from './pan-browser';

vi.mock('@opennextjs/cloudflare',()=>({getCloudflareContext:vi.fn()}));
const service='https://site.example';
const token='9'.repeat(64),folder='9007199254740997',fileId='9007199254740998';
const device=crypto.createHash('sha256').update(token).digest('hex');
const proof=Buffer.from(folder+'.'+device).toString('base64url');
const keys=crypto.generateKeyPairSync('ed25519');
const publicKey=keys.publicKey.export({type:'spki',format:'der'});
const fingerprint=crypto.createHash('sha256').update(publicKey).digest('hex');
const media={id:'99999999999999',path:'/第1集.mp4',name:'第1集.mp4',size:12,folder:false};
const clip={fs_id:fileId,isdir:0,path:'',size:media.size,dlink:'https://pcs.baidu.com/test'};
let db:DatabaseSync;
type User={cookie:string;id:string};
let owner:User,a:User,b:User;
let hostRevision:string;
const mock=vi.fn();
const claim=()=>runner(token,{op:'claim',guest:true,browse:true});
const commit=(job:string)=>runner(token,{op:'commit',job});
const finish=(job:string,result:object)=>runner(token,{op:'finish',job,...result});
const listing=(...list:unknown[])=>Response.json({errno:0,list});
const request=(cookie:string,action:string,body?:object,query='',headers?:Record<string,string>)=>new Request(service+'/api/pan/'+action+query,{
  headers:{cookie,origin:service,'content-type':'application/json',...headers},
  ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
const route=(action:string)=>({params:Promise.resolve({action})});
const state=async(cookie:string)=>(await GET(request(cookie,'state'),route('state'))).json();
const get=(u:User,action:string,more='',headers?:Record<string,string>)=>
  GET(request(u.cookie,action,undefined,'?account='+u.id+more,headers),route(action));
const post=(u:User,action:string,data:object)=>POST(request(u.cookie,action,{account:u.id,...data}),route(action));
const call=async(u:User,action:string,data:object)=>{
  const res=await post(u,action,data);
  const value=await res.json();
  if(!res.ok)throw new Error(value.error);
  return value;
};
const transfer=(u:User,body:object)=>call(u,'transfer',body);
const site=async()=>{
  const res=await login(request('','auth',{password:'fixture'}));
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().find(s=>s.startsWith('ltv_session='))!.split(';')[0];
};
async function signed(input:object){
  const body=JSON.stringify(input),time=String(Date.now());
  const signature=crypto.sign(null,Buffer.from('POST\n'+service+'/api/owner\n'+time+'\n'+body),keys.privateKey);
  return admin(new Request(service+'/api/owner',{method:'POST',body,headers:{
    'content-type':'application/json','x-yingge-time':time,'x-yingge-device':publicKey.toString('base64url'),
    'x-yingge-signature':signature.toString('base64url')}}));
}
function verifyFolder(){
  mock.mockResolvedValueOnce(listing()).mockResolvedValueOnce(listing({fs_id:folder,isdir:1,path:CLI_LIBRARY}));
}
async function start(){
  verifyFolder();await transfer(owner,{op:'pair',code:proof});
  verifyFolder();
  const {link}=await call(owner,'host-link',{hostRevision:'initial'});
  const input={action:'host',op:'connect',revision:'initial',hostRevision:'initial',link};
  const connected=await signed(input);
  expect(connected.status).toBe(200);
  const view=await connected.json();
  expect(view.host).toMatchObject({enabled:true,online:false});
  expect(JSON.stringify(view)).not.toContain(link);
  hostRevision=view.host.revision;
  expect((await signed(input)).status).toBe(409);
  await runner(token,{op:'claim',browse:true});
  expect((await state(a.cookie)).online).toBe(false);
  await claim();
  for(const member of [a,b]){
    const info=await state(member.cookie);
    expect(info).toMatchObject({guest:true,online:true,account:{name:'访客',paths:[]},canCreate:false});
    expect(JSON.stringify(info)).not.toContain(owner.id);
    expect(JSON.stringify(info)).not.toContain('owner-secret');
    member.id=info.account.id;
  }
}
async function search(u:User){
  mock.mockImplementation(async(target:string)=>{
    if(target.includes('b9d1/search'))return Response.json({code:0,result:{items:[{
      title:'自制视频',platform:'baidu',shareUrl:'https://pan.baidu.com/s/1movie',sharePwd:'AbCD'}]}});
    if(target.includes('b9d1/validate'))return Response.json({code:0,result:{valid:true,status:'valid'}});
    throw Error('unexpected provider');
  });
  const result=await call(u,'search',{query:'自制视频'});
  expect(result.items[0]?.permit).toMatch(/^[a-f0-9]{64}$/);
  mock.mockReset();
  return result.items[0] as PanShare;
}
function browse(share:PanShare){return {op:'browse',url:share.url,password:share.password,permit:share.permit}}
async function list(u:User,share:PanShare){
  const {job}=await transfer(u,browse(share));
  expect(await claim()).toMatchObject({job,task:{browse:true,guest:true,select:''}});
  expect(await finish(job,{phase:'choose',items:[media]})).toEqual({ok:true});
  const result=await transfer(u,{op:'poll',job});
  const f:PanFile=result.items[0];
  return {...browse(share),op:'start',confirm:true,select:f.id,choice:f.choice,name:f.name,size:f.size};
}
beforeEach(async()=>{
  const sqlite=process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
  db=new sqlite.DatabaseSync(':memory:');
  const HISTORY_DB={prepare:(sql:string)=>{
    const stmt=db.prepare(sql);
    const methods=(...args:string[])=>({run:async()=>({meta:stmt.run(...args)}),first:async()=>stmt.get(...args),
      all:async()=>({results:stmt.all(...args)})});
    return {...methods(),bind:methods};
  },batch:async(stmts:{run:()=>unknown}[])=>Promise.all(stmts.map(stmt=>stmt.run()))};
  vi.mocked(getCloudflareContext).mockResolvedValue({env:{HISTORY_DB}} as never);
  for(const [key,val] of Object.entries({PASSWORD:'fixture',PROXY_SECRET:'secret',BAIDU_APP_KEY:'app',BAIDU_APP_SECRET:'private',
    HAISOU_API_KEY:'search',YINGGE_OWNER_FINGERPRINT:fingerprint,YINGGE_OWNER_ORIGIN:service,YINGGE_ACCESS_D1:'1'}))vi.stubEnv(key,val);
  vi.stubGlobal('fetch',mock);
  const cookie=await site(),id=accountId('123');
  const session=seal({token:'owner-secret',expires:Date.now()+3600000,
    account:{name:'私人用户',id,membership:0,paths:['/池边影的影视小站',CLI_LIBRARY]}},request(cookie,'state'));
  owner={id,cookie:cookie+'; '+SESSION+'='+session};
  a={cookie:await site(),id:''};b={cookie:await site(),id:''};
});
afterEach(()=>{db.close();vi.resetAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs()});

it('requires a signed owner, encrypted host grant, verified pairing and an upgraded runner',async()=>{
  expect((await state(a.cookie)).account).toBeNull();
  expect((await post(owner,'host-link',{hostRevision:'initial'})).status).toBe(409);
  expect((await signed({action:'host',op:'connect',revision:'initial',hostRevision:'initial',link:'a'.repeat(100)})).status).toBe(409);
  await start();
  expect(a.id).not.toBe(b.id);expect(a.id).not.toBe(owner.id);
  expect((await state(owner.cookie)).account.id).toBe(owner.id);
  expect((await state(a.cookie)).account.id).toBe(a.id);
  expect(JSON.stringify(db.prepare('SELECT * FROM yingge_host').get())).not.toContain('owner-secret');
  expect((await get(a,'files')).status).toBe(403);
  for(const action of ['host-link','delete-video','create-library','logout'])expect((await post(a,action,{})).status).toBe(403);
  for(const op of ['pair','unlink','restore','commit'])expect((await post(a,'transfer',{op})).status).toBe(403);
  expect((await post(a,'progress',{id:'1',name:'test.mp4',position:5,duration:10})).status).toBe(403);
  expect((await post(a,'library-search',{query:'private'})).status).toBe(200);
  expect((await get({...a,id:owner.id},'history')).status).toBe(409);
  for(const action of ['media','playlist','segment'])expect((await get(a,action,'&id=111')).status).toBe(403);
  expect(mock).toHaveBeenCalledTimes(4);
});
it('separates queues, disallows pasted links and binds the selected episode to its visitor and source',async()=>{
  await start();
  const first=await search(a),second=await search(b);
  await expect(transfer(b,browse(first))).rejects.toThrow('本站');
  await expect(transfer(a,{...browse(first),url:'https://pan.baidu.com/s/other'})).rejects.toThrow('本站');
  const one=await transfer(a,browse(first)),two=await transfer(b,browse(second));
  expect(one.job).not.toBe(two.job);
  await expect(transfer(a,{op:'poll',job:two.job})).rejects.toThrow('任务');
  const both=await Promise.all([claim(),claim()]);
  expect(both.filter(x=>x&&'job' in x)).toHaveLength(1);
  const job=(both.find(x=>x&&'job' in x) as {job:string}).job;
  expect(await commit(job)).toBeNull();
  expect(await finish(job,{phase:'submitted',item:media})).toBeNull();
  expect(await finish(job,{phase:'choose',items:[media]})).toEqual({ok:true});
  const old=await claim() as {job:string};
  expect(old.job).not.toBe(job);
  await finish(old.job,{phase:'choose',items:[media]});
  const choice=(await transfer(a,{op:'poll',job:one.job})).items[0].choice;
  const write={...browse(first),op:'start',select:media.id,name:media.name,size:media.size,choice,confirm:true};
  for(const patch of [{confirm:false},{size:11},{select:'2'},{name:'other.mp4'},{page:2},{dir:'/another'}])
    await expect(transfer(a,{...write,...patch})).rejects.toThrow('点播');
  await expect(transfer(b,{...write,permit:second.permit})).rejects.toThrow('点播');
  const jobs=await Promise.allSettled([transfer(a,write),transfer(a,write)]);
  expect(jobs.some(r=>r.status==='fulfilled')).toBe(true);
  expect(db.prepare("SELECT COUNT(*) AS n FROM yingge_guest_jobs WHERE kind='save'").get()?.n).toBe(1);
  expect(JSON.stringify(db.prepare('SELECT * FROM yingge_guest_jobs').all())).not.toContain('pan.baidu.com');
});

it('completes password-only playback, keeps progress private, reuses the confirmed file and blocks moved files',async()=>{
  await start();
  const share=await search(a);
  await call(a,'favorite',{share,saved:true});
  expect((await (await get(a,'favorites')).json()).items).toEqual([share]);
  expect((await (await get(b,'favorites')).json()).items).toEqual([]);
  let writes=0;
  const browser=createRunner(body=>transfer(a,body),async()=>{
    const c=await claim() as {job:string;task: {dest:string;expected?:object;browse?:boolean}};
    if(c?.job&&c.task.browse)await finish(c.job,{phase:'choose',items:[media]});
    else if(c?.job){
      expect(c.task.dest).toMatch(/\/访客点播\/影阁-[a-f0-9]{20}$/);
      expect(c.task.expected).toEqual({name:media.name,size:media.size});
      expect(await finish(c.job,{phase:'submitted',item:media})).toBeNull();
      expect(await commit(c.job)).toEqual({ok:true});
      expect(await commit(c.job)).toBeNull();
      writes++;
      await finish(c.job,{phase:'submitted',item:media,taskId:'23'});
      clip.path=c.task.dest+'/'+media.name;
      mock.mockResolvedValueOnce(Response.json({errno:-9})).mockResolvedValueOnce(listing(clip));
    }
  });
  const tree=newListing();
  await scanVideos(tree,share,browser,()=>true,()=>{});
  const entry=tree.videos.get(media.id)!;
  const file=await browser.watch(share,entry.location,media.id,()=>true,entry.file);
  expect(file).toMatchObject({id:fileId,name:media.name,path:media.path});
  expect((await get(b,'media','&id='+fileId)).status).toBe(403);
  expect((await get(a,'media','&id='+fileId+'&download=1')).status).toBe(403);
  mock.mockResolvedValueOnce(listing(clip)).mockResolvedValueOnce(new Response(new Uint8Array([1,2]),{
    status:206,headers:{'content-range':'bytes 2-3/12'}}));
  const response=await get(a,'media','&id='+fileId,{range:'bytes=2-3'});
  expect(response.status).toBe(206);
  expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual([1,2]);
  await call(a,'progress',{id:fileId,name:file.name,position:21,duration:30,source:{share,videoId:media.id}});
  expect((await (await get(a,'history')).json()).items[0].position).toBe(21);
  for(const user of [owner,b])expect((await (await get(user,'history')).json()).items).toHaveLength(0);
  expect((await call(a,'library-search',{query:'第1'})).items[0]).toEqual(file);
  const choice=await list(b,await search(b));
  mock.mockResolvedValueOnce(listing(clip));
  expect(await transfer(b,choice)).toMatchObject({file:{id:fileId}});
  expect(await claim()).toEqual({});
  expect(writes).toBe(1);
  db.exec('UPDATE yingge_host SET seen=0');
  expect(await transfer(a,{op:'status'})).toMatchObject({online:false});
  mock.mockResolvedValueOnce(listing({...clip,path:CLI_LIBRARY+'/private/'+media.name}));
  expect((await get(a,'media','&id='+fileId)).status).toBe(502);
  mock.mockResolvedValueOnce(listing(clip)).mockResolvedValueOnce(new Response(new Uint8Array(12),{headers:{'content-type':'video/mp4'}}));
  expect((await get(a,'media','&id='+fileId)).status).toBe(200);
});
it('revokes the last pre-write confirmation when the owner switches off the host',async()=>{
  await start();
  const input=await list(a,await search(a));
  const {job}=await transfer(a,input);
  expect(await claim()).toMatchObject({job});
  const disable={action:'host',op:'disable',revision:'initial',hostRevision};
  expect((await signed(disable)).status).toBe(200);
  expect((await signed(disable)).status).toBe(409);
  expect(await commit(job)).toBeNull();
  expect((await state(a.cookie)).account).toBeNull();
  expect((await state(owner.cookie)).account.id).toBe(owner.id);
  expect(db.prepare('SELECT secret FROM yingge_host').get()?.secret).toBe('');
});
it('does not re-issue an interrupted write, and only reuses its verified destination',async()=>{
  await start();
  const input=await list(a,await search(a));
  const {job}=await transfer(a,input);
  const run=await claim() as {task:{dest:string}};
  await commit(job);
  await finish(job,{phase:'failed'});
  mock.mockResolvedValueOnce(listing());
  expect(await transfer(a,input)).toEqual({job});
  expect(await claim()).toEqual({});
  mock.mockResolvedValueOnce(listing({...clip,path:run.task.dest+'/'+media.name}));
  expect(await transfer(a,input)).toMatchObject({file:{id:fileId}});
  expect(await claim()).toEqual({});
});
it('a password rotation or unpairing invalidates the host without touching personal sign-in records',async()=>{
  await start();
  await transfer(owner,{op:'unlink'});
  expect((await state(a.cookie)).account).toBeNull();
  verifyFolder();await transfer(owner,{op:'pair',code:proof});
  expect((await state(a.cookie)).account).toBeNull();
  const view=await (await signed({action:'status'})).json();
  verifyFolder();
  const data=await call(owner,'host-link',{hostRevision:view.host.revision});
  await signed({action:'host',op:'connect',revision:'initial',hostRevision:view.host.revision,link:data.link});
  expect((await state(a.cookie)).guest).toBe(true);
  const next=await signed({action:'revoke',revision:'initial'});
  expect((await next.json()).host.enabled).toBe(false);
  expect((await state(await site())).account).toBeNull();
  expect(await claim()).toBeNull();
});
