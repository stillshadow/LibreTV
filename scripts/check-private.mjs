// Exercise the packaged Worker with an isolated, in-memory D1 and synthetic
// OAuth results. No requests to Baidu or the deployed website.
import {unstable_dev} from 'wrangler';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import net from 'node:net';
import {once} from 'node:events';
import {checkGuest} from './check-guest.mjs';
const guestMode=process.argv.includes('--guest');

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
const worker=await unstable_dev(guestMode?'scripts/guest-worker-fixture.mjs':'.open-next/worker.js',{config:'wrangler.jsonc',local:true,persist:false,
  ip:'127.0.0.1',port,logLevel:'error',vars:{
    PASSWORD:password,PROXY_SECRET:secret,BAIDU_APP_KEY:'fixture',BAIDU_APP_SECRET:'fixture',
    ...(guestMode?{HAISOU_API_KEY:'fixture'}:{}),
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
  const identity=(uk,site,paths=['/池边影的影视小站','/不应出现在网页的资料'])=>{
    const key=crypto.createHash('sha256').update('yingge-pan-v1:'+secret).digest();
    const id=crypto.createHmac('sha256',key).update('baidu:'+uk).digest('hex');
    const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from('yingge-site:'+site.slice(site.indexOf('=')+1)));
    const payload=JSON.stringify({expires:Date.now()+300000,token:crypto.randomUUID(),account:{
      id,name:'同名用户',membership:0,paths}});
    const data=Buffer.concat([cipher.update(payload,'utf8'),cipher.final()]);
    const pan='yingge_pan='+Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');
    return {id,pan,cookie:site+'; '+pan};
  };
  const first=await call('/api/status');
  assert.equal(first.status,200,'read site access');assert.equal((await first.json()).verified,false);
  for(const path of ['/','/?desktop=1','/?view=manage','/?legacy=1']){
    const page=await call(path);assert.equal(page.status,200);
    assert.doesNotMatch(await page.text(),/放映厅|上架影片|screening\/gran/);
  }
  for(const path of ['/screening/gran.mp4','/api/screening','/api/screening/media?id=gran','/api/history',
    '/api/settings-sync','/api/publish','/api/proxy','/api/search','/watch','/live','/_legacy/watch']){
    assert.equal((await call(path)).status,404,path);
  }
  assert.equal((await call('/api/pan/state')).status,401);
  assert.equal((await post('/api/auth',{password:'incorrect'})).status,401);
  const siteA=await login(password),siteB=await login(password);
  assert.notEqual(siteA,siteB);
  const a=identity('9007199254740992',siteA),b=identity('9007199254740993',siteB);
  assert.equal((await post('/api/pan/transfer',{op:'status',account:a.id},b.cookie)).status,409);
  const coldRunner=await call('/api/runner',{method:'POST',body:JSON.stringify({op:'claim'}),
    headers:{authorization:'Bearer '+'a'.repeat(64),'content-type':'application/json'}});
  assert.equal(coldRunner.status,403,'unpaired before anyone has opened search');
  const deviceState=await post('/api/pan/transfer',{op:'status',account:a.id},a.cookie);
  assert.equal(deviceState.status,200);
  assert.equal((await deviceState.json()).paired,false);
  assert.equal((await post('/api/runner',{op:'claim'},a.cookie)).status,403);
  const unknown=await call('/api/runner',{method:'POST',body:JSON.stringify({op:'claim'}),
    headers:{authorization:'Bearer '+'a'.repeat(64),'content-type':'application/json'}});
  assert.equal(unknown.status,403);
  const state=async cookie=>(await get('/api/pan/state',cookie)).json();
  assert.equal((await state(siteA)).account,null);
  assert.equal((await state(siteB+'; '+a.pan)).account,null);
  assert.deepEqual((await state(a.cookie)).account.paths,['/池边影的影视小站']);
  assert.equal((await post('/api/pan/search',{query:'test'},siteA)).status,401);
  assert.equal((await get('/api/pan/media?account='+a.id+'&id=123',b.cookie)).status,409);
  const progress=(subject,position)=>({account:subject.id,id:'123',name:'private-'+position+'.mp4',position,duration:180});
  const history=async subject=>(await (await get('/api/pan/history?account='+subject.id,subject.cookie)).json()).items;
  const share={id:'1fixture',url:'https://pan.baidu.com/s/1fixture',password:'dB12',title:'第二季 测试',size:100};
  const favorites=async subject=>(await (await get('/api/pan/favorites?account='+subject.id,subject.cookie)).json()).items;
  const favorite=(subject,saved=true)=>post('/api/pan/favorite',{account:subject.id,share,saved},subject.cookie);
  assert.equal((await favorite(a)).status,200);
  assert.equal((await favorite(a)).status,200);
  assert.deepEqual(await favorites(a),[share]);
  assert.deepEqual(await favorites(b),[]);
  assert.equal((await post('/api/pan/favorite',{account:a.id,share,saved:false},b.cookie)).status,409);
  assert.equal((await get('/api/pan/favorites?account='+b.id,a.cookie)).status,409);
  assert.equal((await post('/api/pan/favorite',{account:a.id,share:{...share,url:'https://other.example/s/id'},saved:true},a.cookie)).status,400);
  const source={share,videoId:'90071992547409921'};
  assert.equal((await post('/api/pan/progress',{...progress(a,11),source},a.cookie)).status,200);
  assert.equal((await post('/api/pan/progress',progress(a,12),a.cookie)).status,200);
  assert.equal((await post('/api/pan/progress',progress(b,28),b.cookie)).status,200);
  assert.equal((await post('/api/pan/progress',progress(a,68),b.cookie)).status,409);
  assert.equal((await post('/api/pan/remove-history',progress(b,27),a.cookie)).status,409);
  assert.equal((await get('/api/pan/history?account='+b.id,a.cookie)).status,409);
  assert.equal((await history(a))[0].position,12);assert.equal((await history(b))[0].position,28);
  assert.deepEqual((await history(a))[0].source,source);
  assert.equal((await history(b))[0].source,undefined);
  assert.equal((await favorite(b)).status,200);
  assert.equal((await favorite(b,false)).status,200);
  assert.deepEqual(await favorites(b),[]);
  assert.deepEqual(await favorites(a),[share]);
  assert.equal((await post('/api/pan/logout',{account:b.id},a.cookie)).status,409);
  const status={action:'status'};
  assert.equal((await post('/api/owner',status,a.cookie)).status,403);
  assert.equal((await admin(status,{key:crypto.generateKeyPairSync('ed25519')})).status,403);
  assert.equal((await admin(status,{time:Date.now()-120000})).status,403);
  assert.equal((await admin(status,{headers:{origin}})).status,403);
  assert.equal((await admin(status,{alter:'{"action":"revoke"}'})).status,403);
  const snapshot=await admin(status);assert.equal(snapshot.status,200,'paired workstation');
  const view=await snapshot.json();assert.deepEqual(view.counts,{accounts:2,records:2});
  assert.doesNotMatch(JSON.stringify(view),/private-|同名用户|verifier/);
  assert.equal(view.ai.enabled,false);
  const setting={action:'rank',revision:view.revision,aiRevision:view.ai.revision,key:'sk-'+crypto.randomBytes(16).toString('hex'),
    remove:false,limit:guestMode?6:2,automatic:true,organize:true};
  assert.equal((await post('/api/owner',setting,a.cookie)).status,403);
  assert.equal((await admin({...setting,key:'bad'})).status,400);
  const configured=await admin(setting);assert.equal(configured.status,200);
  const statusAI=await configured.json();assert.equal(statusAI.ai.enabled,true);
  assert.equal(statusAI.ai.limit,setting.limit);assert(!JSON.stringify(statusAI).includes(setting.key));
  assert(statusAI.ai.automatic&&statusAI.ai.organize);
  if(guestMode)await checkGuest({call,get,post,admin,identity,siteA,siteB,state,view:statusAI});
  assert.equal((await admin(setting)).status,409);
  assert.equal((await get('/api/pan/state',a.cookie)).status,200);
  assert.equal((await post('/api/pan/refine',{account:b.id,ticket:'bad'},a.cookie)).status,409);
  assert.equal((await post('/api/pan/refine',{account:a.id,ticket:'bad'},a.cookie)).status,502);
  const removed=await admin({...setting,aiRevision:statusAI.ai.revision,remove:true,key:''});
  assert.equal(removed.status,200);assert.equal((await removed.json()).ai.enabled,false);
  const change={action:'password',revision:view.revision,password:crypto.randomUUID()};
  assert.equal((await admin({...change,password:'short'})).status,400);
  const saved=await admin(change);assert.equal(saved.status,200,'rotate password');
  assert.equal((await admin(change)).status,409,'stale revision');
  assert.equal((await post('/api/auth',{password})).status,401);
  assert.equal((await get('/api/pan/state',a.cookie)).status,401);
  assert.equal((await get('/api/pan/history?account='+b.id,b.cookie)).status,401);
  const returning=identity('9007199254740992',await login(change.password));
  assert.equal((await history(returning))[0].position,12);
  assert.equal((await post('/api/pan/remove-history',{account:returning.id,id:'123'},returning.cookie)).status,200);
  assert.deepEqual(await history(returning),[]);
  assert.deepEqual(await favorites(returning),[share]);
  assert.equal((await favorite(returning,false)).status,200);
  assert.deepEqual(await favorites(returning),[]);
  const other=identity('9007199254740993',await login(change.password));
  assert.equal((await history(other))[0].position,28);
  const revoke={action:'revoke',revision:(await saved.json()).revision};
  assert.equal((await admin(revoke)).status,200);
  assert.equal((await get('/api/pan/state',other.cookie)).status,401);
  const verified=await login(change.password);
  const logout=await call('/api/auth',{method:'DELETE',headers:{cookie:verified,origin}});
  assert.equal(logout.status,200);
  for(const name of ['ltv_session','yingge_pan','yingge_oauth_state']){
    assert.ok(logout.headers.getSetCookie().some(value=>value.startsWith(name+'=;')&&/Max-Age=0/.test(value)));
  }
  console.log('Private Worker passed: access gate, two accounts, isolated D1 favorites, source links and progress, device signatures, password rotation, conflicts and revocation.');
} finally {await worker.stop()}
