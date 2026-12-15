// A stalled HTTP range may never trigger a media error (notably when seeking).
// Only our two small local films have a bounded, independently served copy.
// Keep other publishers' streams, credentials and playback policies untouched.
const maxBackup=25*1024*1024;
async function loadBackup(src:string,signal:AbortSignal){
  const response=await fetch(src,{signal,credentials:'omit',mode:'same-origin',redirect:'error'});
  const length=Number(response.headers.get('content-length'));
  if(response.status!==200||!response.body||length>maxBackup||
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='video/mp4'){
    await response.body?.cancel();
    throw Error('unavailable');
  }
  // The static asset binding can omit Content-Length. Enforce the limit while
  // reading instead of allocating an arbitrarily sized Blob first.
  const reader=response.body.getReader(),chunks:Uint8Array<ArrayBuffer>[]=[];
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      signal.throwIfAborted();
      size+=value.byteLength;
      if(size>maxBackup)throw Error('size');
      chunks.push(new Uint8Array(value));
    }
    if(!size||length&&length!==size)throw Error('incomplete');
    return new Blob(chunks,{type:'video/mp4'});
  }finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export function bindPlayback(video:HTMLVideoElement,options:{
  id:string;src:string;backup?:string;
  report:(state:'ready'|'recovering'|'failed')=>void;
}){
  const key='screening:'+options.id;
  const stop=new AbortController();
  const {signal}=stop;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let recovery:AbortController|undefined;
  let backupURL='',tried=false,wanted=false,restoring=false,position=0,lastSaved=0;
  try{position=Number(localStorage.getItem(key))||0}catch{/* Private mode. */}
  const save=()=>{
    if(!restoring&&video.readyState>=1&&(video.currentTime>0||video.ended)){
      position=video.ended?0:video.currentTime;
      lastSaved=position;
      try{localStorage.setItem(key,String(position))}catch{/* Storage is optional. */}
    }
  };
  const clear=()=>{
    clearTimeout(timer);timer=undefined;
  };
  const recover=async()=>{
    clear();
    if(signal.aborted||recovery||restoring)return;
    if(!options.backup||tried){options.report('failed');return}
    tried=true;
    const request=new AbortController();
    recovery=request;
    const timeout=setTimeout(()=>request.abort(),45000);
    options.report('recovering');
    try{
      const blob=await loadBackup(options.backup,request.signal);
      if(signal.aborted||recovery!==request)return;
      save();
      backupURL=URL.createObjectURL(blob);restoring=true;
      video.src=backupURL;
      video.load();
      timer=setTimeout(()=>{
        if(restoring&&!signal.aborted){restoring=false;options.report('failed')}
      },12000);
    }catch{
      if(!signal.aborted&&recovery===request)options.report('failed');
    }finally{
      clearTimeout(timeout);
      if(recovery===request)recovery=undefined;
    }
  };
  const watch=()=>{
    if(!wanted||timer||recovery||restoring||!options.backup||tried)return;
    timer=setTimeout(()=>{
      timer=undefined;
      if(wanted&&(video.seeking||video.readyState<3))void recover();
    },video.seeking?5000:12000);
  };
  video.addEventListener('play',()=>{wanted=true;watch()},{signal});
  video.addEventListener('playing',()=>{
    // A slow origin may have recovered before the backup finished.
    clear();
    if(recovery){recovery.abort();recovery=undefined;tried=false}
    wanted=true;options.report('ready');
  },{signal});
  video.addEventListener('waiting',watch,{signal});
  video.addEventListener('stalled',watch,{signal});
  video.addEventListener('seeking',()=>{
    if(restoring)return;
    if(video.currentTime>0)position=video.currentTime;
    clear();watch();
  },{signal});
  video.addEventListener('seeked',()=>{if(video.readyState>=3)clear()},{signal});
  video.addEventListener('error',()=>{
    if(restoring){clear();restoring=false;options.report('failed');return}
    void recover();
  },{signal});
  video.addEventListener('loadedmetadata',()=>{
    if(position>2&&position<video.duration-(restoring?0:4))video.currentTime=position;
    if(restoring){
      clear();restoring=false;options.report('ready');
      if(wanted)void video.play().catch(()=>{/* Some browsers require another tap. */});
    }
  },{signal});
  video.addEventListener('pause',()=>{
    save();
    if(!restoring&&!video.error){
      clear();wanted=false;
      if(recovery){recovery.abort();recovery=undefined;tried=false;options.report('ready')}
    }
  },{signal});
  video.addEventListener('ended',()=>{wanted=false;clear();save()},{signal});
  video.addEventListener('timeupdate',()=>{
    if(wanted&&!video.seeking&&Math.abs(video.currentTime-lastSaved)>=10)save();
  },{signal});
  window.addEventListener('pagehide',save,{signal});
  video.src=options.src;
  return ()=>{
    save();clear();stop.abort();recovery?.abort();
    video.pause();video.removeAttribute('src');video.load();
    if(backupURL)URL.revokeObjectURL(backupURL);
  };
}
