import {afterEach,expect,it,vi} from 'vitest';
import {pageCache,prioritize,resolution} from './pan-discovery';
import {episodeGroups} from './pan-episodes';
import {createRunner,newListing,scanVideos} from './pan-browser';
import {decode,request} from '@/components/pan-request';

vi.mock('@/components/auth',()=>({recheckSession:vi.fn()}));
const share=(title:string,size=0)=>({title,size,id:'1'+title,url:'https://pan.baidu.com/s/1example',password:'abcd'});
const file=(id:string,path:string,folder=false)=>({id,path,folder,name:path.split('/').at(-1)!,size:100});
afterEach(()=>vi.unstubAllGlobals());
it('filters untrusted metadata before validation without treating unknown size as tiny',()=>{
  const list=[share('其他的片名'),share('星际穿越 zip.7z.001'),share('星际穿越 字幕包'),share('星际穿越 短片',600),
    share('星 际.穿越 4K'),share('星际穿越'),share('星际穿越'),share('星际穿越 预告')];
  expect(prioritize(list,'星际穿越').map(s=>s.title)).toEqual(['星际穿越','星 际.穿越 4K','星际穿越 预告']);
  expect(prioritize(list,'星际穿越',true)).toContain(list[0]);
  expect(prioritize(list,'星际穿越',false,true)).toContain(list[3]);
  expect(prioritize(list,'星际穿越',false,true)).not.toContain(list[1]);
  expect(prioritize([share('The.Movie.2026')],'movie THE')).toHaveLength(1);
  expect(resolution('片名[２１６０Ｐ]')).toBe('4K');
  expect(resolution('Show.S02E03.1080p.x264')).toBe('1080p');
});
it('bounds repeated searches and evicts expired entries per account',()=>{
  let n=0;
  const cache=pageCache<string>(()=>n);
  cache.put('a','first');expect(cache.get('a')).toBe('first');
  expect(pageCache<string>().get('a')).toBeUndefined();
  for(let i=0;i<12;i++)cache.put(String(i),'v');
  expect(cache.get('a')).toBeUndefined();
  n=180000;expect(cache.get('11')).toBeUndefined();
});
it('keeps nested versions and seasons distinct and searches all folders and episode labels',()=>{
  const files=[file('1','/剧/4K/S01E02.mkv'),file('2','/剧/4K/S02E02.mkv'),file('3','/剧/配音/第二季/02.mp4'),
    file('4','/剧/4K/S01E10.mkv'),file('5','/说明.txt')];
  const grouped=episodeGroups(files);
  expect(grouped).toHaveLength(3);
  expect(grouped.find(g=>g.rows.length===2)?.rows.map(r=>r.file.id)).toEqual(['1','4']);
  expect(episodeGroups(files,true,'4k 第2集')).toHaveLength(2);
  expect(episodeGroups(files,false,'配音 02')[0].rows[0].file.id).toBe('3');
});
it('uses batched directories and scoped page cache, without sharing passwords or caching transfers',async()=>{
  const pages=[{dir:'/第一季',page:1,items:[file('2','/第一季/E1.mkv')],more:false}];
  const run=vi.fn(async(body:Record<string,unknown>)=>body.op==='browse'?
    {phase:'choose',items:[file('1','/第一季',true)],pages}:{file:file('3','/saved.mp4')});
  const r=createRunner(run),s=share('剧'),live=()=>true;
  for(let i=0;i<2;i++){
    const list=newListing();
    await scanVideos(list,s,r,live,()=>{});
    expect(list.videos.get('2')?.location).toEqual({dir:'/第一季',page:1});
  }
  expect(run).toHaveBeenCalledTimes(1);
  await r.browse({...s,password:'Xx33'},{dir:'',page:1},live);
  expect(run).toHaveBeenCalledTimes(2);
  r.clear(s);await r.browse(s,{dir:'',page:1},live);
  expect(run).toHaveBeenCalledTimes(3);
  await r.watch(s,{dir:'/第一季',page:1},'2',live);
  expect(run).toHaveBeenLastCalledWith(expect.objectContaining({op:'start',select:'2'}));
});
it('handles BOM, empty gateways, non-JSON, split stream records and missing last newline',async()=>{
  for(const body of ['','<html>oops','{"error":','null','[]']){
    await expect(decode(new Response(body,{status:502}))).rejects.toThrow('响应不完整');
  }
  expect(await decode(new Response('\uFEFF{"ok":true}'))).toEqual({ok:true});
  const stream=(s:string)=>new Response(new ReadableStream({start(c){
    for(const byte of new TextEncoder().encode(s))c.enqueue(Uint8Array.of(byte));c.close();
  }}),{headers:{'content-type':'application/x-ndjson'}});
  const seen=vi.fn();
  const prefix='\n'+JSON.stringify({share:share('视频')})+'\r\n';
  const result=await decode(stream(prefix+'{"items":[]}'),seen);
  expect(seen).toHaveBeenCalledWith(expect.objectContaining({title:'视频'}));expect(result).toEqual({items:[]});
  await expect(decode(stream(prefix+'{"items":'),seen)).rejects.toThrow('已保留');
  await expect(decode(stream(prefix),seen)).rejects.toThrow('中断');
});
it('retries a temporary poll failure once and never resubmits an uncertain transfer',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(new Response('')).mockResolvedValueOnce(Response.json({ok:true})).mockResolvedValueOnce(new Response(''));
  vi.stubGlobal('fetch',fetcher);
  await expect(request('transfer',{op:'poll'})).resolves.toEqual({ok:true});
  await expect(request('transfer',{op:'start'})).rejects.toThrow('响应不完整');
  expect(fetcher).toHaveBeenCalledTimes(3);
});
