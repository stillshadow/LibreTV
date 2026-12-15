import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import type {DatabaseSync} from 'node:sqlite';
import {getCloudflareContext} from '@opennextjs/cloudflare';
import {configureRank,rankStatus,parseOrder,refine,rankTicket,validRankChange} from './pan-rank';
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
afterEach(()=>{db.close();vi.resetAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs()});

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
  expect(opts.redirect).toBe('error');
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
