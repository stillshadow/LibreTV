'use client';
import {useEffect,useRef,useState} from 'react';
import {CLI_LIBRARY,previewLink,type PanFile,type PanHistory,type PanShare,type PanSource} from '@/lib/pan-model';
import {newListing,scanVideos,type ShareRunner} from '@/lib/pan-browser';
import {EpisodeList} from './pan-episodes';
import {request,msg,size} from './pan-request';
import {FavoriteButton,type ShelfControls} from './pan-search';

type Device={paired:boolean;online:boolean;granted?:boolean};
type ConnectionProps={
  account:string;
  granted:boolean;
  refresh:()=>Promise<void>;
  ready?:(value:boolean)=>void;
};
export function Connection({account,granted,refresh,ready}:ConnectionProps){
  const [device,setDevice]=useState<Device|null>(null),[code,setCode]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    let alive=true;
    const check=async()=>{
      try{
        const value=await request<Device>('transfer',{account,op:'status'});
        if(alive){setDevice(value);ready?.(value.online&&value.paired&&granted&&!!value.granted)}
      }catch(e){if(alive){setError(msg(e));ready?.(false)}}
    };
    if(!busy)void check();
    const timer=setInterval(()=>{if(!busy&&document.visibilityState==='visible')void check()},15000);
    return()=>{alive=false;clearInterval(timer)};
  },[account,ready,granted,revision,busy]);

  async function pair(unlink=false){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const result=await request<Device>('transfer',{account,op:unlink?'unlink':device?.paired?'restore':'pair',code});
      setCode('');setDevice(result);
      if(unlink)ready?.(false);
      await refresh();
    }catch(e){setError(msg(e))}finally{setBusy(false)}
  }
  if(ready&&device?.paired&&granted&&device.online&&!error)return null;
  return <div className="space-y-2 text-sm">
    {error&&<p role="alert" className="text-warning">{error}</p>}
    {!device&&!error?<p role="status" className="text-muted">正在连接网盘…</p>:<>
      <p className="text-muted">{!device?'暂时无法连接。':device.paired?
        !granted?'需要重新连接网盘目录。':device.online?'本机工具已连接。':'请在配对电脑上启动本机工具。':
        '在小站内自动选集需要配对一次本机工具。'}</p>
      {(!device?.online||!granted)&&<button className="btn-ghost" disabled={busy} onClick={()=>{setError('');setRevision(r=>r+1)}}>重新检测</button>}
      <details>
        <summary className="cursor-pointer text-accent">{device?.paired?'管理配对':'设置站内选集'}</summary>
        <div className="pt-3 space-y-3">
          <p>使用同一百度账号在配对电脑登录本机工具。它只在点开资源时读取目录，选中「保存并观看」才会转存视频。</p>
          {!granted&&<div className="space-y-2">
            <p className="break-all">授权时选中「我的应用数据 / bdpan / 池边影的影视小站」，可保留原目录。</p>
            {device?.paired&&<button className="btn-primary mr-2" disabled={busy} onClick={()=>void pair()}>恢复连接</button>}
            <button className="btn-ghost" onClick={()=>window.location.assign('/api/pan/login')}>选择目录</button>
          </div>}
          {device?.paired?<button className="btn-ghost" disabled={busy} onClick={()=>void pair(true)}>解除配对</button>
            :<form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();void pair()}}>
              <input aria-label="配对码" className="input flex-1 min-w-0" type="password" autoComplete="off" placeholder="粘贴本机工具的配对码" value={code} onChange={e=>setCode(e.target.value)} maxLength={160}/>
              <button disabled={busy||!code.trim()} className="btn-primary">配对</button>
            </form>}
        </div>
      </details>
    </>}
  </div>;
}

type Props=Omit<ConnectionProps,'ready'>&{
  runner:ShareRunner;share:PanShare;current?:string;history:PanHistory[];failed:boolean;
  play:(file:Pick<PanFile,'id'|'name'>,source:PanSource)=>void;
  onEmpty:(id:string)=>void;shelf:ShelfControls;
};
export function SharePanel({runner,share,current,history,play,onEmpty,shelf,failed,...connection}:Props){
  const [ready,setReady]=useState(false),[reading,setReading]=useState(false);
  const [revision,setRevision]=useState(0),[error,setError]=useState(''),[saving,setSaving]=useState('');
  const [list]=useState(newListing),[videos,setVideos]=useState<PanFile[]>([]);
  const mounted=useRef(true),writing=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
  useEffect(()=>{
    if(!ready||!list.pending.length)return;
    let alive=true;
    setReading(true);setError('');
    void scanVideos(list,share,runner,()=>alive,()=>setVideos(Array.from(list.videos.values(),row=>row.file)))
      .then(()=>{if(alive&&!list.pending.length&&!list.videos.size)onEmpty(share.id)})
      .catch(e=>{if(alive)setError(msg(e))})
      .finally(()=>{if(alive)setReading(false)});
    return()=>{alive=false;setReading(false)};
  },[list,share,ready,revision,runner,onEmpty]);
  const watched=history.filter(h=>h.source?.share.id===share.id);
  const known=(id:string)=>failed&&current===id?undefined:watched.find(h=>h.source?.videoId===id);
  async function watch(file:PanFile){
    if(writing.current)return;
    const saved=known(file.id),source={share,videoId:file.id};
    if(saved){play(saved,source);return}
    const entry=list.videos.get(file.id);
    if(!entry||!ready)return;
    writing.current=true;
    setSaving(file.name);setError('');
    try{
      const result=await runner.watch(share,entry.location,file.id,()=>mounted.current);
      if(mounted.current)play(result,source);
    }catch(e){if(mounted.current)setError(msg(e))}
    finally{writing.current=false;if(mounted.current)setSaving('')}
  }
  return <section className="card p-4 sm:p-5 space-y-4">
    <div className="flex gap-3 flex-wrap items-start justify-between">
      <h2 className="font-semibold flex-1 min-w-32 break-all">{share.title}</h2>
      <FavoriteButton share={share} shelf={shelf}/>
    </div>
    <div className="flex items-center flex-wrap gap-3">
      <a className="btn-ghost" href={previewLink(share)} target="_blank" rel="noopener noreferrer">在百度预览 ↗</a>
      {!current&&watched[0]?.source&&<button className="btn-primary" onClick={()=>play(watched[0],watched[0].source!)}>继续观看</button>}
      <span className="text-xs text-muted">百度原页可用时无需转存，进度由百度管理。</span>
    </div>
    <Connection {...connection} ready={setReady}/>
    {saving?<p role="status" className="text-accent text-sm break-all">正在核对网盘，保存后自动播放「{saving}」…</p>:
      reading&&<p role="status" className="text-sm text-muted">正在查找视频… 已找到 {videos.length} 个</p>}
    {error&&<p role="alert" className="text-sm text-warning">{error}</p>}
    {!!videos.length&&<>
      <p className="text-xs text-muted leading-relaxed break-all">「保存并观看」仅将所选视频存至自己的网盘，已有文件会直接播放。看完可在百度网盘的 {CLI_LIBRARY} 中删除。</p>
      <EpisodeList files={videos} current={failed?undefined:current} play={file=>void watch(file)} size={size} disabled={!!saving||!ready}
        action={file=>known(file.id)?'继续观看':failed&&file.id===current?'重新保存并观看':'保存并观看'}/>
    </>}
    {!reading&&!list.pending.length&&!videos.length&&<p role="status" className="text-muted">这个分享中没有找到可播放的视频，已从本次搜索隐藏。</p>}
    {ready&&!reading&&!!list.pending.length&&<button className="btn-ghost" disabled={!!saving} onClick={()=>setRevision(n=>n+1)}>{error?'重试':'继续查找其余视频'}</button>}
  </section>;
}
