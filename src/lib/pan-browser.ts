import {validId, validPath, videoName, type PanFile, type PanShare} from './pan-model';

type Page={dir:string;page:number};
type Result={file?:PanFile;job?:string;phase?:string;items?:PanFile[];more?:boolean};
type Call=(body:Record<string,unknown>)=>Promise<Result>;
type Live=()=>boolean;
const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));

/** One paired runner accepts one job at a time. Finish the in-flight read before
 * switching shares. A tap on an episode takes priority over the next page. */
export function createRunner(call:Call,delay=wait){
  let tail=Promise.resolve();
  function enqueue<T>(work:()=>Promise<T>){
    const value=tail.then(work);
    tail=value.then(()=>{},()=>{});
    return value;
  }
  async function run(input:Record<string,unknown>,live:Live){
    if(!live())throw Error('已取消');
    let result=await call(input);
    const job=result.job;
    for(let i=0;job&&!result.file&&result.phase!=='choose';i++){
      if(i>=80)throw Error(input.op==='browse'?'读取资源超时，请重试。':'暂未确认保存结果，请稍后检查网盘文件。');
      await delay(i<8?850:i<18?1800:4500);
      result=await call({op:'poll',job});
    }
    return result;
  }
  return {
    browse:(share:PanShare,page:Page,live:Live)=>enqueue(async()=>{
      const result=await run({op:'browse',url:share.url,password:share.password,...page},live);
      if(result.phase!=='choose'||!Array.isArray(result.items)||result.file)throw Error('未能读取资源中的视频。');
      return {items:result.items,more:!!result.more};
    }),
    watch:(share:PanShare,page:Page,select:string,live:Live)=>enqueue(async()=>{
      if(!validId(select))throw Error('请选择一个视频。');
      const result=await run({op:'start',url:share.url,password:share.password,...page,select},live);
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
    const {items,more}=await runner.browse(share,location,live);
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
