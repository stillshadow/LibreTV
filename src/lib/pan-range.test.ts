import {afterEach,expect,it,vi} from 'vitest';
import {CLI_LIBRARY} from './pan-model';
import {streamFile,libraryVideo,type PanSession} from './pan-server';
vi.mock('@opennextjs/cloudflare',()=>({getCloudflareContext:vi.fn()}));

const file={fs_id:'4124',path:CLI_LIBRARY+'/fixture.mp4',size:5000,isdir:0,dlink:'https://pcs.baidu.com/download'};
const session=():PanSession=>({account:{id:'fixture',membership:1,name:'fixture',paths:[CLI_LIBRARY]},
  expires:Date.now()+3600000,token:'temporary'});
function setup(){
  vi.useFakeTimers();vi.stubEnv('PROXY_SECRET','test-range');
  const history:string[]=[];
  let reject=false,moved=false;
  const nonce=crypto.randomUUID();
  const fetcher=vi.fn(async(input:URL,init:RequestInit)=>{
    const url=new URL(input);history.push(url.pathname);
    if(url.searchParams.get('method')==='filemetas')return Response.json({errno:0,list:[moved?{...file,path:'/outside/movie.mp4'}:file]});
    if(url.pathname==='/download')return new Response(null,{status:302,headers:{Location:'https://media.baidupcs.com/resource?key=server-only'}});
    if(reject){reject=false;return new Response('expired',{status:403})}
    const start=Number(new Headers(init.headers).get('range')?.split('=')[1]?.split('-')[0]||0);
    return new Response(new Uint8Array(2),{status:206,headers:{'Content-Range':'bytes '+start+'-'+(start+1)+'/5000'}});
  });
  vi.stubGlobal('fetch',fetcher);
  const read=(start=0,cur=session(),play:string=nonce,download=false)=>streamFile(
    new Request('https://example.org/api/pan/media?play='+play,{headers:{range:'bytes='+start+'-'}}),cur,file.fs_id,download);
  const calls=()=>history.filter(path=>path.includes('multimedia')).length;
  return {read,calls,history,fetcher,reject:()=>{reject=true},move:()=>{moved=true}};
}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.unstubAllEnvs()});
it('reuses the final validated redirect only for offset probes, and revalidates on expiry',async()=>{
  const {read,calls,history,move}=setup();
  const first=await read();
  expect(first.headers.get('cache-control')).toContain('no-store');
  expect(JSON.stringify(Object.fromEntries(first.headers))).not.toMatch(/key=|server-only|temporary|baidu/);
  expect(history).toHaveLength(3);
  expect((await read(4040)).status).toBe(206);
  expect(history).toHaveLength(4);expect(calls()).toBe(1);
  await read(0);expect(calls()).toBe(2);
  vi.advanceTimersByTime(15001);move();
  await expect(read(500)).rejects.toThrow('不属于影视库');
  expect(calls()).toBe(3);
});
it('does not cross accounts, credentials, download mode, grants, player instances or guest receipts',async()=>{
  const {read,calls}=setup(),s=session();
  await read();
  await read(8,{...s,account:{...s.account,id:'other'}});
  await read(8,{...s,token:'changed'});
  await read(8,s,crypto.randomUUID());
  await read(8,s,'');
  await read(8,s,undefined,true);
  expect(calls()).toBe(6);
  await expect(read(8,{...s,account:{...s.account,paths:[]}})).rejects.toThrow();
  const guest={...s,receipt:{id:file.fs_id,path:file.path,size:file.size}};
  await read(8,guest);
  await expect(read(9,{...guest,receipt:{...guest.receipt,size:4}})).rejects.toThrow('移动');
  expect((await read(8,guest,undefined,true)).status).toBe(403);
});
it('requests a fresh download link only once when the cached redirect expires upstream',async()=>{
  const {read,calls,reject}=setup();
  await read();reject();
  const result=await read(9);
  expect(result.status).toBe(206);expect(calls()).toBe(2);
  await read(10);expect(calls()).toBe(2);
});
it('validates the signed guest receipt before HLS without requesting a download link',async()=>{
  const {fetcher}=setup(),s={...session(),receipt:{id:file.fs_id,path:file.path,size:file.size}};
  await libraryVideo(s,file.fs_id,'playlist');
  expect(new URL(fetcher.mock.calls[0][0]).searchParams.get('dlink')).toBe('0');
  await expect(libraryVideo(s,'123','playlist')).rejects.toThrow('不匹配');
  expect(fetcher).toHaveBeenCalledTimes(1);
});
