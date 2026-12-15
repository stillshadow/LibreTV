'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import {adviceMap,directorySample,type DirectoryAdvice,type FileHints} from '@/lib/pan-suggestions';
import {CLI_LIBRARY,previewLink,type PanFile,type PanHistory,type PanShare,type PanSource} from '@/lib/pan-model';
import {newListing,scanVideos,type ShareRunner} from '@/lib/pan-browser';
import {EpisodeList} from './pan-episodes';
import {preparePlayer} from './pan-player';
import {request,msg,size} from './pan-request';
import {FavoriteButton,type ShelfControls} from './pan-search';

type Device={paired?:boolean;online:boolean;granted?:boolean;expired?:boolean};
type ConnectionProps={
  account:string;
  granted:boolean;
  guest?:boolean;
  refresh:()=>Promise<void>;
  ready?:(value:boolean)=>void;
};
export function Connection({account,granted,refresh,ready,guest}:ConnectionProps){
  const [device,setDevice]=useState<Device|null>(null),[code,setCode]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    let alive=true;
    const check=async()=>{
      try{
        const value=await request<Device>('transfer',{account,op:'status'});
        if(alive){setError('');setDevice(value);ready?.(value.online&&(guest?true:!!value.paired&&granted&&!!value.granted))}
      }catch(e){if(alive){setError(msg(e));ready?.(false)}}
    };
    if(!busy)void check();
    const timer=setInterval(()=>{if(!busy&&document.visibilityState==='visible')void check()},15000);
    return()=>{alive=false;clearInterval(timer)};
  },[account,ready,granted,revision,busy,guest]);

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
  if(guest){
    if(device?.online&&!error)return null;
    return <div className="text-sm text-muted space-y-2">
      <p role="status">{error||(!device?'正在连接家庭主机…':device.expired?'站长需要重新连接网盘，请稍后再试。':'家庭主机暂时离线。已点播的视频可以从观看历史继续看。')}</p>
      {(device||error)&&<button className="btn-ghost" onClick={()=>setRevision(n=>n+1)}>重新连接</button>}
    </div>;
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
          {!device?.paired&&<div className="rounded-lg bg-chip p-3 grid gap-2">
            <p>只想用浏览器？在百度手动保存视频到已授权目录，回小站搜索即可播放。</p>
            <p>要为这个网盘配置主机，在主机的工具目录运行 <code>node yingge-runner.mjs --pair</code>，把配对码填在下方。</p>
            <p>配对后运行 <code>node yingge-runner.mjs</code> 并保持电脑在线。不要把配对码发给别人。</p>
          </div>}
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
  play:(file:Pick<PanFile,'id'|'name'>&{size?:number},source:PanSource)=>void;
  onEmpty:(id:string,hidden:boolean)=>void;shelf:ShelfControls;
};
function useSuggestions(account:string,files:PanFile[],busy:boolean){
  const [hints,setHints]=useState<FileHints>(),[state,setState]=useState('');
  const [manual,setManual]=useState(0);
  const sample=useMemo(()=>directorySample(files),[files]);
  const started=useRef(false),controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>{
    if(busy||!sample.length||started.current)return;
    const timer=setTimeout(()=>{
      started.current=true;
      const job=controller.current=new AbortController();
      setState('working');
      void request<DirectoryAdvice>('organize',{account,tickets:sample.map(f=>f.analysis),automatic:manual===0},
        undefined,undefined,job.signal).then(result=>{
        if(!job.signal.aborted){setHints(adviceMap(sample,result));setState('done')}
      }).catch(e=>{if(!job.signal.aborted)setState(manual===0?'自动分析未应用，仍可直接选片。':msg(e))});
    },manual===0?600:0);
    return()=>clearTimeout(timer);
  },[account,busy,manual,sample]);
  const retry=()=>{started.current=false;setManual(n=>n+1)};
  return {hints,note:!sample.length?null:<div className="flex items-center flex-wrap gap-1 text-xs text-muted" role="status">
    {state==='done'?'DeepSeek 已辅助识别版本和集数，请以文件名为准。':
      !state||state==='working'?'DeepSeek 分析分享文件名、所在目录名和大致大小，可直接选片。':state}
    {!!state&&state!=='working'&&state!=='done'&&<button className="btn-ghost text-accent" disabled={busy} onClick={retry}>手动分析</button>}
  </div>};
}
export function SharePanel({runner,share,current,history,play,onEmpty,shelf,failed,...connection}:Props){
  const [ready,setReady]=useState(false),[reading,setReading]=useState(false);
  const [revision,setRevision]=useState(0),[error,setError]=useState(''),[saving,setSaving]=useState('');
  const [phase,setPhase]=useState('');
  const [list,setList]=useState(newListing),[videos,setVideos]=useState<PanFile[]>([]);
  const suggestions=useSuggestions(connection.account,videos,reading||!!saving||!ready);
  const mounted=useRef(true),writing=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
  useEffect(()=>{
    if(!ready||!list.pending.length)return;
    let alive=true;
    setReading(true);setError('');
    void scanVideos(list,share,runner,()=>alive,()=>setVideos(Array.from(list.videos.values(),row=>row.file)))
      .then(()=>{if(alive&&(!list.pending.length||list.videos.size))onEmpty(share.id,!list.videos.size)})
      .catch(e=>{if(alive)setError(msg(e))})
      .finally(()=>{if(alive)setReading(false)});
    return()=>{alive=false;setReading(false)};
  },[list,share,ready,revision,runner,onEmpty]);
  const watched=history.filter(h=>h.source?.share.id===share.id);
  const known=(id:string)=>failed&&current===id?undefined:watched.find(h=>h.source?.videoId===id);
  async function watch(file:PanFile){
    if(writing.current)return;
    preparePlayer(file.name,file.size);
    const saved=known(file.id),source={share,videoId:file.id};
    if(saved){play({...saved,size:file.size},source);return}
    const entry=list.videos.get(file.id);
    if(!entry||!ready)return;
    writing.current=true;
    setSaving(file.name);setError('');setPhase('');
    try{
      const result=await runner.watch(share,entry.location,file.id,()=>mounted.current,entry.file,setPhase);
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
      {!connection.guest&&<a className="btn-ghost" href={previewLink(share)} target="_blank" rel="noopener noreferrer">在百度预览 ↗</a>}
      {!current&&watched[0]?.source&&<button className="btn-primary" onClick={()=>play(watched[0],watched[0].source!)}>继续观看</button>}
      <span className="text-xs text-muted">{connection.guest?'点播会把所选视频保存到站长网盘的「访客点播」目录。已保存的可直接播放。':'百度原页可用时无需转存，进度由百度管理。'}</span>
    </div>
    {ready&&!reading&&list.pages>0&&<button className="btn-ghost btn-sm" disabled={!!saving} onClick={()=>{
      runner.clear(share);setList(newListing());setVideos([]);setError('');
    }}>重新读取目录</button>}
    <Connection {...connection} ready={setReady}/>
    {saving?<div role="status" className="space-y-1 text-sm">
      <p className="text-accent">{phase==='submitted'||phase==='uncertain'?'正在确认入库，确认后自动播放':
        phase==='running'||phase==='committed'?'正在转存所选视频':phase==='queued'?'等待主机接收':'核对已保存的视频'}…</p>
      <p className="text-muted truncate" title={saving}>{saving}</p>
    </div>:
      reading&&<p role="status" className="text-sm text-muted">已读 {list.pages} 页 · 找到 {videos.length} 个视频 · 可直接选集</p>}
    {error&&<p role="alert" className="text-sm text-warning">{error}</p>}
    {!!videos.length&&<>
      {!connection.guest&&<details className="text-xs text-muted leading-relaxed break-all">
        <summary className="cursor-pointer">仅保存所选视频到你的网盘 · 查看位置</summary>
        <p>已有文件可直接播放。看完可在百度网盘的 {CLI_LIBRARY} 中删除，收藏会保留。</p>
      </details>}
      {!reading&&suggestions.note}
      <EpisodeList files={videos} hints={suggestions.hints} collection={share.title} current={failed?undefined:current} play={file=>void watch(file)} size={size} disabled={!!saving||!ready}
        action={file=>known(file.id)?'继续观看':connection.guest?'点播并观看':failed&&file.id===current?'重新保存并观看':'保存并观看'}/>
    </>}
    {!reading&&!list.pending.length&&!videos.length&&<p role="status" className="text-muted">这个分享中没有找到可播放的视频，已从本次搜索隐藏。</p>}
    {ready&&!reading&&!!list.pending.length&&<button className="btn-ghost" disabled={!!saving} onClick={()=>setRevision(n=>n+1)}>{error?'重试':'继续查找其余视频'}</button>}
  </section>;
}
