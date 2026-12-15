'use client';
import {useEffect,useRef,useState,type RefObject} from 'react';
import {media} from './pan-request';

type Props={
  account:string;id:string;name:string;resume:number;guest?:boolean;
  player:RefObject<HTMLVideoElement|null>;
  persist:(force?:boolean)=>unknown;
  onFailed:(value:boolean)=>void;
  close:()=>void;compact:boolean;expand:()=>void;
};
type Quality='original'|'1080'|'720'|'480';
export function PanPlayer({account,id,name,resume,player,persist,onFailed,close,compact,expand,guest}:Props){
  const [quality,setQuality]=useState<Quality>('original'),[notice,setNotice]=useState('');
  const [retry,setRetry]=useState(0),[resolution,setResolution]=useState(''),[paused,setPaused]=useState(true);
  const [loading,setLoading]=useState(true),[failed,setFailed]=useState(false);
  const position=useRef(resume),playAfter=useRef(true),ready=useRef(false);
  function remember(){
    const v=player.current;
    if(!v||!ready.current)return;
    position.current=v.currentTime;playAfter.current=!v.paused;
    void persist(true);
  }
  function choose(next:Quality){
    remember();setNotice('');setQuality(next);
  }
  useEffect(()=>{
    const v=player.current;
    if(!v)return;
    let active=true,handled=false,dispose=()=>{};
    ready.current=false;
    setLoading(true);setResolution('');setFailed(false);onFailed(false);
    const error=()=>{
      if(!active||handled)return;
      handled=true;
      if(ready.current&&v.currentTime>0)position.current=v.currentTime;
      if(quality!=='original'){
        setNotice('该档位暂不可用，已切回原画。实际可用画质取决于百度授权与视频转码。');
        setQuality('original');
      }else{
        setFailed(true);onFailed(true);setLoading(false);
        setNotice(guest?'这段视频暂时无法播放，请尝试其他清晰度或告诉站长。':
          v.error?.code===3?'浏览器无法解码此视频，可尝试其他清晰度或下载播放。':'原画加载失败，请检查网盘文件或尝试其他清晰度。');
      }
    };
    const dimensions=()=>setResolution(v.videoHeight?v.videoWidth+' × '+v.videoHeight:'');
    const loaded=()=>{
      if(!active||handled)return;
      if(position.current>0&&position.current<v.duration-3)v.currentTime=position.current;
      ready.current=true;dimensions();setLoading(false);
      if(playAfter.current)void v.play().catch(()=>{if(active)setPaused(true)});
    };
    v.addEventListener('loadedmetadata',loaded);
    v.addEventListener('resize',dimensions);
    v.addEventListener('error',error);
    const timeout=setTimeout(()=>{if(!ready.current)error()},25000);
    if(quality==='original')v.src=media(account,id);
    else{
      const url='/api/pan/playlist?'+new URLSearchParams({account,id,quality}).toString();
      if(v.canPlayType('application/vnd.apple.mpegurl'))v.src=url;
      else void import('hls.js').then(({default:Hls})=>{
        if(!active||handled)return;
        if(!Hls.isSupported()){error();return}
        const hls=new Hls({maxBufferLength:25,backBufferLength:30,startPosition:position.current});
        dispose=()=>hls.destroy();
        hls.on(Hls.Events.ERROR,(_,event)=>{if(event.fatal)error()});
        hls.loadSource(url);hls.attachMedia(v);
      }).catch(error);
    }
    return()=>{
      active=false;ready.current=false;clearTimeout(timeout);
      v.removeEventListener('loadedmetadata',loaded);
      v.removeEventListener('resize',dimensions);
      v.removeEventListener('error',error);
      dispose();v.removeAttribute('src');v.load();
    };
  },[account,id,quality,retry,player,onFailed,guest]);
  return <section className={compact?'card cinema-dock':'card cinema-player'} aria-label="视频播放器">
    <video ref={player} controls={!compact} controlsList={guest?'nodownload':undefined} playsInline className="bg-black"
      onTimeUpdate={e=>{if(ready.current){position.current=e.currentTarget.currentTime;void persist()}}}
      onPlay={()=>{setPaused(false);playAfter.current=true}}
      onPause={()=>{setPaused(true);if(ready.current){playAfter.current=false;void persist(true)}}}
      onEnded={()=>void persist(true)}/>
    {compact?<div className="flex items-center min-w-0 flex-1 gap-1">
      <button className="flex-1 min-w-0 text-left" onClick={expand}><span className="block truncate text-sm font-medium">{name}</span>
        <span className="text-xs text-accent">{failed?'加载失败 · ':loading?'加载中 · ':''}返回播放页</span></button>
      <button className="btn-ghost" disabled={failed||loading} onClick={()=>{
        const v=player.current;if(v?.paused)void v.play().catch(()=>{});else v?.pause();
      }}>{paused?'播放':'暂停'}</button>
      <button className="btn-ghost" onClick={close} aria-label="关闭播放">关闭</button>
    </div>:<div className="p-4 space-y-3">
      <h1 className="font-medium break-all">{name}</h1>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex gap-2 items-center">清晰度
          <select className="input text-sm" value={quality} onChange={e=>choose(e.target.value as Quality)}>
            <option value="original">原画</option>
            {['1080','720','480'].map(n=><option value={n} key={n}>{n}p</option>)}
          </select>
        </label>
        <span role="status" className="text-xs text-muted flex-1">{loading?'加载中…':resolution}</span>
        {!guest&&<a className="btn-ghost" href={media(account,id,true)}>下载</a>}
        <button className="btn-ghost" onClick={close}>关闭播放</button>
      </div>
      {notice&&<p role="status" className="text-warning text-sm">{notice} {failed&&<button className="btn-ghost" onClick={()=>{setNotice('');playAfter.current=true;setRetry(n=>n+1)}}>重试</button>}</p>}
    </div>}
  </section>;
}
