import {validId, validPath, videoName, type PanFile, type PanShare} from './pan-model';
import {pollInterval} from './pan-playback';

type Page={dir:string;page:number};
type ReadPage=Page & {items:PanFile[];more:boolean};
type Result={pages?:ReadPage[];file?:PanFile;job?:string;phase?:string;items?:PanFile[];more?:boolean};
type Call=(body:Record<string,unknown>)=>Promise<Result>;
type Live=()=>boolean;
const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));

/** One paired runner accepts one job at a time. Finish the in-flight read before
 * switching shares. A tap on an episode takes priority over the next page. */
export function createRunner(call:Call,delay=wait){
  let tail=Promise.resolve();
  // This map is scoped to a single mounted account. Never use it for writes.
  const bypass=new Set<string>();
  const cache=new Map<string,{items:PanFile[];more:boolean;until:number}>();
  const key=(s:PanShare,p:Page)=>JSON.stringify([s.url,s.password,p.dir,p.page]);
  const fresh=(id:string)=>(cache.get(id)?.until??0)>Date.now();
  function remember(id:string,items:PanFile[],more:boolean){
    if(cache.size>=120)cache.delete(cache.keys().next().value!);
    cache.set(id,{items,more,until:Date.now()+180000});
  }
  function enqueue<T>(work:()=>Promise<T>){
    const value=tail.then(work);
    tail=value.then(()=>{},()=>{});
    return value;
  }
  async function run(input:Record<string,unknown>,live:Live,progress?:(phase:string)=>void){
    if(!live())throw Error('已取消');
    const started=Date.now();
    let result=await call(input);
    const job=result.job;
    for(let i=0;job&&!result.file&&result.phase!=='choose';i++){
      if(i>=240||Date.now()-started>=310000)throw Error(input.op==='browse'?'读取资源超时，请重试。':input.permit?'主机还在准备这集，请稍后再打开。':'暂未确认保存结果，请稍后检查网盘文件。');
      if(live())progress?.(result.phase||'queued');
      await delay(pollInterval(i,result.phase));
      result=await call({op:'poll',job});
    }
    return result;
  }
  return {
    clear(share:PanShare){
      if(bypass.size>=32)bypass.clear();
      bypass.add(key(share,{dir:'',page:1}));
      const prefix=JSON.stringify([share.url,share.password]).slice(0,-1)+',';
      for(const id of cache.keys())if(id.startsWith(prefix))cache.delete(id);
    },
    browse:(share:PanShare,page:Page,live:Live,ahead:Page[]=[])=>enqueue(async()=>{
      if(!live())throw Error('已取消');
      const id=key(share,page);
      if(fresh(id))return cache.get(id)!;
      const batch=ahead.filter(p=>!fresh(key(share,p))).slice(0,2);
      const result=await run({op:'browse',url:share.url,password:share.password,...(share.permit?{permit:share.permit}:{}),...page,...(bypass.has(id)?{refresh:true}:{}),...(batch.length?{batch}:{})},live);
      if(result.phase!=='choose'||!Array.isArray(result.items)||result.file)throw Error('未能读取资源中的视频。');
      if(live()){
        bypass.delete(id);remember(id,result.items,!!result.more);
        for(const row of result.pages||[]){
          if(Array.isArray(row.items)&&row.items.every(f=>f.path.slice(0,f.path.lastIndexOf('/'))===row.dir))
            remember(key(share,row),row.items,row.more);
        }
      }
      return {items:result.items,more:!!result.more};
    }),
    watch:(share:PanShare,page:Page,select:string,live:Live,file?:PanFile,progress?:(phase:string)=>void)=>enqueue(async()=>{
      if(!validId(select))throw Error('请选择一个视频。');
      if(share.permit&&(!file?.choice||file.id!==select||file.folder))throw Error('请重新打开资源选择视频。');
      const choice=share.permit?{permit:share.permit,choice:file?.choice,name:file?.name,size:file?.size,confirm:true}:{};
      const result=await run({op:'start',url:share.url,password:share.password,...page,select,...choice},live,progress);
      if(!result.file||result.file.folder||!videoName(result.file.name))throw Error('未能确认所选视频，请重新查看资源。');
      return result.file;
    })
  };
}
export type ShareRunner=ReturnType<typeof createRunner>;

export function newListing(){
  return {
    pending:[{dir:'',page:1}] as Page[],directories:new Set(['']),
    videos:new Map<string,{file:PanFile;location:Page}>(),pages:0,
  };
}
export type Listing=ReturnType<typeof newListing>;

/** Breadth-first traversal. Keep the provider page for each selected video so
 * a later write can be revalidated against its original directory and page. */
export async function scanVideos(list:Listing,share:PanShare,runner:Pick<ShareRunner,'browse'>,
  live:Live,changed:()=>void,batch=60){
  for(let i=0;live()&&list.pending.length&&i<batch;i++){
    const location=list.pending[0];
    const {items,more}=await runner.browse(share,location,live,list.pending.slice(1,4));
    if(!live())return;
    if(more&&location.page>=500)throw Error('目录超过百度允许的分页范围，部分视频未列出。');
    list.pending.shift();
    list.pages++;
    for(const file of items){
      if(!validId(file.id)||!validPath(file.path)||file.path.slice(0,file.path.lastIndexOf('/'))!==location.dir||
        file.path.split('/').at(-1)!==file.name)continue;
      if(file.folder){
        if(list.directories.has(file.path))continue;
        list.directories.add(file.path);
        list.pending.push({dir:file.path,page:1});
      }else if(videoName(file.name)&&!list.videos.has(file.id)){
        list.videos.set(file.id,{file,location});
      }
    }
    if(more)list.pending.push({dir:location.dir,page:location.page+1});
    changed();
  }
}
