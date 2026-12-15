import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { GET as status } from '@/app/api/status/route';
import { POST as auth } from '@/app/api/auth/route';
import { POST as owner } from '@/app/api/owner/route';
import { GET, POST } from '@/app/_legacy/api/pan/[action]/route';
import { SESSION_COOKIE, signSession } from './auth';
import { accountId, SESSION, STATE, seal, LIBRARY_PROOF, exchange } from './pan-server';
import { LIBRARY_NAME } from './pan-model';
import { readAccess, sessionScope } from './private-access';

vi.mock('@opennextjs/cloudflare',()=>({getCloudflareContext:vi.fn()}));
const origin='https://fixture.example';
const context=(action:string)=>({params:Promise.resolve({action})});
const primary='/'+LIBRARY_NAME;
const id='9007199254740999';
const file={fs_id:id,path:primary+'/clip.mp4',size:3,isdir:0,dlink:'https://pcs.baidu.com/test'};
const request=(path:string,cookie='',data?:unknown)=>new Request(origin+path,{
  headers:{cookie,origin,'content-type':'application/json'},
  ...(data?{method:'POST',body:JSON.stringify(data)}:{})
});
const site=async()=>SESSION_COOKIE+'='+signSession(sessionScope(await readAccess())).token;
const pan=(site:string,uk:string,expires=Date.now()+60000)=>{
  const account={id:accountId(uk),name:'同名',membership:0,paths:[primary,'/unrelated']};
  const token=seal({token:'synthetic-baidu-token',expires,account},request('/',site));
  return {id:account.id,token:SESSION+'='+token,cookie:site+'; '+SESSION+'='+token};
};
beforeEach(()=>{
  vi.stubEnv('PASSWORD','fixture-password');vi.stubEnv('PROXY_SECRET','fixture');
  vi.stubEnv('BAIDU_APP_KEY','fixture');vi.stubEnv('BAIDU_APP_SECRET','fixture');
  vi.stubEnv('YINGGE_ACCESS_D1','');vi.stubEnv('YINGGE_OWNER_FINGERPRINT','');
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.resetAllMocks()});

it('does not let the old site-wide cookie unlock a personal account or a management route',async()=>{
  const old=SESSION_COOKIE+'='+signSession().token;
  expect((await (await status(request('/api/status',old))).json()).verified).toBe(false);
  expect((await GET(request('/api/pan/state?desktop=1',old),context('state'))).status).toBe(401);
  const current=await site();
  expect((await owner(request('/api/owner?desktop=1',current,{action:'status'}))).status).toBe(403);
  expect((await owner(request('/api/owner',current,{action:'password'}))).status).toBe(403);
});
it('keeps access closed with no password and when the managed database is down',async()=>{
  const previous=await site();
  vi.stubEnv('PASSWORD','');
  expect((await auth(request('/api/auth','',{password:''}))).status).toBe(503);
  expect((await GET(request('/api/pan/state',previous),context('state'))).status).toBe(401);
  vi.stubEnv('PASSWORD','fixture-password');vi.stubEnv('YINGGE_ACCESS_D1','1');
  vi.mocked(getCloudflareContext).mockRejectedValue(Error('unavailable'));
  expect((await status(request('/api/status',previous))).status).toBe(503);
  expect((await auth(request('/api/auth','',{password:'fixture-password'}))).status).toBe(503);
  expect((await GET(request('/api/pan/state',previous),context('state'))).status).toBe(503);
});
it('rejects a cross-origin login or JSON mutation',async()=>{
  const req=request('/api/auth','',{password:'fixture-password'});req.headers.set('origin','https://unrelated.example');
  expect((await auth(req)).status).toBe(403);
  const other=request('/api/pan/progress',await site(),{account:'1'});other.headers.set('origin','https://unrelated.example');
  expect((await POST(other,context('progress'))).status).toBe(403);
});
it('honors OAuth state and binds each returned grant to its own site session',async()=>{
  const one=await site(),two=await site(),mock=vi.fn();
  vi.stubGlobal('fetch',mock);
  const redirect=await GET(request('/api/pan/login',one),context('login'));
  const target=new URL(redirect.headers.get('location')!);
  expect(target.hostname).toBe('pan.baidu.com');
  const state=target.searchParams.get('state');
  const url='/api/pan/callback?code=test&state='+state;
  const denied=await GET(request(url,one),context('callback'));
  expect(denied.headers.get('location')).toContain('panError');
  expect(mock).not.toHaveBeenCalled();
  mock.mockResolvedValueOnce(Response.json({access_token:'private',expires_in:600,authorized_paths:[primary,'/unrelated']}))
    .mockResolvedValueOnce(new Response('{"uk":9007199254740993,"netdisk_name":"同名"}'));
  const callback=await GET(request(url,one+'; '+STATE+'='+state),context('callback'));
  const cookie=callback.headers.getSetCookie().find(value=>value.startsWith(SESSION+'='));
  expect(cookie).toMatch(/HttpOnly/i);
  const token=cookie!.split(';')[0];
  const current=await GET(request('/api/pan/state',one+'; '+token),context('state'));
  const body=await current.json();
  expect(body.account.id).toBe(accountId('9007199254740993'));
  expect(body.account.id).not.toBe(accountId('9007199254740992'));
  expect(body.account.paths).toEqual([primary]);
  expect(JSON.stringify(body)).not.toMatch(/private|unrelated|9007199254740993/);
  const mixed=await GET(request('/api/pan/state',two+'; '+token),context('state'));
  expect((await mixed.json()).account).toBeNull();
});
it('refuses mismatched reads, progress, deletion, search and signout before contacting any provider',async()=>{
  const user=pan(await site(),'1'),other=pan(await site(),'2'),mock=vi.fn();
  vi.stubGlobal('fetch',mock);
  for(const action of ['files','history','favorites','media']){
    const response=await GET(request('/api/pan/'+action+'?id=1&account='+other.id,user.cookie),context(action));
    expect(response.status).toBe(409);
  }
  for(const action of ['progress','favorite','remove-history','logout','search','delete-video','create-library','library-search','transfer']){
    const response=await POST(request('/api/pan/'+action,user.cookie,{account:other.id}),context(action));
    expect(response.status).toBe(409);
  }
  expect(mock).not.toHaveBeenCalled();expect(getCloudflareContext).not.toHaveBeenCalled();
});
it('never reuses a grant after it expires',async()=>{
  const user=pan(await site(),'1',Date.now()-1);
  const result=await GET(request('/api/pan/media?id=1&account='+user.id,user.cookie),context('media'));
  expect(result.status).toBe(401);
});
it('recovers grants after encoding, trailing slashes and long unrelated lists without storing unrelated paths',async()=>{
  for(const path of [primary+'/',encodeURIComponent(primary),'/'+encodeURIComponent(LIBRARY_NAME)]){
    const authorized_paths=[...Array.from({length:25},(_,i)=>'/notes'+i),path];
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(Response.json({data:{access_token:'demo',expires_in:120,authorized_paths}}))
      .mockResolvedValueOnce(Response.json({uk:1})));
    expect((await exchange('code','state')).account.paths).toEqual([primary]);
  }
});
it('recovers an old empty grant through one scoped read, never a create or delete, and cannot reuse proof across logins',async()=>{
  const login=await site(),account={id:accountId('1'),name:'test',membership:0,paths:[]};
  const make=()=>login+'; '+SESSION+'='+seal({token:'mock',expires:Date.now()+60000,account},request('/',login));
  const previous=make();
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({errno:0,list:[]}))
    .mockResolvedValueOnce(Response.json({errno:-9}));
  vi.stubGlobal('fetch',fetcher);
  const state=(cookie:string)=>GET(request('/api/pan/state',cookie),context('state'));
  const result=await state(previous);
  expect(await result.json()).toMatchObject({libraryRoot:primary,canCreate:false,readOnly:true});
  expect(new URL(fetcher.mock.calls[0][0]).searchParams.get('dir')).toBe(primary);
  const proof=result.headers.getSetCookie().find(v=>v.startsWith(LIBRARY_PROOF+'='))!.split(';')[0];
  const recovered=previous+'; '+proof;
  expect((await (await state(recovered)).json()).libraryRoot).toBe(primary);
  const deletion=await POST(request('/api/pan/delete-video',recovered,{account:account.id,id,path:file.path,confirm:true}),context('delete-video'));
  expect(deletion.ok).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(await (await state(make()+'; '+proof)).json()).toMatchObject({libraryRoot:null,libraryError:expect.stringContaining('-9')});
});
it('filters recursive library search to authorized videos and folders and preserves IDs for playback',async()=>{
  const user=pan(await site(),'1');
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({errno:0,list:[file,{...file,path:'/other/clip.mp4'},{...file,path:primary+'/clip.pdf'}]}));
  vi.stubGlobal('fetch',fetcher);
  const result=await POST(request('/api/pan/library-search',user.cookie,{account:user.id,query:'clip'}),context('library-search'));
  expect((await result.json()).items).toEqual([{name:'clip.mp4',size:3,id,path:file.path,folder:false}]);
  expect(new URL(fetcher.mock.calls[0][0]).searchParams.get('dir')).toBe(primary);
});
it('serves authenticated byte ranges without leaking provider headers, URLs or tokens',async()=>{
  const user=pan(await site(),'1');
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(Response.json({errno:0,list:[file]}))
    .mockResolvedValueOnce(new Response(new Uint8Array([2,3]),{status:206,headers:{'content-range':'bytes 1-2/3','set-cookie':'private'}})));
  const req=request('/api/pan/media?id='+id+'&account='+user.id,user.cookie);
  req.headers.set('range','bytes=1-2');
  const response=await GET(req,context('media'));
  expect(response.status).toBe(206);
  expect(response.headers.get('content-range')).toBe('bytes 1-2/3');
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('set-cookie')).toBeNull();
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([2,3]));
});
it('redacts transport details on failed playback',async()=>{
  const user=pan(await site(),'1');
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(Response.json({errno:0,list:[file]}))
    .mockRejectedValueOnce(Error('https://pcs.baidu.com/test?access_token=synthetic-baidu-token')));
  const response=await GET(request('/api/pan/media?id='+id+'&account='+user.id,user.cookie),context('media'));
  expect(response.status).toBe(502);
  expect(await response.text()).not.toMatch(/token|baidu|pcs/);
});

it('streams only relevant validated candidates and excludes unrelated, tiny and archive hits before checking links',async()=>{
  const user=pan(await site(),'445566');
  vi.stubEnv('HAISOU_API_KEY','fixture-search');
  const rows=Array.from({length:30},(_,i)=>({
    title:i===0?'星际穿越 1080p':i===1?'星际穿越 4K':i===2?'星际穿越 压缩包':i===3?'星际穿越':'其他资源 '+i,
    platform:'baidu',sizeBytes:i===3?512:200000000,shareUrl:'https://pan.baidu.com/s/1test'+i,sharePwd:'T123'
  }));
  const mock=vi.fn(async(url:string)=>{
    if(url.includes('/search?'))return Response.json({code:0,result:{items:rows,pagination:{totalPages:4}}});
    if(url.includes('/validate?'))return Response.json({code:0,result:{valid:true,status:'valid'}});
    throw Error('unexpected upstream');
  });
  vi.stubGlobal('fetch',mock);
  const response=await POST(request('/api/pan/search',user.cookie,{query:'星际穿越',account:user.id,progressive:true}),context('search'));
  expect(response.headers.get('content-type')).toContain('application/x-ndjson');
  const lines=(await response.text()).trim().split('\n').map(line=>JSON.parse(line));
  expect(lines).toHaveLength(3);expect(lines[0].share.title).toBe('星际穿越 4K');
  expect(lines[2]).toMatchObject({totalPages:4,filtered:28,validation:{checked:2,valid:2}});
  expect(mock).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(lines)).not.toContain('fixture-search');
});
it('quality selection checks the account and library before requesting an upstream playlist',async()=>{
  const user=pan(await site(),'9911');
  const mock=vi.fn().mockResolvedValueOnce(Response.json({errno:0,list:[{...file,path:'/other/clip.mp4'}]}));
  vi.stubGlobal('fetch',mock);
  const get=(account:string,quality:string)=>GET(request('/api/pan/playlist?id='+id+'&quality='+quality+'&account='+account,user.cookie),context('playlist'));
  expect((await get('another','720')).status).toBe(409);
  expect((await get(user.id,'10000')).status).toBe(400);
  expect((await get(user.id,'720')).status).toBe(502);
  expect(mock).toHaveBeenCalledTimes(1);
  mock.mockResolvedValueOnce(Response.json({errno:0,list:[file]})).mockResolvedValueOnce(
    new Response('#EXTM3U\n#EXTINF:3,\nhttps://media.baidupcs.com/one.ts\n#EXT-X-ENDLIST'));
  const response=await get(user.id,'1080');
  expect(response.status).toBe(200);
  const manifest=await response.text();
  expect(manifest).toContain('/api/pan/segment?account='+user.id);
  expect(manifest).not.toMatch(/synthetic-baidu-token|pcs\.com/);
});
