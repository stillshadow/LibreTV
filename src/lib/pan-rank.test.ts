import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import type {DatabaseSync} from 'node:sqlite';
import {getCloudflareContext} from '@opennextjs/cloudflare';
import {wrap} from './pan-seal';
import {annotateListing,organize,parseDirectory} from './pan-directory';
import {adviceMap,directorySample} from './pan-suggestions';
import {episodes} from './pan-episodes';
import type {PanFile} from './pan-model';
import {assist,publicCinemaIssue} from './pan-ai';
import {configureRank,cinemaStatus,rankStatus,parseOrder,refine,rankTicket,validRankChange} from './pan-rank';
vi.mock('@opennextjs/cloudflare',()=>({getCloudflareContext:vi.fn()}));

let db:DatabaseSync;
const change={key:'sk-'+'x'.repeat(32),limit:1,aiRevision:'initial',remove:false};
const shares=['剧名 预告 https://private.example/?pwd=abcd','剧名 提取码: 8888'].map((title,i)=>({
  title,password:'xy99',url:'https://pan.baidu.com/s/1example',size:500,id:'1'+i
}));
const mock=vi.fn();
beforeEach(()=>{
  const sqlite=process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
  db=new sqlite.DatabaseSync(':memory:');
  const HISTORY_DB={prepare:(sql:string)=>{
    const stmt=db.prepare(sql);
    const methods=(...args:string[])=>({run:async()=>({meta:stmt.run(...args)}),first:async()=>stmt.get(...args)});
    return {...methods(),bind:methods};
  }};
  vi.mocked(getCloudflareContext).mockResolvedValue({env:{HISTORY_DB}} as never);
  vi.stubEnv('PROXY_SECRET','test');vi.stubGlobal('fetch',mock);
});
afterEach(()=>{vi.useRealTimers();db.close();vi.resetAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs()});

it('encrypts the independent key, rejects stale updates, and disables outstanding tickets on removal',async()=>{
  expect(validRankChange({...change,key:'invoke\ninvalid'})).toBe(false);
  expect(await configureRank(change)).toBe(true);
  expect(await configureRank(change)).toBe(false);
  const status=await rankStatus(),{ticket}=rankTicket('A','剧名',shares,status);
  expect(JSON.stringify(db.prepare('SELECT * FROM yingge_ai').get())).not.toContain(change.key);
  expect(JSON.stringify(status)).not.toContain(change.key);
  expect(await configureRank({...change,key:'',remove:true,aiRevision:status.revision})).toBe(true);
  expect((await rankStatus()).enabled).toBe(false);
  await expect(refine('A',ticket)).rejects.toThrow('过期');expect(mock).not.toHaveBeenCalled();
});
it('accepts only that account’s search, sends sanitized titles and atomically reserves the daily site cap',async()=>{
  await configureRank(change);
  const {ticket}=rankTicket('A','剧名',shares,await rankStatus());
  await expect(refine('B',ticket)).rejects.toThrow();
  await expect(refine('A','garbage')).rejects.toThrow();
  mock.mockResolvedValueOnce(Response.json({choices:[{finish_reason:'stop',message:{content:'{"order":[1]}'}}]}));
  const results=await Promise.allSettled([refine('A',ticket),refine('A',ticket)]);
  expect(results.filter(r=>r.status==='fulfilled')).toEqual([{status:'fulfilled',value:{order:[1]}}]);
  expect(mock).toHaveBeenCalledTimes(1);
  const [url,opts]=mock.mock.calls[0];
  expect(url).toBe('https://api.deepseek.com/chat/completions');
  expect(opts.redirect).toBe('manual');
  expect(opts.body).not.toMatch(/8888|abcd|private|xy99|pan\.baidu|sk-|example/);
  expect(opts.body).toContain('剧名');
  expect((await rankStatus()).used).toBe(1);
  await configureRank({...change,aiRevision:(await rankStatus()).revision,key:'',limit:2});
  expect((await rankStatus()).used).toBe(1);
});
it('rejects truncated, invented or duplicate model output and retains budget on failed attempts',async()=>{
  for(const content of ['','<html>','{}','{"order":[-1]}','{"order":[0,0]}','{"order":[2]}','{"order":["1"]}']){
    expect(()=>parseOrder({choices:[{finish_reason:'stop',message:{content}}]},2)).toThrow();
  }
  await configureRank(change);
  const {ticket}=rankTicket('A','剧名',shares,await rankStatus());
  mock.mockResolvedValueOnce(new Response('broken'));
  await expect(refine('A',ticket)).rejects.toThrow('保留原结果');
  expect((await rankStatus()).used).toBe(1);
});
const answer=(obj:unknown)=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(obj)}}]});
it('keeps existing encrypted settings manual until the paired device explicitly opts in',async()=>{
  await configureRank({...change,limit:20});
  const status=await rankStatus();
  const legacy=wrap('yingge:deepseek:settings:v1:'+status.revision,change.key);
  db.prepare('UPDATE yingge_ai SET secret=?').run(legacy);
  const initial=await rankStatus();
  expect(initial).toMatchObject({enabled:true,organize:false,automatic:false});
  const manual=rankTicket('A','剧名',shares,initial);
  expect(manual.automatic).toBe(false);
  await expect(refine('A',manual.ticket,true)).rejects.toThrow();
  expect(await configureRank({...change,key:'',aiRevision:initial.revision,limit:20,automatic:true,organize:true})).toBe(true);
  const after=await rankStatus();
  expect(after).toMatchObject({organize:true,automatic:true});
  expect(rankTicket('A','剧名',shares,after,false).automatic).toBe(false);
  expect(rankTicket('A','剧名',shares.slice(0,1),after).automatic).toBe(false);
  expect(validRankChange({...change,automatic:'yes'})).toBe(false);
  expect(validRankChange({...change,organize:1})).toBe(false);
  await expect(refine('A',manual.ticket)).rejects.toThrow('过期');
  expect(mock).not.toHaveBeenCalled();
});
it('shares a single daily cap, reserves manual calls and reuses only scoped encrypted results',async()=>{
  vi.useFakeTimers();vi.setSystemTime(Date.parse('2026-05-05T01:00:00Z'));
  await configureRank({...change,limit:5,automatic:true});
  const ticket=async(query:string,user='A')=>rankTicket(user,query,shares,await rankStatus()).ticket;
  mock.mockImplementation(async()=>answer({order:[0,1],light:1,aliases:['片名','片名','https://outside.test','加群xxx','剧名','Test title 2020']}));
  for(const query of ['剧名','剧二','剧三','剧四'])await refine('A',await ticket(query),true);
  const result=await refine('A',await ticket('剧名'),true);
  expect(result).toEqual({order:[0,1],aliases:['片名','Test title 2020'],light:1});
  expect(mock).toHaveBeenCalledTimes(4);
  await expect(refine('A',await ticket('剧五'),true)).rejects.toThrow('次数');
  const fifth=await refine('A',await ticket('剧五'));
  await expect(refine('B',await ticket('剧五','B'))).rejects.toThrow('次数');
  expect(await refine('A',await ticket('剧五'),true)).toEqual(fifth);
  expect((await rankStatus()).used).toBe(5);
  expect(JSON.stringify(db.prepare('SELECT * FROM yingge_ai_cache').all())).not.toMatch(/片名|剧名|Test title|sk-/);
  vi.setSystemTime(Date.now()+16*3600000);
  expect((await rankStatus()).used).toBe(0);
  await refine('A',await ticket('剧名'),true);
  expect(mock).toHaveBeenCalledTimes(5);
  vi.setSystemTime(Date.now()+9*3600000);
  await refine('A',await ticket('剧名'),true);
  expect(mock).toHaveBeenCalledTimes(6);expect((await rankStatus()).used).toBe(1);
  expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer '+change.key);
});
it('can suggest other names without submitting another paid search, and rejects stale tickets',async()=>{
  vi.useFakeTimers();
  await configureRank({...change,limit:5,automatic:true});
  const {ticket,automatic}=rankTicket('A','剧名',[],await rankStatus());
  expect(automatic).toBe(true);
  mock.mockResolvedValueOnce(answer({order:[],aliases:['Another title','sk-abc123','foo.cn','测试@abc','测试下载']}));
  expect(await refine('A',ticket,true)).toEqual({order:[],aliases:['Another title']});
  vi.advanceTimersByTime(6*60000);
  await expect(refine('A',ticket,true)).rejects.toThrow('过期');
  expect(mock).toHaveBeenCalledTimes(1);
});
function files(names:string[]):PanFile[]{
  return names.map((name,i)=>({name,id:String(i+100),folder:false,size:123456789+i,path:'/private-part/目录/'+name,choice:'secret-choice'}));
}
it('only shares verified listing metadata, never IDs, private paths, tokens or passwords',async()=>{
  vi.useFakeTimers();
  const listing={phase:'choose',items:files(['示例.2160p.提取码 9876.mkv','预告.mp4']),
    pages:[{items:files(['剧集.mp4'])}]};
  await configureRank({...change,limit:10});
  expect(await annotateListing('A',listing)).toEqual(listing);
  await configureRank({...change,key:'',limit:10,organize:true,aiRevision:(await rankStatus()).revision});
  const other={...listing,phase:'ready'};
  expect(await annotateListing('A',other)).toBe(other);
  const decorated=await annotateListing('A',listing);
  expect(decorated.pages[0].items[0].analysis).toBeTruthy();
  const tokens=decorated.items.map(f=>f.analysis);
  for(const x of ['garbage',[tokens[0],tokens[0]],[tokens[0],'fake'],Array(21).fill(tokens[0])])
    await expect(organize('A',x,true)).rejects.toThrow();
  await expect(organize('B',tokens,true)).rejects.toThrow();
  mock.mockResolvedValueOnce(answer({main:0,movies:[0],extras:[1]}));
  const hints=await organize('A',tokens,true);
  expect(hints.extras).toEqual([1]);
  const fresh=await annotateListing('A',listing);
  expect(await organize('A',fresh.items.map(f=>f.analysis),false)).toEqual(hints);
  expect(mock).toHaveBeenCalledTimes(1);
  const payload=JSON.parse(mock.mock.calls[0][1].body).messages[1].content;
  expect(payload).toContain('示例');
  expect(payload).not.toMatch(/9876|private-part|secret-choice|123456789|sk-|analysis|id/);
  vi.advanceTimersByTime(31*60000);
  await expect(organize('A',tokens,true)).rejects.toThrow();
  expect(mock).toHaveBeenCalledTimes(1);
});
it('does not accept out of range, ambiguous or contradictory AI picks',()=>{
  for(const obj of [{},{main:2},{extras:[-1]},{light:'1'},{main:1,extras:[1]},{movies:[0],series:[0]}])
    expect(()=>parseDirectory({choices:[{finish_reason:'stop',message:{content:JSON.stringify(obj)}}]},2)).toThrow();
});
it('skips unambiguous shows and never trusts model-generated episode numbers',()=>{
  const clear=files(['S01E02.mkv','S01E01.mkv']).map(f=>({...f,analysis:'proof'}));
  expect(directorySample(clear)).toEqual([]);
  const sample=files(['07 启程.mp4','08 归来.mp4','Film.2015.Remux.TrueHD.7.1.Atmos.mkv','S02E09.mkv','10 孤立.mkv']);
  expect(directorySample(sample)).toEqual([]);
  expect(directorySample(sample.map(f=>({...f,analysis:'proof'})))).toHaveLength(5);
  const hints=adviceMap(sample,{series:[0,1,2,4],movies:[3],extras:[]});
  const rows=episodes(sample,false,'',false,hints);
  const number=(i:number)=>rows.find(row=>row.file===sample[i])?.part?.number;
  expect([0,1,2,3,4].map(number)).toEqual([7,8,undefined,9,undefined]);
  expect(episodes(sample,false,'',true,hints).every(r=>!r.part)).toBe(true);
});

it('stores only the latest safe cinema diagnostic for the active configuration',async()=>{
  await configureRank({...change,cinema:true,limit:20});
  const {revision}=await cinemaStatus();
  const config={revision,cap:20,used:0,day:'',secret:''};
  const attempt=(n:number)=>assist({kind:'cinema',account:'test',config,automatic:false,key:change.key,
    payload:{n},prompt:'test',parse:()=>{throw Error('private data')}});
  const cases=[
    [401,'auth'],[402,'balance'],[403,'denied'],[422,'request'],[429,'rate'],[500,'service'],[504,'timeout']
  ] as const;
  for(const [status,code] of cases){
    mock.mockResolvedValueOnce(new Response('private data',{status}));
    const issue=await attempt(status).catch(publicCinemaIssue);
    expect(issue).toBe(status===500?'service':status===504?'timeout':status===429?'busy':'unavailable');
    const report=await cinemaStatus(true);
    expect(report.lastRequest).toMatchObject({code,status});
    expect(JSON.stringify(report)).not.toContain('private data');
    expect((await cinemaStatus()).lastRequest).toBeUndefined();
  }
  mock.mockRejectedValueOnce(new DOMException('private data','TimeoutError'));
  expect(await attempt(1).catch(publicCinemaIssue)).toBe('timeout');
  expect((await cinemaStatus(true)).lastRequest?.code).toBe('timeout');
  expect(await attempt(1).catch(publicCinemaIssue)).toBe('busy');
  expect(mock).toHaveBeenCalledTimes(cases.length+1);
  mock.mockResolvedValueOnce(Response.redirect('https://example.org/',307));
  expect(await attempt(307).catch(publicCinemaIssue)).toBe('unavailable');
  expect((await cinemaStatus(true)).lastRequest?.code).toBe('request');
  mock.mockRejectedValueOnce(new TypeError('private data'));
  expect(await attempt(4).catch(publicCinemaIssue)).toBe('network');
  mock.mockResolvedValueOnce(Response.json({choices:[{finish_reason:'length'}]}));
  await expect(attempt(2)).rejects.toThrow();
  expect((await cinemaStatus(true)).lastRequest?.code).toBe('truncated');
  mock.mockResolvedValueOnce(new Response('not json'));
  await expect(attempt(3)).rejects.toThrow();
  expect((await cinemaStatus(true)).lastRequest?.code).toBe('format');
  expect(JSON.stringify(db.prepare('SELECT * FROM yingge_cinema_result').all())).not.toContain(change.key);
  expect(await configureRank({...change,cinema:true,aiRevision:revision})).toBe(true);
  expect((await cinemaStatus(true)).lastRequest).toBeUndefined();
});
