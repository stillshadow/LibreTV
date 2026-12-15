import {it,expect,vi} from 'vitest';
import {createRunner,newListing,scanVideos} from './pan-browser';
import {checkedShare,previewLink,shareFrom,progressFrom} from './pan-model';
import {episodes} from './pan-episodes';

const share={id:'1example',url:'https://pan.baidu.com/s/1example',password:'Aa23',title:'测试',size:700};
const live=()=>true;
const file=(id:string,path:string,folder=false)=>({id,name:path.split('/').at(-1)!,path,folder,size:123});
const root=file('1','/show',true);
const sample=file('205','/show/第二季/01.mp4');

it('only lists videos, traverses siblings, deeper folders and pagination, and remembers the exact source of each selection',async()=>{
  const pages:Record<string,ReturnType<typeof file>[]>={
    ':1':[root,root,file('30','/info.txt'),file('31','/other/foreign.mp4')],
    ':2':[file('100','/片尾.mp4')],
    '/show:1':[file('11','/show/第二季',true),file('12','/show/第一季',true)],
    '/show/第二季:1':[file('22','/show/第二季/字幕.srt')],
    '/show/第二季:2':[sample,sample],
    '/show/第一季:1':[file('102','/show/第一季/10.mp4'),file('101','/show/第一季/02.mp4')]
  };
  const calls:Record<string,unknown>[]=[];
  const runner=createRunner(async body=>{
    calls.push(body);
    if(body.op==='start')return {job:'transfer'};
    if(body.op==='poll')return {file:{...sample,id:'900'}};
    const page=body.dir+':'+body.page;
    return {phase:'choose',items:pages[page],more:[':1','/show/第二季:1'].includes(page)};
  },async()=>{});
  const list=newListing(),changed=vi.fn();
  await scanVideos(list,share,runner,live,changed,2);
  expect(list.pending.length).toBeGreaterThan(0);
  await scanVideos(list,share,runner,live,changed);
  expect(list.pending).toEqual([]);
  expect(changed).toHaveBeenCalledTimes(6);
  expect(calls.every(call=>call.op==='browse'&&!call.select)).toBe(true);
  expect(episodes(Array.from(list.videos.values(),v=>v.file)).map(row=>row.file.id)).toEqual(['101','102','205','100']);
  const result=await runner.watch(share,list.videos.get(sample.id)!.location,sample.id,live);
  expect(result.id).toBe('900');
  expect(calls.filter(call=>call.op==='start')).toEqual([{op:'start',url:share.url,password:share.password,dir:'/show/第二季',page:2,select:'205'}]);
});

it('closes abandoned reads, skips cancelled writes, and serializes the next selection',async()=>{
  const order:string[]=[];
  let reading=true;
  const runner=createRunner(async body=>{
    order.push(String(body.op));
    if(body.op==='browse'){reading=false;return {job:'browse'}}
    return {phase:'choose',items:[root]};
  },async()=>{});
  const list=newListing();
  const old=scanVideos(list,share,runner,()=>reading,()=>{throw Error('stale render')});
  const write=runner.watch(share,{dir:'',page:1},'123',()=>reading);
  const next=runner.browse({...share,id:'1new',url:'https://pan.baidu.com/s/1new'},{dir:'',page:1},live);
  await old;
  await expect(write).rejects.toThrow('已取消');
  await expect(next).resolves.toMatchObject({items:[root]});
  expect(list.pages).toBe(0);
  expect(order).toEqual(['browse','poll','browse','poll']);
});

it('retains failed pages for retry and never treats a saved file as a directory result',async()=>{
  const list=newListing(),runner=createRunner(async()=>({file:sample}));
  await expect(scanVideos(list,share,runner,live,vi.fn())).rejects.toThrow('读取');
  expect(list.pending).toEqual([{dir:'',page:1}]);
  await scanVideos(list,share,createRunner(async()=>({phase:'choose',items:[file('3','/notes.txt')]})),live,vi.fn());
  expect(list.videos.size).toBe(0);
  expect(list.pending).toHaveLength(0);
});

it('filters non-video filenames, checks share identity, host, code and playback source',()=>{
  const raw={platform:'baidu',title:'片名 1080p',shareUrl:share.url,sharePwd:share.password};
  expect(shareFrom(raw)).toMatchObject({id:share.id});
  for(const title of ['字幕.SRT','readme.txt','相册.jpg','书籍.epub','文档.pdf','工具.exe','音轨.mp3','压缩包.zip']){
    expect(shareFrom({...raw,title})).toBeNull();
  }
  expect(checkedShare({...share,id:'forged'})).toEqual(share);
  expect(checkedShare({...share,url:'https://pan.baidu.com/share/init?surl=example'})?.id).toBe(share.id);
  expect(checkedShare({...share,url:'https://pan.baidu.com.invalid/s/1example'})).toBeNull();
  expect(checkedShare({...share,password:'not-valid'})).toBeNull();
  expect(previewLink(share)).toBe(share.url+'?pwd=Aa23');
  const value={name:'01.mp4',id:'1234',duration:90,position:45,source:{share,videoId:'109'}};
  expect(progressFrom(value)).toEqual(value);
  expect(progressFrom({...value,source:{share,videoId:'bad'}})).toBeNull();
});
