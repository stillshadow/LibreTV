import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {execute} from './yingge-runner.mjs';

// Uses check-private's loopback-only Worker and ephemeral signed desktop.
export async function checkGuest({call,get,post,admin,identity,siteA,siteB,state,view}){
  const directory='/apps/bdpan/池边影的影视小站',folder='9007199254740995';
  const siteOwner=identity('42',siteA,[directory]),account=siteOwner.id;
  const token=crypto.randomBytes(32).toString('hex');
  const code=Buffer.from(folder+'.'+crypto.createHash('sha256').update(token).digest('hex')).toString('base64url');
  const desktop=async(op,extra={})=>{
    const response=await post('/api/pan/'+op,{account,...extra},siteOwner.cookie);
    assert.equal(response.status,200,'desktop '+op);
    return response.json();
  };
  const run=async(data,expected=200)=>{
    const res=await call('/api/runner',{method:'POST',body:JSON.stringify(data),
      headers:{authorization:'Bearer '+token,'content-type':'application/json'}});
    assert.equal(res.status,expected,'runner '+data.op);
    return res.json();
  };
  const claim=()=>run({op:'claim',browse:true,guest:true});
  assert.equal(view.host.enabled,false);
  await desktop('transfer',{op:'pair',code});
  const {link}=await desktop('host-link',{hostRevision:view.host.revision});
  const enable={action:'host',op:'connect',revision:view.revision,hostRevision:view.host.revision,link};
  assert.equal((await post('/api/owner',enable,siteA)).status,403);
  const connect=await admin(enable);
  assert.equal(connect.status,200);
  const active=await connect.json();
  assert.equal(active.host.enabled,true);assert.equal(active.host.online,false);
  assert.equal((await admin(enable)).status,409);
  assert(!JSON.stringify(active).includes(link));
  await claim();
  const guest=await state(siteB),other=await state(siteA);
  assert.equal(guest.guest,true);assert.equal(guest.online,true);
  assert.notEqual(guest.account.id,account);assert.notEqual(guest.account.id,other.account.id);
  assert.equal((await state(siteOwner.cookie)).account.id,account);
  const send=async(action,data)=>{
    const res=await post('/api/pan/'+action,{account:guest.account.id,...data},siteB);
    assert.equal(res.status,200,'guest '+action+' '+(data.op||''));
    return res;
  };
  const transfer=async body=>(await send('transfer',body)).json();
  const result=await send('search',{query:'家庭试播',progressive:true});
  const rows=(await result.text()).trim().split('\n').map(s=>JSON.parse(s));
  const {ticket,automatic}=rows.at(-1);
  assert(ticket&&automatic);
  for(let i=0;i<2;i++){
    const result=await (await send('refine',{ticket,automatic})).json();
    assert.deepEqual(result,{order:[0,1],light:1,aliases:['家庭样片']});
  }
  assert.equal(rows[0].share.permit,rows.at(-1).items[0].permit);
  const share=rows[0].share;
  assert(share.permit);
  const source={url:share.url,password:share.password,permit:share.permit};
  const browse=await transfer({op:'browse',...source});
  const video={fs_id:'9007199254740996',name:'测试.mp4',path:'/测试.mp4',size:12,is_dir:false};
  let selected=0,created=false;
  const fakeCLI=async(...cmd)=>{
    if(cmd[0]==='ls'&&cmd[1]===directory+'/')return created?[{fs_id:'500',path:directory+'/访客点播',isdir:true}]:[];
    if(cmd[0]==='ls')return [{fs_id:folder,path:directory,isdir:true}];
    if(cmd[0]==='mkdir'){assert.equal(cmd[1],directory+'/访客点播');created=true;return {}}
    if(cmd[1]==='list')return {count:2,page:1,has_more:false,items:[video,
      {...video,fs_id:'9007199254740997',name:'预告.mp4',path:'/预告.mp4'}]};
    assert.equal(cmd[1],'select');assert.equal(cmd[cmd.indexOf('--fsid')+1],video.fs_id);
    assert(cmd.at(-1).startsWith(directory+'/访客点播/影阁-'));
    selected++;
    return {status:'submitted',task_id:'1000'};
  };
  async function processJob(id){
    const job=await claim();
    assert.equal(job.job,id);assert(job.task.guest);
    const reply=await execute(job,fakeCLI,op=>run({op,job:id}));
    await run({op:'finish',job:id,...reply});
    return transfer({op:'poll',job:id});
  }
  const list=await processJob(browse.job);
  const tickets=list.items.map(item=>item.analysis);
  assert.equal(tickets.length,2);assert(tickets.every(t=>typeof t==='string'));
  assert.equal((await post('/api/pan/organize',{tickets,account:other.account.id},siteA)).status,502);
  for(let i=0;i<2;i++){
    const advice=await (await send('organize',{tickets,automatic:true})).json();
    assert.equal(advice.main,0);assert.deepEqual(advice.extras,[1]);
  }
  assert.equal((await (await admin({action:'status'})).json()).ai.used,2);
  assert.equal(selected,0);assert.equal(created,false);
  const {id:select,choice,size,name}=list.items[0];
  const write={...source,select,choice,size,name,op:'start',confirm:true};
  const queued=await transfer(write);
  const {file}=await processJob(queued.job);
  assert.equal(created,true);
  assert.equal(file.id,'9007199254740998');
  assert.equal((await transfer(write)).file.id,file.id);assert.equal(selected,1);
  const query='?account='+guest.account.id+'&id='+file.id;
  assert.equal((await get('/api/pan/files'+query,siteB)).status,403);
  assert.equal((await get('/api/pan/media'+query+'&download=1',siteB)).status,403);
  assert.equal((await get('/api/pan/media?account='+other.account.id+'&id='+file.id,siteA)).status,403);
  const bytes=await call('/api/pan/media'+query,{headers:{cookie:siteB,range:'bytes=1-2'}});
  assert.equal(bytes.status,206);
  assert.deepEqual(Array.from(new Uint8Array(await bytes.arrayBuffer())),[5,7]);
  const playlist=await get('/api/pan/playlist'+query+'&quality=720',siteB);
  assert.equal(playlist.status,200);
  const lines=(await playlist.text()).split('\n');
  assert(!lines.some(line=>line.includes('pcs.baidu.com')));
  const part=lines.find(line=>line.startsWith('/api/pan/segment'));
  assert(part);
  assert.equal((await get(part,siteB)).status,200);
  assert.equal((await get(part,siteA)).status,409);
  await send('progress',{id:file.id,name,position:24,duration:42,source:{share,videoId:select}});
  assert.equal((await (await get('/api/pan/history?account='+guest.account.id,siteB)).json()).items[0].position,24);
  assert.equal((await admin({action:'host',op:'disable',revision:view.revision,hostRevision:active.host.revision})).status,200);
  assert.equal((await get(part,siteB)).status,401);
  assert.equal((await state(siteB)).account,null);
  console.log('PASS packaged guest Worker, signed owner, AI search and directory cache, runner handshake, scoped video, Range + HLS and revocation.');
}
