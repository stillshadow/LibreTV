import type {OriginalInfo,OriginalPart} from './pan-remux-core';
import type {OutputMessage,RequestMessage} from './pan-remux.worker';

const MiB=1024**2;
const createReader=()=>new Worker(new URL('./pan-remux.worker.ts',import.meta.url),{type:'module'});
let warm:Worker|undefined;
let expiry:ReturnType<typeof setTimeout>|undefined;
function mediaSource(){
  return globalThis.MediaSource??(globalThis as typeof globalThis&{ManagedMediaSource?:typeof MediaSource}).ManagedMediaSource;
}

// Warm code only after an explicit play request, while the transfer is pending.
// There is no file URL, network probe or account data in an idle worker.
export function prepareOriginal(){
  if(warm||!canRemux())return;
  try{
    const reader=createReader();
    warm=reader;
    const expire=()=>{if(warm===reader){reader.terminate();warm=undefined}};
    reader.onerror=expire;expiry=setTimeout(expire,25000);
  }catch{/* A native player may still support the file. */}
}
export function canRemux(mime?:string){
  const engine=mediaSource();
  return typeof Worker!=='undefined'&&typeof engine?.isTypeSupported==='function'&&(!mime||engine.isTypeSupported(mime));
}

type Callbacks={
  info:(info:OriginalInfo)=>void;
  failed:()=>void;
  seek:(seconds:number)=>void;
};
export function startOriginal(video:HTMLVideoElement,url:string,from:number,bytes:number,handlers:Callbacks){
  const Engine=mediaSource();
  if(!Engine)throw Error('unsupported');
  const managed=Engine!==globalThis.MediaSource,remote=video.disableRemotePlayback;
  const source=new Engine() as MediaSource&{streaming?:boolean},reader=warm??createReader();
  clearTimeout(expiry);warm=undefined;
  const objectUrl=URL.createObjectURL(source);
  let buffer:SourceBuffer|undefined,info:OriginalInfo|undefined;
  let stopped=false,done=false,pending=false,failed=false,quotaRetry=false,positioned=false;
  let until=0,queued=0,anchor=from;
  const queue:OriginalPart[]=[];
  function stop(){
    if(stopped)return;
    stopped=true;
    source.removeEventListener('sourceopen',open);
    source.removeEventListener('startstreaming',advance);
    buffer?.removeEventListener('updateend',advance);
    buffer?.removeEventListener('error',fail);
    buffer?.removeEventListener('bufferedchange',advance);
    video.removeEventListener('timeupdate',advance);
    video.removeEventListener('seeking',seek);
    reader.terminate();queue.length=0;
    URL.revokeObjectURL(objectUrl);
    if(managed)video.disableRemotePlayback=remote;
  }
  function fail(){
    if(stopped||failed)return;
    failed=true;stop();handlers.failed();
  }
  function send(message:RequestMessage){reader.postMessage(message)}
  function seek(){
    if(!info||!buffer||stopped)return;
    const t=video.currentTime;
    if(!positioned&&Math.abs(t-anchor)<0.3)return;
    const ranges=buffer.buffered;
    for(let i=0;i<ranges.length;i++)if(t>=ranges.start(i)&&t<=ranges.end(i)){advance();return}
    if(!Number.isFinite(t)||t<0||t>=info.duration-0.05)return;
    stop();handlers.seek(t);
  }
  function prune(keep:number){
    if(!buffer||!buffer.buffered.length)return false;
    const end=video.currentTime-keep;
    if(end<=buffer.buffered.start(0)+1)return false;
    buffer.remove(0,end);
    return true;
  }
  // Only one conversion window may be in flight. Drain its fragments into
  // SourceBuffer before requesting more. A paused video cannot pull the movie.
  function advance(){
    if(stopped||!buffer||!info||source.readyState!=='open'||buffer.updating)return;
    try{
      const ranges=buffer.buffered,t=video.currentTime;
      if(ranges.length&&t>=info.offset&&t>=anchor-0.3&&ranges.end(ranges.length-1)>=anchor)positioned=true;
      if(prune(12))return;
      if(queue.length){
        try{buffer.appendBuffer(queue[0].chunk)}
        catch(error){
          if(!quotaRetry&&error instanceof Error&&error.name==='QuotaExceededError'&&prune(2)){
            quotaRetry=true;return;
          }
          throw error;
        }
        quotaRetry=false;queued-=queue.shift()!.chunk.length;return;
      }
      if(done){source.endOfStream();return}
      if(pending)return;
      const now=positioned?t:Math.max(info.offset,anchor);
      const end=ranges.length?ranges.end(ranges.length-1):0;
      if(managed&&source.streaming===false&&end>now)return;
      const ahead=Math.max(4,Math.min(24,44*MiB*8/info.bitrate));
      if(end-now>=ahead)return;
      // At high bitrates request smaller slices. Long GOPs can span a slice.
      const step=Math.max(1.5,Math.min(5,18*MiB*8/info.bitrate));
      until=Math.min(info.duration,until+step);
      if(until>Math.max(end,now)+55){fail();return}
      pending=true;send({type:'fill',until});
    }catch{fail()}
  }
  function open(){
    if(stopped||buffer||!info||source.readyState!=='open')return;
    try{
      if(!Engine?.isTypeSupported(info.mime)){fail();return}
      buffer=source.addSourceBuffer(info.mime);
      source.duration=info.duration;
      buffer.timestampOffset=info.offset;
      buffer.addEventListener('updateend',advance);
      buffer.addEventListener('error',fail);
      if(managed)buffer.addEventListener('bufferedchange',advance);
      until=info.offset;anchor=from<info.duration-0.05?from:0;
      handlers.info(info);advance();
    }catch{fail()}
  }
  reader.onmessage=({data}:MessageEvent<OutputMessage>)=>{
    if(stopped)return;
    if(data.type==='failed'){fail();return}
    if(data.type==='info'){info=data.info;open();return}
    if(data.type==='part'){
      queued+=data.chunk.length;
      if(queued>80*MiB){fail();return}
      queue.push(data);
    }else{pending=false;done=data.done}
    advance();
  };
  reader.onerror=fail;reader.onmessageerror=fail;
  video.addEventListener('seeking',seek);
  video.addEventListener('timeupdate',advance);
  source.addEventListener('sourceopen',open);
  try{
    if(managed){
      // Safari only activates a ManagedMediaSource when remote playback is
      // disabled or an alternate AirPlay source is present. Restore on release.
      video.disableRemotePlayback=true;
      source.addEventListener('startstreaming',advance);
    }
    video.src=objectUrl;
    send({type:'start',url,from,bytes});
  }catch{stop();throw Error('reader')}
  return stop;
}
