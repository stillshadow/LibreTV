import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import type {DatabaseSync} from 'node:sqlite';
import crypto from 'node:crypto';
import {readFileSync} from 'node:fs';
import {getCloudflareContext} from '@opennextjs/cloudflare';
import {runner,transfer} from './pan-transfer';
import {CLI_LIBRARY} from './pan-model';
import {streamFile} from './pan-server';
vi.mock('@opennextjs/cloudflare',()=>({getCloudflareContext:vi.fn()}));

let db:DatabaseSync;
const token='7'.repeat(64),folder='9007199254740995';
const device=crypto.createHash('sha256').update(token).digest('hex');
const code=Buffer.from(folder+'.'+device).toString('base64url');
const current={account:{id:'a'.repeat(64),name:'test',paths:[CLI_LIBRARY],membership:0},token:'fixture',expires:Date.now()+600000};
const other={...current,account:{...current.account,id:'b'.repeat(64)}};
const start={op:'start',url:'https://pan.baidu.com/s/example',password:'test'};
const item={id:'123',name:'clip.mp4',folder:false,path:'/clip.mp4',size:3};
const directory={fs_id:folder,isdir:1,path:CLI_LIBRARY};
const listing=(...list:unknown[])=>Response.json({errno:0,list});
const mock=vi.fn();
beforeEach(()=>{
  const sqlite=process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
  db=new sqlite.DatabaseSync(':memory:');
  const HISTORY_DB={prepare:(sql:string)=>{
    const stmt=db.prepare(sql);
    const methods=(...args:string[])=>({run:async()=>({meta:stmt.run(...args)}),first:async()=>stmt.get(...args)});
    return {...methods(),bind:methods};
  }};
  vi.mocked(getCloudflareContext).mockResolvedValue({env:{HISTORY_DB}} as never);
  vi.stubEnv('PASSWORD','test');vi.stubEnv('PROXY_SECRET','test');vi.stubEnv('YINGGE_ACCESS_D1','');vi.stubEnv('YINGGE_OWNER_FINGERPRINT','');
  vi.stubGlobal('fetch',mock);
});
afterEach(()=>{db.close();vi.resetAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs()});

async function pair(){
  mock.mockResolvedValueOnce(listing()).mockResolvedValueOnce(listing(directory));
  await transfer(current,{op:'pair',code});
  expect(await runner(token,{op:'claim'})).toEqual({});
}
async function submit(){
  mock.mockResolvedValueOnce(Response.json({errno:-9})).mockResolvedValueOnce(listing(directory));
  const {job}=await transfer(current,start) as {job:string};
  const claim=await runner(token,{op:'claim'}) as {job:string;task:{dest:string}};
  expect(claim.job).toBe(job);
  return claim;
}
it('checks the exact remote directory, scope, offline runner, account and revocation',async()=>{
  mock.mockResolvedValueOnce(listing()).mockResolvedValueOnce(listing({...directory,path:'/unrelated'}));
  await expect(transfer(current,{op:'pair',code})).rejects.toThrow('同一影视库');
  await pair();
  mock.mockResolvedValueOnce(listing()).mockResolvedValueOnce(listing(directory));
  expect(await transfer({...current,account:{...current.account,paths:[]}},{op:'restore'})).toMatchObject({paired:true});
  expect(await runner('6'.repeat(64),{op:'claim'})).toBeNull();
  await expect(transfer(other,start)).rejects.toThrow('配对');
  await expect(transfer(current,{...start,url:'https://other.test'})).rejects.toThrow('无效');
  expect(await transfer(current,{op:'status'})).toMatchObject({online:true});
  vi.stubEnv('PASSWORD','rotated');
  expect(await runner(token,{op:'claim'})).toBeNull();
  vi.stubEnv('PASSWORD','test');
  await transfer(current,{op:'unlink'});
  expect(await runner(token,{op:'claim'})).toBeNull();
});
it('claims once, waits for actual cloud storage, then plays a private range without resubmitting',async()=>{
  await pair();
  const {job,task}=await submit();
  expect(await transfer(current,start)).toEqual({job});
  expect(await runner(token,{op:'claim'})).toEqual({});
  expect(JSON.stringify(db.prepare('SELECT * FROM yingge_runner').get())).not.toContain('pan.baidu.com');
  expect(await runner(token,{op:'finish',job,phase:'submitted',item})).toEqual({ok:true});
  const poll={op:'poll',job};
  mock.mockResolvedValueOnce(Response.json({errno:-9}));
  expect(await transfer(current,poll)).toEqual({phase:'submitted'});
  const row={fs_id:'456',path:task.dest+'/clip.mp4',size:3,isdir:0,dlink:'https://pcs.baidu.com/example'};
  mock.mockResolvedValueOnce(listing(row)).mockResolvedValueOnce(listing(row)).mockResolvedValueOnce(listing(row))
    .mockResolvedValueOnce(new Response(new Uint8Array([2,3]),{status:206,headers:{'content-range':'bytes 1-2/3'}}));
  expect(await transfer(current,poll)).toMatchObject({phase:'ready',file:{id:'456',name:'clip.mp4'}});
  expect(await transfer(current,start)).toMatchObject({file:{id:'456'}});
  const media=await streamFile(new Request('https://fixture.test/',{headers:{range:'bytes=1-2'}}),current,'456',false);
  expect(media.status).toBe(206);
  expect(new Uint8Array(await media.arrayBuffer())).toEqual(new Uint8Array([2,3]));
});
it('lists without saving and never gives a browse job to an old runner',async()=>{
  await pair();
  const browse={...start,op:'browse'};
  mock.mockResolvedValueOnce(listing(directory));
  const old=await transfer(current,browse) as {job:string};
  expect(await runner(token,{op:'claim'})).toEqual({});
  await expect(transfer(current,{op:'poll',job:old.job})).rejects.toThrow('更新');
  mock.mockResolvedValueOnce(listing(directory));
  const {job}=await transfer(current,browse) as {job:string};
  expect(await runner(token,{op:'claim',browse:true})).toMatchObject({job,task:{browse:true}});
  expect(await runner(token,{op:'finish',job,phase:'submitted',item})).toBeNull();
  await runner(token,{op:'finish',job,phase:'choose',items:[item]});
  expect(await transfer(current,browse)).toMatchObject({phase:'choose',items:[item]});
  await expect(transfer(current,{...browse,select:item.id})).rejects.toThrow();
});
it('only returns sanitized selections to the requesting account',async()=>{
  await pair();
  const {job}=await submit();
  await runner(token,{op:'finish',phase:'choose',job,items:[{...item,key:'private'}],more:true});
  expect(await transfer(current,{op:'poll',job})).toEqual({phase:'choose',more:true,items:[item]});
  await expect(transfer(other,{op:'poll',job})).rejects.toThrow();
});
it('uses Worker-compatible cipher inputs for the job and Chinese episode names',async()=>{
  await pair();
  // Node accepts strings without an encoding. Workers require one or a byte buffer.
  const sample=crypto.createCipheriv('aes-256-gcm',Buffer.alloc(32),Buffer.alloc(12));
  const update=vi.spyOn(Object.getPrototypeOf(sample),'update');
  try{
    const {job,task}=await submit();
    expect(task.dest.startsWith(CLI_LIBRARY+'/影阁-')).toBe(true);
    const episode={...item,name:'第一集.mp4',path:'/第一集.mp4'};
    await runner(token,{op:'finish',phase:'choose',job,items:[episode]});
    expect(await transfer(current,{op:'poll',job})).toMatchObject({phase:'choose',items:[episode]});
    expect(update.mock.calls).toHaveLength(2);
    for(const [data,encoding] of update.mock.calls){
      if(typeof data==='string')expect(encoding).toBe('utf8');
      else expect(ArrayBuffer.isView(data)).toBe(true);
    }
  }finally{update.mockRestore()}
});
it.runIf(!!process.env.YINGGE_FIXTURE_MP4)('reassembles a local MP4 through private ranged media requests after simulated transfer',async()=>{
  const clip=readFileSync(process.env.YINGGE_FIXTURE_MP4!);
  expect(clip.toString('ascii',4,8)).toBe('ftyp');
  await pair();
  const {job,task}=await submit();
  await runner(token,{op:'finish',job,phase:'submitted',item:{...item,size:clip.length}});
  const row={fs_id:'789',path:task.dest+'/clip.mp4',size:clip.length,isdir:0,dlink:'https://pcs.baidu.com/test'};
  mock.mockResolvedValueOnce(listing(row));
  expect(await transfer(current,{op:'poll',job})).toMatchObject({phase:'ready',file:{id:'789'}});
  const received=Buffer.alloc(clip.length),step=128*1024;
  for(let offset=Math.floor((clip.length-1)/step)*step;offset>=0;offset-=step){
    const end=Math.min(clip.length,offset+step)-1,range='bytes='+offset+'-'+end;
    mock.mockResolvedValueOnce(listing(row)).mockImplementationOnce((_url,options)=>{
      expect(options.headers.Range).toBe(range);
      return new Response(clip.subarray(offset,end+1),{status:206,headers:{'Content-Range':'bytes '+offset+'-'+end+'/'+clip.length}});
    });
    const res=await streamFile(new Request('https://test.example/',{headers:{range}}),current,'789',false);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    received.set(new Uint8Array(await res.arrayBuffer()),offset);
  }
  expect(clip.equals(received)).toBe(true);
});

it('accepts only additional pages requested in a read batch or found directly in the parent',async()=>{
  await pair();mock.mockResolvedValueOnce(listing(directory));
  const first={...start,op:'browse',batch:[{dir:'/B',page:1}]};
  const {job}=await transfer(current,first) as {job:string};
  expect(await runner(token,{op:'claim',browse:true})).toMatchObject({task:{batch:first.batch}});
  const finish={op:'finish',phase:'choose',job,items:[{...item,folder:true,name:'A',path:'/A'}]};
  const page={dir:'/A',page:1,items:[{...item,path:'/A/clip.mp4',credential:'private'}]};
  expect(await runner(token,{...finish,pages:[{...page,dir:'/C'}]})).toBeNull();
  expect(await runner(token,{...finish,pages:[{...page,dir:'/B'}]})).toBeNull();
  expect(await runner(token,{...finish,pages:[page]})).toEqual({ok:true});
  const result=await transfer(current,{op:'poll',job});
  expect(result).toMatchObject({pages:[{dir:'/A',page:1,items:[{id:item.id}]}]});
  expect(JSON.stringify(result)).not.toContain('private');
  await expect(transfer(current,{...first,op:'start'})).rejects.toThrow();
});
