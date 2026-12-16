import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cacheSample,Diary,discoverFilms,films,invalidateSamples,lines,sample} from './screen-client';
import {filmKey,type Entry,type Film} from './screen';
vi.mock('@/components/auth',()=>({recheckSession:vi.fn()}));
const viewer='viewer-a',key='query:电影';
const store=new Map<string,string>();
const send=vi.fn(),changed=vi.fn(),conflict=vi.fn();
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
const wait=()=>new Promise(resolve=>setTimeout(resolve,10));
const entry=(rev:number,value:Entry['value']='电影')=>({key,rev,value,updated:rev+2});
const request=(n:number)=>JSON.parse(send.mock.calls[n][1].body);
beforeEach(()=>{
  store.clear();send.mockReset();changed.mockClear();conflict.mockClear();
  vi.stubGlobal('localStorage',{getItem:(k:string)=>store.get(k),setItem:(k:string,v:string)=>store.set(k,v),removeItem:(k:string)=>store.delete(k)});
  vi.stubGlobal('navigator',{onLine:true});vi.stubGlobal('fetch',send);
});
afterEach(()=>vi.unstubAllGlobals());

describe('member write queue',()=>{
  it('sends the last edit with the acknowledged revision even when the first save was in flight',async()=>{
    let release!:(r:Response)=>void;
    send.mockReturnValueOnce(new Promise<Response>(resolve=>{release=resolve})).mockResolvedValueOnce(reply({entry:entry(2,null)}));
    const log=new Diary(viewer,[],changed,conflict);
    log.write(key,'电影');log.write(key,null);
    expect(send).toHaveBeenCalledTimes(1);
    release(reply({entry:entry(1)}));await wait();
    expect(request(1)).toMatchObject({viewer,action:'write',key,rev:1,value:null});
    expect(changed).toHaveBeenLastCalledWith([],0);
    expect(store.size).toBe(0);
  });
  it('keeps the offline edit with this member only and replays only known fields',async()=>{
    vi.stubGlobal('navigator',{onLine:false});
    const log=new Diary(viewer,[],changed,conflict);
    log.write(key,'电影');log.close();
    expect(send).not.toHaveBeenCalled();
    const storage='screen-queue:'+viewer;
    const [offline]=JSON.parse(store.get(storage)!);
    store.set(storage,JSON.stringify([{...offline,viewer:'another',action:'member',op:'leave'}]));
    vi.stubGlobal('navigator',{onLine:true});
    new Diary('another',[],changed,conflict).sync([]);
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(reply({entry:entry(1)}));
    new Diary(viewer,[],changed,conflict).sync([]);await wait();
    expect(request(0)).toEqual({action:'write',viewer,...offline});
    expect(store.size).toBe(0);
  });
  it('discards an already delivered page-close request without a spurious conflict',()=>{
    store.set('screen-queue:'+viewer,JSON.stringify([entry(0)]));
    new Diary(viewer,[entry(1)],changed,conflict).sync([entry(1)]);
    expect(send).not.toHaveBeenCalled();expect(conflict).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
  });
  it('keeps a newer deletion and stops retrying after conflicts',async()=>{
    send.mockResolvedValueOnce(reply({entry:entry(2,null)},409));
    const log=new Diary(viewer,[entry(1)],changed,conflict);
    log.write(key,'电影');await wait();log.flush();
    expect(changed).toHaveBeenLastCalledWith([],0);
    expect(conflict).toHaveBeenCalledOnce();expect(send).toHaveBeenCalledOnce();
  });
  it('restores network failures after a connection check',async()=>{
    send.mockRejectedValueOnce(Error()).mockResolvedValueOnce(reply({entry:entry(1)}));
    const log=new Diary(viewer,[],changed,conflict);
    log.write(key,'电影');await wait();
    expect(store.size).toBe(1);
    log.sync([]);await wait();
    expect(send).toHaveBeenCalledTimes(2);expect(store.size).toBe(0);
  });
});
describe('single-stage poster selection',()=>{
  const films:Film[]=[{title:'星河',year:'',type:'科幻',source:'s',id:'1',key:filmKey('星河','','科幻')}];
  const candidates={films,ticket:'selection'};
  const picks=[{id:0,reason:'太空探险'}];
  it('waits for ranking before publishing the only result',async()=>{
    let release!:(r:Response)=>void;
    const publish=vi.fn();
    send.mockResolvedValueOnce(reply(candidates)).mockImplementationOnce(()=>new Promise<Response>(resolve=>{release=resolve}));
    const done=discoverFilms(viewer,['科幻'],true,new AbortController().signal).then(publish);
    await vi.waitFor(()=>expect(send).toHaveBeenCalledTimes(2));
    expect(request(1)).toEqual({action:'curate',viewer,ticket:'selection'});
    expect(publish).not.toHaveBeenCalled();
    release(reply({picks}));
    await done;
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith({result:{films,picks,ticket:undefined}});
  });
  it('returns this selection once on timeout and skips ranking for restored or completed lists',async()=>{
    const signal=new AbortController().signal;
    const timeout=new DOMException('timeout','TimeoutError');
    send.mockRejectedValueOnce(timeout);
    expect(await discoverFilms(viewer,['科幻'],true,signal,candidates)).toEqual({result:candidates,failure:timeout});
    expect(await discoverFilms(viewer,['科幻'],false,signal,candidates)).toEqual({result:candidates});
    const complete={films,picks};
    expect(await discoverFilms(viewer,['科幻'],true,signal,complete)).toEqual({result:complete});
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('discards late AI success and failure when the user changes genres',async()=>{
    for(const status of [200,422]){
      const ctrl=new AbortController();
      send.mockImplementationOnce(()=>{ctrl.abort();return Promise.resolve(reply({picks},status))});
      await expect(discoverFilms(viewer,['科幻'],true,ctrl.signal,candidates)).rejects.toMatchObject({name:'AbortError'});
    }
  });
});

describe('CMS detail lookups',()=>{
  const film:Film={title:'山谷',year:'',type:'',source:'source',id:'one',key:filmKey('山谷','','')};
  const items=[{key:'a',source:'x',name:'线路',episodes:[{key:'main',name:'正片',ticket:'link'}]}];
  const detailed={...film,year:'2020',type:'电影',key:filmKey('山谷','2020','电影'),lines:items};
  it('skips blank catalogue searches while allowing title searches and playback by id',async()=>{
    const signal=new AbortController().signal;
    expect(await films(viewer,film.source,'',signal)).toEqual([]);
    expect(await films(viewer,film.source,' 　',signal)).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(reply({films:[film]})).mockResolvedValueOnce(reply({films:[detailed]}));
    expect(await films(viewer,film.source,film.title,signal)).toEqual([film]);
    expect(await lines(viewer,{...film},signal)).toEqual(items);
    expect(request(0)).toMatchObject({action:'films',query:film.title});
    expect(request(1)).toMatchObject({action:'films',query:'',id:film.id});
  });
  it('refreshes a stale line on demand and retains the samples of other members',async()=>{
    const o={line:items[0],episode:items[0].episodes[0]};
    const signal=new AbortController().signal;
    cacheSample(viewer,film,o,{failed:true});
    cacheSample('b',film,o,{measured:true,width:1920,height:1080});
    invalidateSamples(viewer,film);
    send.mockResolvedValueOnce(reply({measured:true,width:3840,height:2160}));
    expect((await sample(viewer,film,o,signal)).width).toBe(3840);
    expect((await sample('b',film,o,signal)).width).toBe(1920);
    expect(send).toHaveBeenCalledOnce();
  });
  it('accepts a known record where only the detail endpoint supplied the year',async()=>{
    send.mockResolvedValueOnce(reply({films:[detailed]}));
    expect(await lines(viewer,{...film},new AbortController().signal)).toEqual(items);
  });
  it('restores the matching film credit and summary without saving short-lived artwork credentials',async()=>{
    const stored={...film};
    send.mockResolvedValueOnce(reply({films:[{...detailed,poster:'/api/media?t=expired',summary:'电影介绍',credit:'创作团队'}]}));
    await lines(viewer,stored,new AbortController().signal);
    expect(stored).toMatchObject({summary:'电影介绍',credit:'创作团队'});
    expect(stored.poster).toBeUndefined();
  });
  it('reuses a technical preview until expiry and requests a new measurement on refresh',async()=>{
    const signal=new AbortController().signal,episode={...items[0].episodes[0],
      sample:{width:1920,height:1080,measured:true,cached:true,until:Date.now()+60000}};
    const o={line:items[0],episode};
    invalidateSamples(viewer,film);
    expect((await sample(viewer,film,o,signal)).width).toBe(1920);
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(reply({measured:true,width:3840,height:2160}));
    expect((await sample(viewer,film,o,signal,true)).width).toBe(3840);
    expect(request(0).fresh).toBe(true);
    invalidateSamples(viewer,film);episode.sample.until=Date.now()-1;
    send.mockResolvedValueOnce(reply({measured:true,width:1280,height:720}));
    expect((await sample(viewer,film,o,signal)).width).toBe(1280);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('never substitutes a mismatched episode, source or remake',async()=>{
    send.mockResolvedValueOnce(reply({films:[detailed,{...detailed,source:'b',year:'2018'},{...detailed,title:'山谷2',year:'2018'}]}));
    expect(await lines(viewer,{...film,year:'2018'},new AbortController().signal)).toEqual([]);
  });
});
