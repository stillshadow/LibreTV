'use client';
import {useEffect,useRef,useState,type RefObject} from 'react';
import {media} from './pan-request';

import {canRemux,prepareOriginal,startOriginal} from '@/lib/pan-original';
import {firstQuality,formatHint,frameMonitor,needsRemux,network,nextQuality,playbackStats,qualityLabel,type Quality,type PlaybackMode} from '@/lib/pan-playback';

type Props={
  account:string;id:string;name:string;bytes?:number;resume:number;guest?:boolean;
  player:RefObject<HTMLVideoElement|null>;
  persist:(force?:boolean)=>unknown;
  onFailed:(value:boolean)=>void;
  close:()=>void;compact:boolean;expand:()=>void;
};
const hlsModule=()=>import('hls.js');
function preferred(name:string,size?:number){
  const hint='video/mp4; codecs="'+formatHint(name)+'"';
  let supported=false;
  try{
    if(needsRemux(name))supported=canRemux(hint);
    else if(typeof document!=='undefined')supported=!!document.createElement('video').canPlayType(hint);
  }catch{/* Keep conservative defaults. */}
  return firstQuality(name,size,network(),supported);
}
export function preparePlayer(name:string,size:number){
  if(preferred(name,size)!=='original')void hlsModule().catch(()=>{});
  else if(needsRemux(name))prepareOriginal();
}

function PlaybackStats({player,bytes}:Pick<Props,'player'|'bytes'>){
  const [stats,setStats]=useState<ReturnType<typeof playbackStats>>();
  useEffect(()=>{
    const read=()=>{
      if(player.current&&!document.hidden)setStats(playbackStats(player.current,bytes));
    };
    read();const timer=setInterval(read,1500);
    return()=>clearInterval(timer);
  },[player,bytes]);
  return <div className="rounded-lg bg-chip px-3 py-2 text-xs text-muted space-y-1">
    {stats&&<div className="flex gap-x-4 gap-y-1 flex-wrap font-medium tabular-nums">
      <span>已缓冲 {stats.ahead} 秒</span><span>累计掉帧 {stats.dropped}</span>
      {stats.rate&&<span>原文件平均约 {stats.rate} Mbps</span>}
    </div>}
    <p>缓冲经常见底，先看网络。缓冲充足却频繁掉帧，可以试试降低清晰度或换支持此编码的设备。</p>
  </div>;
}

export function PanPlayer({account,id,name,bytes,resume,player,persist,onFailed,close,compact,expand,guest}:Props){
  const initial=()=>preferred(name,bytes);
  const [mode,setMode]=useState<PlaybackMode>('auto'),[quality,setQuality]=useState<Quality>(initial);
  const [notice,setNotice]=useState(''),[retry,setRetry]=useState(0);
  const [resolution,setResolution]=useState(''),[paused,setPaused]=useState(true);
  const [loading,setLoading]=useState(true),[failed,setFailed]=useState(false);
  const [buffering,setBuffering]=useState(false),[tap,setTap]=useState(false);
  const [detail,setDetail]=useState(''),direct=useRef(false);
  const [stats,setStats]=useState(false);
  const position=useRef(resume),playAfter=useRef(true),ready=useRef(false);
  const automatic=useRef(true),tried=useRef(new Set<Quality>());
  function choose(next:PlaybackMode){
    const v=player.current;
    if(v&&ready.current&&!failed){
      position.current=v.currentTime;playAfter.current=!v.paused;
      void persist(true);
    }
    const target=next==='auto'?initial():next;
    automatic.current=next==='auto';tried.current=new Set([target]);
    setNotice('');setMode(next);
    if(failed||direct.current&&target==='original'){direct.current=false;playAfter.current=true;setRetry(n=>n+1)}
    setQuality(target);
  }
  useEffect(()=>{
    const v=player.current;
    if(!v)return;
    let active=true,handled=false,dispose=()=>{},started=false,remuxing=false;
    const dropped=frameMonitor();
    let watchdog:ReturnType<typeof setTimeout>|undefined;
    const stalls:number[]=[];
    tried.current.add(quality);
    ready.current=false;
    setDetail('');setLoading(true);setBuffering(false);setTap(false);setResolution('');setFailed(false);onFailed(false);
    const clear=()=>{clearTimeout(watchdog);watchdog=undefined};
    const recover=(reason:'error'|'stall'|'decode')=>{
      if(!active||handled)return;
      const auto=automatic.current;
      const next=auto?nextQuality(quality,reason==='decode'?'stall':reason,tried.current,network()):
        reason==='error'&&quality!=='original'?'original':undefined;
      if(reason==='decode'&&!next){
        setNotice('当前设备解码吃力，可试试 1080p 或 720p。');return;
      }
      if(reason==='error'&&remuxing&&!next&&!direct.current){
        clear();handled=true;direct.current=true;
        setNotice('原画兼容模式不可用，尝试浏览器直接播放。');
        setRetry(n=>n+1);return;
      }
      if(reason==='stall'&&!next){
        if(!started&&!ready.current){
          if(!auto){setNotice('加载较慢，可切换到自动或较低清晰度。');return}
          setNotice('正在等待视频数据，可以重新选择清晰度。');
        }else setNotice('当前缓冲较慢，可切换清晰度或暂停片刻。');
        return;
      }
      clear();handled=true;
      if(ready.current&&v.currentTime>0)position.current=v.currentTime;
      if(next){
        if(!auto)setMode(next);
        setNotice((reason==='stall'?'缓冲较慢':reason==='decode'?'当前设备解码吃力':'该档位暂不可用')+'，已切换到'+qualityLabel(next)+'。');
        setQuality(next);
      }else{
        setFailed(true);onFailed(true);setLoading(false);setBuffering(false);
        setNotice(guest?'视频暂时无法播放，请重试或告诉站长。':
          v.error?.code===3?'浏览器无法解码此视频，可尝试其他清晰度或下载播放。':'视频加载失败，请检查网盘文件或尝试其他清晰度。');
      }
    };
    const error=()=>recover('error');
    const arm=(ms:number)=>{
      if(watchdog!==undefined||!active||handled)return;
      watchdog=setTimeout(()=>{
        watchdog=undefined;
        if(!active||handled||v.ended||!playAfter.current)return;
        if(typeof document!=='undefined'&&document.hidden){arm(ms);return}
        recover('stall');
      },ms);
    };
    const dimensions=()=>setResolution(v.videoHeight?v.videoWidth+' × '+v.videoHeight:'');
    const playing=()=>{
      if(!active||handled)return;
      clear();started=true;setLoading(false);setBuffering(false);setTap(false);setPaused(false);
    };
    const waiting=()=>{
      if(!active||handled||v.paused||v.ended||!playAfter.current)return;
      setBuffering(true);
      if(!started)return;
      const now=Date.now();
      if(!v.seeking&&(!stalls.length||now-stalls[stalls.length-1]>1200))stalls.push(now);
      while(stalls.length&&now-stalls[0]>25000)stalls.shift();
      arm(stalls.length>=3?900:4000);
    };
    const pausedByUser=()=>{
      dropped(0);
      if(ready.current&&!v.error){clear();setBuffering(false)}
    };
    const resumeWatch=()=>{if(ready.current&&v.readyState<3)arm(started?4500:8000)};
    const loaded=()=>{
      if(!active||handled)return;
      if(position.current>0&&position.current<v.duration-0.05)v.currentTime=position.current;
      ready.current=true;dimensions();setLoading(playAfter.current);
      if(playAfter.current){
        void v.play().catch(err=>{
          if(!active||handled)return;
          if(err?.name==='NotSupportedError'){error();return}
          clear();setPaused(true);setBuffering(false);setLoading(false);setTap(true);
        });
      }else clear();
    };
    const monitor=()=>{
      if(!active||handled||!started||v.paused||v.seeking||v.readyState<3||document.hidden){
        dropped(0);return;
      }
      if(dropped(Date.now(),v.getVideoPlaybackQuality?.()))recover('decode');
    };
    const events:Record<string,()=>void>={loadedmetadata:loaded,resize:dimensions,error,playing,waiting,timeupdate:monitor,
      pause:pausedByUser,play:resumeWatch,ended:clear};
    for(const [event,listener] of Object.entries(events))v.addEventListener(event,listener);
    // First-frame and sustained stalls share a bounded failover path. No
    // competing video request or speculative transfer is started.
    arm(automatic.current?8000:18000);
    if(quality==='original'){
      const nonce=globalThis.crypto?.randomUUID?.();
      const url=media(account,id)+(nonce?'&play='+nonce:'');
      if(needsRemux(name)&&!direct.current&&canRemux()){
        remuxing=true;
        try{
          dispose=startOriginal(v,url,position.current,bytes??0,{
            seek:seconds=>{
              if(!active||handled)return;
              clear();handled=true;ready.current=false;position.current=seconds;playAfter.current=!v.paused;setRetry(n=>n+1);
            },
            failed:error,
            info:info=>{
              if(!active||handled)return;
              const track=info.converted?' · '+info.audio.toUpperCase()+' 转 AAC 立体声':'';
              const codec=({hvc1:'HEVC',avc1:'H.264',vp09:'VP9',av01:'AV1'} as Record<string,string>)[info.codec.slice(0,4)];
              setDetail((codec||'视频')+' 原画 · 兼容封装'+track);
              const caps=navigator.mediaCapabilities;
              if(!caps?.decodingInfo)return;
              void caps.decodingInfo({type:'media-source',video:{contentType:'video/mp4; codecs="'+info.codec+'"',
                width:info.width,height:info.height,bitrate:info.bitrate,framerate:/60[ ._-]?fps|2160p60/i.test(name)?60:info.fps}})
                .then(result=>{
                  if(active&&!handled&&!started&&result.supported&&!result.smooth)recover('decode');
                }).catch(()=>{});
            }
          });
        }catch{error()}
      }else{
        setDetail('原画直连');v.src=url;
      }
    }else{
      const url='/api/pan/playlist?'+new URLSearchParams({account,id,quality}).toString();
      if(v.canPlayType('application/vnd.apple.mpegurl'))v.src=url;
      else void hlsModule().then(({default:Hls})=>{
        if(!active||handled)return;
        if(!Hls.isSupported()){error();return}
        const hls=new Hls({maxBufferLength:55,maxMaxBufferLength:95,backBufferLength:25,
          startFragPrefetch:true,startPosition:position.current});
        dispose=()=>hls.destroy();
        hls.on(Hls.Events.ERROR,(_,event)=>{if(event.fatal)error()});
        hls.attachMedia(v);hls.loadSource(url);
      }).catch(error);
    }
    return()=>{
      active=false;ready.current=false;clear();
      for(const [event,listener] of Object.entries(events))v.removeEventListener(event,listener);
      dispose();v.removeAttribute('src');v.load();
    };
  },[account,id,name,bytes,quality,retry,player,onFailed,guest]);
  const label=failed?'播放失败':tap?'点按播放':loading?'加载中…':buffering?'缓冲中…':resolution;
  const toggle=()=>{const v=player.current;if(v?.paused)void v.play().catch(()=>setTap(true));else v?.pause()};
  return <section className={compact?'card cinema-dock':'card cinema-player'} aria-label="视频播放器">
    <div className="relative shrink-0 overflow-hidden bg-black">
    <video ref={player} controls={!compact} controlsList={guest?'nodownload':undefined} playsInline preload="auto" className="bg-black"
      onTimeUpdate={e=>{if(ready.current){position.current=e.currentTarget.currentTime;void persist()}}}
      onPlay={()=>{setPaused(false);playAfter.current=true;setTap(false)}}
      onPause={e=>{setPaused(true);if(ready.current&&!e.currentTarget.error){setLoading(false);playAfter.current=false;void persist(true)}}}
      onEnded={()=>void persist(true)}/>
    {!compact&&!failed&&!tap&&(loading||buffering)&&<div className="absolute inset-0 grid place-items-center pointer-events-none" aria-hidden="true">
      <span className="rounded-full bg-black/70 text-white px-4 py-2 text-sm">{loading?'正在准备'+qualityLabel(quality):'缓冲中'}…</span>
    </div>}
    </div>
    {compact?<div className="flex items-center min-w-0 flex-1 gap-1">
      <button className="flex-1 min-w-0 text-left" onClick={expand}><span className="block truncate text-sm font-medium">{name}</span>
        <span className="text-xs text-accent">{label} · 返回播放页</span></button>
      <button className="btn-ghost" disabled={failed||loading} onClick={toggle}>{paused?'播放':'暂停'}</button>
      <button className="btn-ghost" onClick={close} aria-label="关闭播放">关闭</button>
    </div>:<div className="p-4 space-y-3">
      <h1 className="font-medium break-all">{name}</h1>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex gap-2 items-center">清晰度
          <select className="input text-sm" value={mode} onChange={e=>choose(e.target.value as PlaybackMode)}>
            <option value="auto">自动 · {qualityLabel(quality)}</option>
            <option value="original">原画</option>
            {['1080','720','480'].map(n=><option value={n} key={n}>{n}p</option>)}
          </select>
        </label>
        {tap?<button className="btn-primary" onClick={toggle}>点按播放</button>:
          <span role="status" className="text-xs text-muted flex-1">{label}{detail&&' · '+detail}</span>}
        <button className="btn-ghost" aria-expanded={stats} onClick={()=>setStats(v=>!v)}>播放状态</button>
        {!guest&&<a className="btn-ghost" href={media(account,id,true)}>下载</a>}
        <button className="btn-ghost" onClick={close}>关闭播放</button>
      </div>
      {stats&&<PlaybackStats player={player} bytes={bytes}/>}
      {notice&&<p role="status" className="text-warning text-sm">{notice} {mode==='original'&&
        <button className="btn-ghost" onClick={()=>choose('1080')}>试试 1080p</button>} {(failed||loading||buffering)&&
        <button className="btn-ghost" onClick={()=>{setNotice('');direct.current=false;playAfter.current=true;tried.current.clear();setRetry(n=>n+1)}}>重试</button>}</p>}
    </div>}
  </section>;
}
