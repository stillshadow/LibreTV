// Exercise the packaged Worker, isolated D1, two clients and simulated CMS / HLS.
import {unstable_dev} from 'wrangler';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import net from 'node:net';
import {once} from 'node:events';

const portProbe=net.createServer();
portProbe.listen(0,'127.0.0.1');await once(portProbe,'listening');
const port=portProbe.address().port;
await new Promise(resolve=>portProbe.close(resolve));
const origin='http://127.0.0.1:'+port;
// Wrangler rewrites the upstream Host to the configured custom domain.
// All fetches below still go to the loopback listener.
const workerOrigin='http://tv.stillshadow.com';
const password=crypto.randomUUID(),secret=crypto.randomUUID();
const device=crypto.generateKeyPairSync('ed25519');
const publicBytes=key=>key.publicKey.export({type:'spki',format:'der'});
const fingerprint=crypto.createHash('sha256').update(publicBytes(device)).digest('hex');
const worker=await unstable_dev('scripts/screen-worker-fixture.mjs',{config:'wrangler.jsonc',local:true,persist:false,
  ip:'127.0.0.1',port,logLevel:'error',vars:{
    PASSWORD:password,PROXY_SECRET:secret,COOKIE_SECURE:'false',
    YINGGE_ACCESS_D1:'1',YINGGE_OWNER_ORIGIN:workerOrigin,YINGGE_OWNER_FINGERPRINT:fingerprint,
  },experimental:{forceLocal:true,disableExperimentalWarning:true,disableDevRegistry:true,watch:false,showInteractiveDevSession:false}});
try {
  const call=(path,options)=>fetch(origin+path,{redirect:'manual',...options});
  const get=(path,cookie)=>call(path,{headers:{cookie}});
  const post=(path,data,cookie='')=>call(path,{method:'POST',body:JSON.stringify(data),headers:{
    'content-type':'application/json',origin,cookie,'sec-fetch-site':'same-origin'}});
  const login=async password=>{
    const res=await post('/api/auth',{password});
    assert.equal(res.status,200,'password accepted');
    const cookies=res.headers.getSetCookie();
    const site=cookies.find(line=>line.startsWith('ltv_session='));
    assert.match(site,/HttpOnly/i);assert.match(site,/SameSite=lax/i);
    assert.ok(cookies.find(line=>line.startsWith('yingge_pan=;')));
    return site.split(';')[0];
  };
  const admin=(input,{key=device,time=Date.now(),alter,headers={}}={})=>{
    const body=JSON.stringify(input);
    const signature=crypto.sign(null,Buffer.from('POST\n'+workerOrigin+'/api/owner\n'+time+'\n'+body),key.privateKey);
    return call('/api/owner',{method:'POST',body:alter||body,headers:{
      'content-type':'application/json','x-yingge-time':String(time),
      'x-yingge-device':publicBytes(key).toString('base64url'),'x-yingge-signature':signature.toString('base64url'),...headers}});
  };
  const read=async r=>{const data=await r.json();assert.equal(r.status,200,'Request '+new URL(r.url).pathname+' '+JSON.stringify(data.error));return data};
  const check=async (data,opts)=>read(await admin(data,opts));
  const screen=async(cookie,body)=>read(await post('/api/screen',body,cookie));
  const view=cookie=>screen(cookie,{action:'view'});
  const firstCookie=res=>res.headers.getSetCookie().find(row=>row.startsWith('yingge_profile=')).split(';')[0];
  const status=await read(await get('/api/status',''));
  assert.equal(status.onlineCinema,true);assert.equal(status.verified,false);
  assert.equal((await post('/api/screen',{action:'view'})).status,401);
  assert.equal((await post('/api/media',{})).status,405);
  for(const path of ['/api/search','/api/runner','/api/pan/state','/api/settings-sync','/api/history','/api/proxy','/watch']){
    assert.equal((await get(path,'')).status,404,path+' is not routable');
  }
  const a=await login(password),b=await login(password);
  assert.notEqual(a,b);
  assert.equal((await admin({action:'status'},{headers:{cookie:a}})).status,403);
  assert.equal((await admin({action:'status'},{alter:'{}'})).status,403);
  assert.equal((await admin({action:'status'},{time:Date.now()-95000})).status,403);
  assert.equal((await admin({action:'status'},{key:crypto.generateKeyPairSync('ed25519')})).status,403);
  assert.equal((await post('/api/owner',{action:'sources'},a)).status,403);
  const owner=await check({action:'status'});
  const revision=owner.revision;
  assert.equal(owner.sources.active,1);
  const sourceInput={action:'sources',revision,catalogRevision:owner.sources.revision,op:'add',kind:'cms',name:'一号',url:'https://example.com/vod?secret=catalog-secret'};
  const result=await check(sourceInput);
  assert.equal(result.sources.active,2);
  assert.equal((await admin(sourceInput)).status,409);
  assert(!JSON.stringify(result).includes('catalog-secret'));
  const second=await check({...sourceInput,catalogRevision:result.sources.revision,kind:'subscription',name:'订阅',url:'https://example.com/subscription'});
  const sub=second.sources.items.find(v=>v.kind==='subscription');
  assert.equal(second.sources.active,3);
  const after=await check({action:'sources',revision,catalogRevision:second.sources.revision,op:'enable',id:sub.id,enabled:false});
  assert.equal(after.sources.active,2);
  const av=await view(a),bv=await view(b);
  assert.notEqual(av.member.id,bv.member.id);assert.deepEqual(av.sources,bv.sources);
  assert(!JSON.stringify(av.sources).includes('example.com'));
  const viewer=av.member.id,source=av.sources.find(r=>r.kind==='cms').id;
  const filmRequest={action:'films',viewer,source,query:'家庭样片'};
  const {films}=await screen(a,filmRequest);
  assert(!JSON.stringify(films).includes('example.com'));
  const film=films[0];
  assert.equal(film.lines.length,2);
  assert.equal(film.lines[0].episodes.length,2);
  assert.equal(film.lines[0].episodes[0].key,film.lines[1].episodes[0].key);
  assert.equal((await post('/api/screen',{...filmRequest,source:'ignored'},a)).status,404);
  const ticket=film.lines[0].episodes[0].ticket;
  const sample=await screen(a,{action:'measure',viewer,ticket});
  assert.equal(sample.measured,true);assert.equal(sample.width,3840);assert.equal(sample.height,1714);
  const encrypted=await screen(a,{action:'measure',viewer,ticket:film.lines[0].episodes[1].ticket});
  assert.equal(encrypted.measured,true);assert.equal(encrypted.width,3840);assert.equal(encrypted.height,1714);
  const target='/api/media?t='+ticket;
  assert.equal((await get(target,'')).status,401);
  assert.equal((await get(target,b)).status,403);
  assert.equal((await get('/api/media?t=https://example.com',a)).status,403);
  const master=await (await get(target,a)).text();
  assert(!master.includes('example.com'));assert.match(master,/3840x1714/);
  const child=master.split('\n').find(l=>l.startsWith('/api/media?'));
  const playlist=await (await get(child,a)).text();
  assert.match(playlist,/URI="\/api\/media\?t=/);
  const part=playlist.split('\n').find(l=>l.startsWith('/api/media?'));
  const range=await call(part,{headers:{cookie:a,range:'bytes=1-3'}});
  assert.equal(range.status,206);assert.equal(range.headers.get('content-range'),'bytes 1-3/15');
  assert.deepEqual([...new Uint8Array(await range.arrayBuffer())],[69,223,163]);
  assert.equal((await call(part,{headers:{cookie:a,range:'bytes=0-1,3-4'}})).status,416);
  assert.equal((await get(film.poster,a)).headers.get('content-type'),'image/png');
  const stats=await check({action:'audit',id:source,revision,query:'家庭样片'});
  assert.equal(stats.uhd,1);assert(!JSON.stringify(stats).includes('家庭样片'));
  const ranking=await check({action:'audit',id:source,revision,query:''});
  assert.equal(ranking.uhd,1);
  assert.equal((await view(a)).sources[0].id,source);
  const {key,title,type,year,id}=film;
  const video={key,title,type,year,id,source,episode:'ep1',line:film.lines[0].key,label:'第01集',time:88,duration:4500};
  const update={action:'write',viewer,key:'play:'+key,value:video,rev:0};
  assert.equal((await screen(a,update)).entry.rev,1);
  assert.equal((await post('/api/screen',update,b)).status,409);
  assert.equal((await view(b)).entries.length,0);
  const profile=await post('/api/screen',{action:'member',viewer,op:'create',name:'甲',adopt:true},a);
  const memberA=a+'; '+firstCookie(profile),{code}=await read(profile);
  const mine=await view(memberA);
  assert.equal(mine.entries[0].value.time,88);assert.equal((await view(a)).entries.length,0);
  assert.equal((await post('/api/screen',{...update,rev:1},memberA)).status,409);
  assert.equal((await post('/api/screen',{action:'member',op:'join',code:'0'.repeat(24),viewer:bv.member.id},b)).status,403);
  const loginB=await post('/api/screen',{action:'member',op:'join',code,viewer:bv.member.id},b);
  const memberB=b+'; '+firstCookie(loginB);
  assert.equal((await view(memberB)).member.id,mine.member.id);
  assert.equal((await view(b+'; '+firstCookie(profile))).member.id,bv.member.id);
  const changed={...update,viewer:mine.member.id,value:{...video,time:165},rev:1};
  assert.equal((await screen(memberB,changed)).entry.rev,2);
  assert.equal((await post('/api/screen',changed,memberA)).status,409);
  for(const [key,value] of [['fav:'+film.key,video],['query:测试','测试'],['settings',{preference:'quality',intro:3,outro:10,next:true}]]){
    await screen(memberA,{...changed,key,value,rev:0});
  }
  const synced=await view(memberB);
  assert.equal(synced.entries.length,4);assert.equal(synced.entries.find(r=>r.key===update.key).value.time,165);
  assert(!JSON.stringify(synced).includes(code));
  const third=await post('/api/screen',{action:'member',viewer:mine.member.id,op:'create',name:'乙',adopt:true},memberB);
  const other=b+'; '+firstCookie(third);
  assert.equal((await view(other)).entries.length,0);
  const newPassword=crypto.randomUUID();
  const locked=await check({action:'password',revision,password:newPassword});
  assert.equal((await get(target,a)).status,401);
  assert.equal((await post('/api/screen',{action:'view'},memberB)).status,401);
  assert.equal((await post('/api/auth',{password})).status,401);
  const fresh=await login(newPassword);
  const switched=await post('/api/screen',{action:'member',op:'join',code,viewer:(await view(fresh)).member.id},fresh);
  assert.equal((await view(fresh+'; '+firstCookie(switched))).entries.length,4);
  await check({action:'revoke',revision:locked.revision});
  assert.equal((await post('/api/screen',{action:'view'},fresh)).status,401);
  console.log('PASS private site, source administration, HLS and Range playback, measured 4K, guest isolation, member sync, revision conflicts, logout and password rotation');
} finally {
  await worker.stop();
}
