import {afterEach,expect,it,vi} from 'vitest';
import {Inspector,resultAction} from './screen-inspect';
import {lines,sample} from './screen-client';
import {groupFilms,type Film,type Sample} from './screen';
vi.mock('./screen-client',()=>({lines:vi.fn(),sample:vi.fn()}));
afterEach(()=>vi.resetAllMocks());
it('returns a single result action and waits for empty searches and filters to settle',()=>{
  expect(resultAction(90,0,24,true,true,true)).toBe('loading');
  expect(resultAction(90,0,24,true,false,true)).toBe('checking');
  expect(resultAction(90,0,24,true,false,false)).toBe('scan');
  expect(resultAction(90,0,96,true,false,false)).toBe('clear');
  expect(resultAction(0,0,24,true,false,false)).toBe('empty');
  expect(resultAction(90,90,24,false,false,true)).toBe('more');
  expect(resultAction(90,1,96,true,false,false)).toBe('done');
});
const row=(i:number):Film=>({
  key:'film'+i,title:'电影'+i,source:'A',id:''+i,type:'动画',year:'2019',
  preview:[0,1].map(j=>({key:'line'+j,name:'线路',source:'A',episodes:[{key:'main',name:'正片',ticket:i+'-'+j}]}))
});
it('bounds concurrent work, prefers primary samples and skips further probes when 4K is confirmed',async()=>{
  const calls:string[]=[];let concurrent=0,peak=0;
  vi.mocked(sample).mockImplementation(async(_user,film,{episode})=>{
    concurrent++;peak=Math.max(peak,concurrent);
    calls.push(episode.ticket);await Promise.resolve();concurrent--;
    return {width:film.id==='0'?3840:1920,height:film.id==='0'?2160:1080,measured:true};
  });
  const rates=new Map<string,Sample>();
  const complete=Promise.withResolvers<void>();
  const processor=new Inspector('a',false,(id,info)=>rates.set(id,info),busy=>{if(!busy)complete.resolve()});
  const groups=groupFilms(Array.from({length:10},(_,i)=>row(i)));
  processor.plan(groups,false);processor.plan(groups,true);
  await complete.promise;
  expect(peak).toBe(6);expect(calls).toHaveLength(19);
  expect(calls.slice(0,10)).toEqual(groups.map((_,i)=>i+'-0'));
  expect(calls).not.toContain('0-1');
  expect(rates.size).toBe(10);expect(lines).not.toHaveBeenCalled();processor.close();
});
it('never publishes results after leaving the page',async()=>{
  const update=vi.fn(),processor=new Inspector('v',false,update,vi.fn());
  vi.mocked(sample).mockResolvedValue({width:1920,height:1080});
  processor.plan(groupFilms([row(1)]),true);processor.close();
  await new Promise(resolve=>setTimeout(resolve,5));expect(update).not.toHaveBeenCalled();
});
