// Local-only acceptance test against the built Worker and disposable D1.
import {unstable_dev} from 'wrangler';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const password=randomUUID();
const worker=await unstable_dev('.open-next/worker.js',{config:'wrangler.jsonc',local:true,persist:false,ip:'127.0.0.1',port:0,
  logLevel:'error',vars:{PASSWORD:password,PROXY_SECRET:randomUUID(),DEFAULT_SOURCES:'[]'},
  experimental:{forceLocal:true,disableExperimentalWarning:true,disableDevRegistry:true,watch:false,showInteractiveDevSession:false}});
try{
  const origin='http://127.0.0.1:'+worker.port;
  const call=(path,options)=>fetch(origin+path,options);
  const list=async()=>{
    const res=await call('/api/screening');
    assert.equal(res.status,200,'D1 catalogue');
    return res.json();
  };
  const initial=await list();
  assert.equal(initial.films.length,2);
  for(const film of initial.films){
    const part=await call(film.src,{headers:{range:'bytes=0-511'}});
    assert.equal(part.status,206);assert.match(part.headers.get('content-range'),/^bytes 0-511\//);
    assert.match(part.headers.get('content-type'),/video\/mp4/);
    const bytes=Buffer.from(await part.arrayBuffer());assert.equal(bytes.length,512);
    assert.equal(bytes.subarray(4,8).toString(),'ftyp');
    const tail=await call(film.src,{headers:{range:'bytes=-32'}});
    assert.equal(tail.status,206);assert.equal((await tail.arrayBuffer()).byteLength,32);
    assert.equal((await call(film.src,{headers:{range:'bytes=40000000-'}})).status,416);
  }
  const admin='/api/screening?manage=1';
  assert.equal((await call(admin)).status,401);
  const login=await call('/api/auth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password})});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const headers={'content-type':'application/json',cookie,origin,'sec-fetch-site':'same-origin','x-screening-action':'publish'};
  const edit=(data)=>call('/api/screening',{method:'POST',headers,body:JSON.stringify(data)});
  initial.films[0].visible=false;
  assert.equal((await edit(initial)).status,200);
  assert.equal((await edit(initial)).status,409);
  assert.equal((await list()).films.length,1);
  const changed=await (await call(admin,{headers})).json();
  assert.equal(changed.films.length,2);
  changed.films[0].visible=true;
  assert.equal((await edit(changed)).status,200);assert.equal((await list()).films.length,2);
  console.log('Local Worker: video ranges, guest isolation, login, D1 publication, conflict and restoration passed.');
}finally{await worker.stop()}
