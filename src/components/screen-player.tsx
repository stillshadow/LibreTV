'use client';

import {useEffect,useRef,useState} from 'react';
import {badge,tier,formatTime,type Preference,type Option,type Picture} from '@/lib/screen';
import type Hls from 'hls.js';
import {Icon} from './icon';

type Props={
  item:Option; preference:Preference; from:number; outro:number; hasNext:boolean; rate:number;
  onProgress:(time:number,duration:number)=>void;onFailure:(message:string)=>void;
  onPosition:(time:number)=>void;
  onStall:()=>void;onNext:()=>void;onSize:(size:Picture)=>void;onRate:(rate:number)=>void;
};
export function ScreenPlayer(props:Props){
  const {item,rate}=props;
  const video=useRef<HTMLVideoElement>(null),controller=useRef<Hls|null>(null);
  const current=useRef(props);current.current=props;
  const [levels,setLevels]=useState<(Picture&{bitrate:number;index:number})[]>([]);
  const [level,setLevel]=useState(-1),[size,setSize]=useState<Picture>();
  const [status,setStatus]=useState('正在连接'),[buffer,setBuffer]=useState(0);
  const [bitrate,setBitrate]=useState(0),[pip,setPip]=useState(false);
  const ticket=item.episode.ticket;
  const url='/api/media?t='+ticket;
  useEffect(()=>{if(video.current)video.current.playbackRate=rate},[rate]);
  useEffect(()=>{
    const media=video.current!;
    const {from,preference,item}=current.current;
    let disposed=false,failed=false,started=false,ended=false,autoplayBlocked=false;
    let stalls=0,lastWrite=0,seeked=false,waiting:ReturnType<typeof setTimeout>|undefined;
    let hls:Hls|undefined;
    setPip(!!document.pictureInPictureEnabled&&!!media.requestPictureInPicture);
    function fail(message:string){
      if(disposed||failed||ended)return;
      failed=true;save(true);current.current.onFailure(message);
    }
    function save(force:boolean){
      if(disposed||!started||!seeked||!Number.isFinite(media.duration)||media.duration<=0||media.currentTime<1)return;
      if(force||Date.now()-lastWrite>=10000){
        lastWrite=Date.now();
        current.current.onProgress(media.currentTime,media.duration);
      }
    }
    function dimensions(){
      const width=media.videoWidth,height=media.videoHeight;
      if(width&&height&&!disposed){
        const size={width,height};setSize(size);current.current.onSize(size);
      }
    }
    function finish(){
      if(ended||disposed)return;
      ended=true;save(true);
      if(current.current.hasNext)current.current.onNext();
    }
    function update(){
      if(disposed||!started)return;
      current.current.onPosition(media.currentTime);
      const {hasNext,outro}=current.current;
      if(media.buffered.length)for(let i=0;i<media.buffered.length;i++){
        if(media.buffered.start(i)<=media.currentTime&&media.buffered.end(i)>=media.currentTime)
          setBuffer(Math.round(media.buffered.end(i)-media.currentTime));
      }
      save(false);
      if(outro&&hasNext&&media.duration>outro*2&&media.currentTime>=media.duration-outro)finish();
    }
    function playing(){
      if(disposed)return;
      started=true;clearTimeout(waiting);setStatus('');dimensions();media.playbackRate=current.current.rate;
    }
    function ready(){
      if(disposed||seeked)return;
      seeked=true;
      if(from>0&&Number.isFinite(media.duration)&&from<media.duration-2)media.currentTime=from;
      dimensions();
      media.playbackRate=current.current.rate;
      media.play().catch(e=>{
        if(disposed||e.name==='AbortError')return;
        if(e.name==='NotAllowedError'){autoplayBlocked=true;setStatus('点播放继续')}
        else fail('设备无法播放这个格式');
      });
    }
    function stalled(){
      if(!started||disposed||media.seeking||media.paused)return;
      clearTimeout(waiting);setStatus('正在缓冲');
      waiting=setTimeout(()=>{
        if(disposed||media.paused||media.seeking||media.readyState>=3)return;
        current.current.onStall();
        if(++stalls>=2)fail('线路持续卡顿');
        else{if(hls&&hls.autoLevelEnabled&&hls.currentLevel>0)hls.nextAutoLevel=hls.currentLevel-1;stalled()}
      },6000);
    }
    const pause=()=>{clearTimeout(waiting);save(true)};
    const hide=()=>{if(document.visibilityState==='hidden')save(true)};
    const error=()=>fail('线路无法读取或设备不支持该编码');
    const watch=setTimeout(()=>{if(!started&&!autoplayBlocked&&document.visibilityState!=='hidden')fail('等待首帧超时')},15000);
    media.addEventListener('loadedmetadata',ready);
    media.addEventListener('playing',playing);media.addEventListener('resize',dimensions);
    media.addEventListener('pause',pause);media.addEventListener('timeupdate',update);
    media.addEventListener('waiting',stalled);media.addEventListener('ended',finish);
    media.addEventListener('error',error);
    document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',pause);
    async function attach(){
      if(item.episode.hls||item.sample?.hls){
        const {default:Engine}=await import('hls.js');
        if(disposed)return;
        if(Engine.isSupported()){
          hls=new Engine({maxBufferLength:40,backBufferLength:30,startPosition:from||-1,autoStartLoad:false,
            startLevel:preference==='smooth'?0:-1,capLevelToPlayerSize:false});
          controller.current=hls;
          hls.on(Engine.Events.MANIFEST_PARSED,(_,data)=>{
            if(disposed||!hls)return;
            const ranks=data.levels.map(({width,height,bitrate},index)=>({width,height,bitrate,index}))
              .sort((a,b)=>tier(b)-tier(a)||b.bitrate-a.bitrate);
            setLevels(ranks);
            if(preference==='quality'&&ranks.length)hls.startLevel=ranks[0].index;
            hls.startLoad(from||-1);
          });
          hls.on(Engine.Events.LEVEL_SWITCHED,(_,data)=>{if(!disposed)setBitrate(hls?.levels[data.level]?.bitrate||0)});
          hls.on(Engine.Events.ERROR,(_,data)=>{if(data.fatal)fail('播放列表或媒体分片加载失败')});
          hls.loadSource(url);hls.attachMedia(media);
          return;
        }
        if(!media.canPlayType('application/vnd.apple.mpegurl'))return fail('当前设备无法播放 HLS');
      }
      media.src=url;media.load();
    }
    void attach().catch(()=>fail('播放器未能启动'));
    return ()=>{
      save(true);disposed=true;clearTimeout(watch);clearTimeout(waiting);
      media.removeEventListener('loadedmetadata',ready);
      media.removeEventListener('playing',playing);media.removeEventListener('resize',dimensions);
      media.removeEventListener('pause',pause);media.removeEventListener('timeupdate',update);
      media.removeEventListener('waiting',stalled);media.removeEventListener('ended',finish);
      media.removeEventListener('error',error);
      document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',pause);
      controller.current=null;hls?.destroy();media.pause();media.removeAttribute('src');media.load();
    };
  },[url]);
  return <div className="projection">
    <video ref={video} controls playsInline preload="auto" aria-label="影片播放" />
    <div className="monitor">
      <span aria-live="polite">{status||(size?'正在播放 '+badge(size):'播放中')}</span>
      {size&&<span>{size.width} × {size.height}</span>}
      {bitrate>0&&<span>{(bitrate/1000000).toFixed(1)} Mbps</span>}
      <span>缓冲 {formatTime(buffer)}</span>
      <div className="monitorActions">
        {levels.length>1&&<select aria-label="清晰度" value={level} onChange={e=>{
          const next=Number(e.target.value);setLevel(next);
          if(controller.current)controller.current.currentLevel=next;
        }}>
          <option value={-1}>自动清晰度</option>
          {levels.map(l=><option key={l.index} value={l.index}>{badge(l)} · {(l.bitrate/1e6).toFixed(1)} Mbps</option>)}
        </select>}
        <select value={rate} aria-label="播放速度" onChange={e=>props.onRate(Number(e.target.value))}>
          {[0.5,0.75,1,1.25,1.5,1.75,2].map(v=><option key={v} value={v}>{v}×</option>)}
        </select>
        {pip&&<button onClick={()=>void (document.pictureInPictureElement?document.exitPictureInPicture():video.current?.requestPictureInPicture())?.catch(()=>setStatus('暂时无法使用画中画'))}>画中画</button>}
        {props.hasNext&&<button onClick={props.onNext}>下一集 <Icon name="chevronDown" className="w-4 h-4 -rotate-90"/></button>}
      </div>
    </div>
  </div>;
}
