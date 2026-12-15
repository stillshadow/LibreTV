import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {getCloudflareContext} from '@opennextjs/cloudflare';
import {GET, POST} from '@/app/api/screening/route';
import {GET as media} from '@/app/api/screening/media/route';
import {GET as status} from '@/app/api/status/route';
import {mediaRange,sliceStream} from './screening-range';
import {initialProgramme,publicVideo,validateProgramme} from './screening';
import {signSession} from './auth';

vi.mock('@opennextjs/cloudflare',()=>({getCloudflareContext:vi.fn()}));
const origin='https://screening.example.org';
const endpoint=origin+'/api/screening';
const viewer=()=>new Request(endpoint);
const operator=()=>({cookie:'ltv_session='+signSession().token,origin,'Content-Type':'application/json','x-screening-action':'publish'});
const update=(body:unknown,headers:HeadersInit=operator())=>POST(new Request(endpoint,{method:'POST',body:JSON.stringify(body),headers}));
beforeEach(()=>{
  vi.stubEnv('PASSWORD','test-only');vi.stubEnv('PROXY_SECRET','mock');
  let row:{revision:number;films:string}|undefined;
  const db={prepare:(sql:string)=>{
    let values:unknown[]=[];
    const statement={
      bind:(...args:unknown[])=>{values=args;return statement},
      first:async()=>row,
      run:async()=>{
        if(sql.startsWith('INSERT')&&!row||sql.startsWith('UPDATE')&&row?.revision===values[1]){
          row={revision:(row?.revision||0)+1,films:values[0] as string};
          return {meta:{changes:1}};
        }
        return {meta:{changes:0}};
      }
    };
    return statement;
  }};
  vi.mocked(getCloudflareContext).mockResolvedValue({env:{HISTORY_DB:db}} as never);
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.resetAllMocks()});

it('shows public films without login and hides unpublished rows, including from stale edits',async()=>{
  const result=await GET(viewer());
  expect(await result.json()).toEqual(initialProgramme);
  const edit=structuredClone(initialProgramme);edit.films[0].visible=false;
  const saved=await update(edit);expect(saved.status).toBe(200);
  expect((await update(edit)).status).toBe(409);
  expect((await (await GET(viewer())).json()).films).toEqual([edit.films[1]]);
  const managed=await GET(new Request(endpoint+'?manage=1',{headers:operator()}));
  expect((await managed.json()).films).toHaveLength(2);
  expect((await update({...edit,revision:1})).status).toBe(200);
  expect((await update({...edit,revision:1})).status).toBe(409);
});
it('guards management and never allows cross-origin mutations, malformed cookies or credential URLs',async()=>{
  expect((await GET(new Request(endpoint+'?manage=1'))).status).toBe(401);
  expect((await update(initialProgramme,{})).status).toBe(401);
  expect((await update(initialProgramme,{...operator(),cookie:'ltv_session=%T'})).status).toBe(401);
  expect((await update(initialProgramme,{...operator(),origin:'https://other.example.org'})).status).toBe(403);
  expect((await update({films:[],revision:0})).status).toBe(400);
  expect(getCloudflareContext).not.toHaveBeenCalled();
  for(const url of ['https://user:pw@media.example.org/x.mp4','http://media.example.org/x.mp4','https://localhost/x.mp4','https://127.0.0.1/x.mp4','https://pan.baidu.com/a.mp4','/api/pan/media','https://media.example.org/x.mp4?token=private','https://media.example.org/x.webm#private'])
    expect(publicVideo(url)).toBeNull();
  expect(publicVideo('https://media.example.org/x.mp4')).toBe('https://media.example.org/x.mp4');
});
it('never forwards extra account data or accepts a replacement builtin source',()=>{
  const data=structuredClone(initialProgramme);
  const film={...data.films[0],account:'never',id:crypto.randomUUID(),src:'https://media.example.org/x.mp4'};
  data.films.push(film);
  expect(validateProgramme(data)?.films[2]).not.toHaveProperty('account');
  data.films[0].src='https://media.example.org/b.mp4';
  expect(validateProgramme(data)).toBeNull();
});
it('returns no presets to anonymous users even with production defaults configured',async()=>{
  vi.stubEnv('DEFAULT_SOURCES',JSON.stringify([{name:'secret-source',url:'https://media.example.org/api'}]));
  const res=await status(viewer());
  expect(res.headers.get('cache-control')).toContain('no-store');
  const body=await res.json();
  expect(body.defaultSources).toEqual([]);expect(body.verified).toBe(false);
});

it('slices across stream chunks, supports suffixes, and rejects invalid or multi ranges',async()=>{
  expect(mediaRange('bytes=0-1',6)).toEqual({start:0,end:1});
  expect(mediaRange('bytes=-3',6)).toEqual({start:3,end:5});
  expect(mediaRange('bytes=2-',6)).toEqual({start:2,end:5});
  expect(mediaRange('bytes=5-9',6)).toEqual({start:5,end:5});
  for(const range of ['bytes=6-','bytes=0-1,2-3','bytes=-0','bytes=2-1','items=0-1','bytes=-'])expect(mediaRange(range,6)).toBeNull();
  const stream=new ReadableStream<Uint8Array>({start(controller){
    for(const part of ['ab','cd','ef'])controller.enqueue(new TextEncoder().encode(part));
    controller.close();
  }});
  expect(await new Response(sliceStream(stream,1,4)).text()).toBe('bcde');
});

it('streams only built-in assets, including open ranges, cached HEAD and missing lengths',async()=>{
  vi.stubEnv('SCREENING_BYTES','{"gran":6}');
  const assets=vi.fn(async(request:Request)=>{
    expect(request.url).toBe(origin+'/screening/gran.mp4');
    expect(request.headers.has('cookie')).toBe(false);
    return new Response('abcdef',{headers:{'content-type':'video/mp4'}});
  });
  vi.mocked(getCloudflareContext).mockResolvedValue({env:{ASSETS:{fetch:assets}}} as never);
  const request=(range:string,method='GET',id='gran')=>media(new Request(endpoint+'/media?id='+id,
    {method,headers:{cookie:'ignored',...(range?{range}:{})}}));
  expect((await request('','GET','unknown')).status).toBe(404);
  expect(assets).not.toHaveBeenCalled();
  for(const [range,status,expected] of [['',200,'abcdef'],['bytes=0-',206,'abcdef'],['bytes=2-3',206,'cd'],['bytes=-2',206,'ef']] as const){
    const response=await request(range);
    expect(response.status).toBe(status);
    expect(response.headers.get('content-length')).toBe(String(expected.length));
    expect(await response.text()).toBe(expected);
  }
  const head=await request('bytes=3-','HEAD');
  expect(head.status).toBe(206);
  expect(head.headers.get('content-range')).toBe('bytes 3-5/6');
  expect(head.body).toBeNull();
  const invalid=await request('bytes=7-');
  expect(invalid.status).toBe(416);
  expect(invalid.headers.get('content-range')).toBe('bytes */6');
});

it('cancels the asset read when the viewer scrubs again and rejects a truncated stream',async()=>{
  const cancel=vi.fn();
  const source=new ReadableStream<Uint8Array>({cancel});
  const reader=sliceStream(source,5,8).getReader();
  const pending=reader.read();
  await Promise.resolve();
  await reader.cancel('new seek');
  expect(cancel).toHaveBeenCalledTimes(1);
  expect((await pending).done).toBe(true);
  const short=new Response('ab');
  await expect(new Response(sliceStream(short.body!,0,5)).text()).rejects.toThrow('视频数据不完整');
});

it('warms the public edge cache with a whole file, serves a native seek and tolerates eviction',async()=>{
  const size=300000,start=size-4;
  const src=new Uint8Array(size);src.set([2,4,6,8],start);
  const assets=vi.fn(async()=>new Response(src,{headers:{'content-type':'video/mp4','content-length':String(size)}}));
  vi.mocked(getCloudflareContext).mockResolvedValue({env:{ASSETS:{fetch:assets}}} as never);
  const read=()=>media(new Request(endpoint+'/media?id=gran&ignored=query',{headers:{cookie:'ignored',Range:'bytes='+start+'-'}}));
  let stored=false;
  const cache={
    match:vi.fn(async(req:Request)=>{
      expect(req.headers.get('cookie')).toBeNull();
      expect(req.headers.get('range')).toBe('bytes=299996-299999');
      if(stored)return new Response(src.slice(start),{status:206,headers:{'content-type':'video/mp4','content-range':'bytes 299996-299999/300000'}});
    }),
    put:vi.fn(async(req:Request,res:Response)=>{
      expect(req.url).not.toContain('ignored');
      expect(req.headers.get('range')).toBeNull();
      expect(res.status).toBe(200);
      expect((await res.arrayBuffer()).byteLength).toBe(size);
      stored=true;
    })
  };
  vi.stubGlobal('caches',{default:cache});
  for(let i=0;i<2;i++){
    const result=await read();
    expect(result.status).toBe(206);
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(src.slice(start));
  }
  expect(cache.put).toHaveBeenCalledTimes(1);
  expect(cache.match).toHaveBeenCalledTimes(3);
  stored=false;
  cache.put.mockImplementationOnce(async(_,res)=>{await res.arrayBuffer();throw Error('evicted')});
  expect(new Uint8Array(await (await read()).arrayBuffer())).toEqual(src.slice(start));
  expect(assets).toHaveBeenCalledTimes(4);
});
