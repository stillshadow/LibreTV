export type Quality='original'|'1080'|'720'|'480';
export type PlaybackMode=Quality|'auto';
type Link={downlink?:number;effectiveType?:string;saveData?:boolean};
const GiB=1024**3;
export function network():Link{
  return typeof navigator!=='undefined'?(navigator as Navigator&{connection?:Link}).connection??{}:{};
}
// Size is only a hint. Containers and codecs affect startup even on fast links.
export function needsRemux(name:string){
  return /\.mkv$/i.test(name)||(/\.(mp4|mov|m4v)$/i.test(name)&&/\b(?:true[ ._-]?hd|dts(?:[ ._-]?hd)?|e?ac[ ._-]?3|ddp|dd\+)\b/i.test(name));
}
export function formatHint(name:string){
  if(/\b(?:hevc|[hx][ ._-]?265|dovi|truehd|dolby[ ._-]?vision)\b/i.test(name))
    return /2160|4k|10[ ._-]?bit|hdr|dovi/i.test(name)?'hvc1.2.4.L153.B0':'hvc1.1.6.L120.B0';
  if(/\bav1\b/i.test(name))return 'av01.0.12M.10';
  return 'avc1.640028';
}
export function firstQuality(name:string,bytes=0,link:Link={},supported=false):Quality{
  const speed=link.downlink&&link.downlink>0?link.downlink:Infinity;
  if(link.saveData||speed<2||/^(slow-)?2g$/.test(link.effectiveType??''))return '480';
  if(speed<5||link.effectiveType==='3g')return '720';
  const risky=/\.(?:mkv|avi|flv|wmv|ts|mpe?g)$|(?:^|[^a-z\d])(?:[48]k|2160p|4320p|remux|hevc|[hx][ ._-]?265|av1|dolby[ ._-]?vision|dovi|truehd)(?=$|[^a-z\d])/i.test(name);
  if(supported&&!/\.(?:avi|flv|wmv|ts|mpe?g)$|4320p|\b8k\b/i.test(name))return 'original';
  return risky||bytes>=3*GiB?'1080':'original';
}
export function nextQuality(current:Quality,reason:'stall'|'error',tried:ReadonlySet<Quality>,link:Link={}){
  const lower:Record<Quality,Quality[]>={
    original:['1080','720','480'],1080:['720','480'],720:['480'],480:[]
  };
  // Retry a missing stream at another available quality. On a stall only
  // move down in bitrate, without resetting the whole ladder.
  const alternatives:Quality[]=reason==='stall'?lower[current]:
    current==='original'?[firstQuality('source.mkv',0,link),'720','480']:[...lower[current],'original'];
  return alternatives.find(q=>!tried.has(q)&&q!==current);
}
export const qualityLabel=(q:Quality)=>q==='original'?'原画':q+'p';

export function playbackStats(video:Pick<HTMLVideoElement,'buffered'|'currentTime'|'duration'|'getVideoPlaybackQuality'>,bytes=0){
  const {buffered,currentTime,duration}=video;
  let ahead=0;
  for(let i=0;i<buffered.length;i++){
    if(currentTime>=buffered.start(i)&&currentTime<=buffered.end(i)){ahead=buffered.end(i)-currentTime;break}
  }
  const quality=video.getVideoPlaybackQuality?.();
  return {ahead:ahead.toFixed(1),
    dropped:quality?.totalVideoFrames?(100*quality.droppedVideoFrames/quality.totalVideoFrames).toFixed(1)+'%':'暂无',
    rate:bytes>0&&Number.isFinite(duration)&&duration>0?(bytes*8/duration/1e6).toFixed(1):''};
}

export function pollInterval(index:number,phase?:string){
  if(phase==='submitted'||phase==='uncertain')return index<12?360:index<32?700:1350;
  return index<3?240:index<10?470:index<24?780:1500;
}

// Ignore short decoder warm-up, seeks, pauses and hidden tabs. Two consecutive
// bad samples are required before offering (or making) a quality change.
export function frameMonitor(){
  let last:{time:number;total:number;dropped:number}|undefined,streak=0;
  return (time:number,stats?:Pick<VideoPlaybackQuality,'totalVideoFrames'|'droppedVideoFrames'>)=>{
    if(!stats){last=undefined;streak=0;return false}
    const sample={time,total:stats.totalVideoFrames,dropped:stats.droppedVideoFrames};
    if(!last||time<last.time||sample.total<last.total){last=sample;streak=0;return false}
    if(time-last.time<3500)return false;
    const count=sample.total-last.total,dropped=sample.dropped-last.dropped;
    last=sample;streak=count>=40&&dropped/count>=0.10?streak+1:0;
    return streak===2;
  };
}
