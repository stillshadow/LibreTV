import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execute,folderId} from './yingge-runner.mjs';
const root='/apps/bdpan/池边影的影视小站';
const folder='9007199254740997',video={fs_id:'9007199254740999',path:'/clip.mp4',name:'clip.mp4',is_dir:false,size:3};
const task={url:'https://pan.baidu.com/s/fixture',password:'abcd',dir:'',page:1,select:'',dest:root+'/影阁-'+'1'.repeat(20)};
function cli(items){
  const calls=[];
  const run=async(...args)=>{
    calls.push(args);
    if(args[0]==='ls')return [{fs_id:folder,path:args[1]===root+'/'?root+'/访客点播':root,isdir:true}];
    if(args[1]==='list')return {page:1,has_more:false,count:items.length,items};
    if(args[1]==='select')return {status:'submitted'};
    throw Error();
  };
  return {calls,run};
}
test('pairing checks the parent entry for a populated library and rejects ambiguous identities',async()=>{
  const directory={fs_id:folder,fsid:folder,path:root,isdir:1};
  const child={...directory,path:root+'/movie',fs_id:'45'};
  assert.equal(await folderId(async(...args)=>{
    assert.deepEqual(args,['ls','/apps/bdpan/','--limit','1000']);
    return [child,directory];
  }),folder);
  for(const rows of [[child],[directory,directory],[{...directory,fsid:'12'}],[{...directory,isdir:0}]]){
    await assert.rejects(folderId(async()=>rows));
  }
});
test('browsing a single video never submits a transfer',async()=>{
  const {calls,run}=cli([video]);
  const result=await execute({task:{...task,browse:true},folder},run);
  assert.equal(result.phase,'choose');
  assert.equal(result.items[0].id,video.fs_id);
  assert.equal(calls.some(c=>c[1]==='select'),false);
});
test('guest saves are single-file, bound to the listing and gated by a live commit',async()=>{
  const dest=root+'/访客点播/影阁-'+'a'.repeat(20);
  const guest={...task,guest:true,dest,select:video.fs_id,expected:{name:video.name,size:video.size}};
  const {calls,run}=cli([video]);
  const ok=async()=>({ok:true});
  for(const patch of [{select:''},{dest:task.dest},{dest:root+'/访客点播/../private'},{expected:{name:'other.mp4',size:3}},
    {expected:{name:video.name,size:4}},{guest:false}]){
    await assert.rejects(execute({task:{...guest,...patch},folder},run,ok));
  }
  await assert.rejects(execute({task:guest,folder},run));
  await assert.rejects(execute({task:guest,folder},run,async()=>null));
  assert.equal(calls.filter(c=>c[1]==='select').length,0);
  const confirmed=await execute({task:guest,folder},run,ok);
  assert.equal(confirmed.phase,'submitted');
  assert.deepEqual(calls.filter(c=>c[1]==='select'),[['transfer','select',task.url,'-p','abcd','--fsid',video.fs_id,'-d',dest]]);
});
test('the first confirmed guest request prepares only the fixed guest directory and stops on any ambiguity',async()=>{
  const guest={...task,guest:true,dest:root+'/访客点播/影阁-'+'2'.repeat(20),select:video.fs_id,
    expected:{name:video.name,size:video.size}};
  const {calls,run}=cli([video]);
  let made=false,allow=false;
  const commands=[];
  const fake=async(...args)=>{
    if(args[0]==='ls'&&args[1]===root+'/')return made?[{path:root+'/访客点播',isdir:true}]:[];
    if(args[0]==='mkdir'){commands.push(args);made=allow;return {}}
    return run(...args);
  };
  await assert.rejects(execute({task:guest,folder},fake,async()=>null));
  assert.equal(commands.length,0);
  const ok=async()=>({ok:true});
  assert.equal((await execute({task:guest,folder},fake,ok)).phase,'unprepared');
  assert(!calls.some(c=>c[1]==='select'));
  allow=true;
  assert.equal((await execute({task:guest,folder},fake,ok)).phase,'submitted');
  assert.deepEqual(commands,[['mkdir',root+'/访客点播'],['mkdir',root+'/访客点播']]);
  assert.equal(calls.filter(c=>c[1]==='select').length,1);
});
test('sends exactly one selected video to the scoped directory and waits for confirmation',async()=>{
  const {calls,run}=cli([video]);
  const result=await execute({task,folder},run);
  assert.equal(result.phase,'submitted');
  assert.deepEqual(calls.filter(c=>c[1]==='select'),[['transfer','select',task.url,'-p','abcd','--fsid',video.fs_id,'-d',task.dest]]);
});
test('requires a choice for episodes and accepts only a file on the inspected page',async()=>{
  const {run,calls}=cli([video,{...video,fs_id:'100',path:'/second.mp4',name:'second.mp4'}]);
  assert.equal((await execute({task,folder},run)).phase,'choose');
  await assert.rejects(execute({task:{...task,select:'404'},folder},run));
  assert.equal(calls.some(c=>c[1]==='select'),false);
  assert.equal((await execute({task:{...task,select:'100'},folder},run)).item.name,'second.mp4');
});
test('rejects other accounts, unsafe links, unrelated destinations and a directory switch before saving',async()=>{
  const {run,calls}=cli([video]);
  await assert.rejects(execute({task,folder:'456'},run));
  for(const patch of [{url:'https://evil.test/s/test'},{dest:root+'/../other'},{dir:'/a/../b'},{select:'0'}]){
    await assert.rejects(execute({task:{...task,...patch},folder},run));
  }
  let n=0;
  await assert.rejects(execute({task,folder},(...args)=>args[0]==='ls'&&++n===2?[]:run(...args)));
  assert.equal(calls.some(c=>c[1]==='select'),false);
});

test('read-ahead handles a bad sibling without ever selecting a video',async()=>{
  const calls=[];
  const run=async(...args)=>{
    calls.push(args);
    if(args[0]==='ls')return [{fs_id:folder,path:root,isdir:true}];
    const dir=args.includes('--source-dir')?args[args.indexOf('--source-dir')+1]:'';
    if(dir==='/B')throw Error('unavailable');
    const items=dir?[{...video,path:'/A/clip.mp4'}]:['A','B'].map((name,i)=>({name,fs_id:String(i+1),path:'/'+name,size:0,is_dir:true}));
    return {page:1,count:items.length,items,has_more:false};
  };
  const result=await execute({task:{...task,browse:true},folder},run);
  assert.equal(result.pages.length,1);
  assert.equal(result.pages[0].items[0].path,'/A/clip.mp4');
  assert.equal(calls.filter(c=>c[0]==='ls').length,1);
  assert.equal(calls.filter(c=>c[1]==='select').length,0);
});
