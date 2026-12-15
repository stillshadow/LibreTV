'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { announceSessionChange, recheckSession, useAuth } from './auth';
import { EpisodeList } from './pan-episodes';
import { PanSearch } from './pan-search';
import { ThemeToggle } from './theme';
import { CLI_LIBRARY, inLibrary } from '@/lib/pan-model';
import type { PanAccount, PanFile, PanHistory, PanShare } from '@/lib/pan-model';

async function request<T>(action:string,body?:Record<string,unknown>,query?:Record<string,string>,onShare?:(share:PanShare)=>void):Promise<T>{
  const url='/api/pan/'+action+(query?'?'+new URLSearchParams(query).toString():'');
  const res=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'}:{cache:'no-store'});
  if(res.ok&&res.body&&res.headers.get('content-type')?.includes('application/x-ndjson')){
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer='';
    try{
      for(;;){
        const {value,done}=await reader.read();
        if(done)throw Error('搜索中断，请重试');
        buffer+=value;
        const lines=buffer.split('\n');
        buffer=lines.pop()||'';
        for(const line of lines){
          const row=JSON.parse(line);
          if(Array.isArray(row.items))return row as T;
          if(row.share)onShare?.(row.share);
        }
      }
    }finally{reader.releaseLock()}
  }
  const result=await res.json();
  if(!res.ok){
    if(res.status===401||res.status===409||result.code==='SITE_UNAVAILABLE')recheckSession();
    throw Error(result.error||'请求失败');
  }
  return result as T;
}
function msg(error:unknown){return error instanceof Error?error.message:'请求失败'}
const displayTime=(seconds:number)=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
const size=(bytes:number)=>!bytes?'':bytes<1048576?Math.ceil(bytes/1024)+' KiB':bytes<1073741824?(bytes/1048576).toFixed(1)+' MiB':(bytes/1073741824).toFixed(2)+' GiB';
export function PanHome(){
  const auth=useAuth();
  const [state,setState]=useState<{configured:boolean;searchConfigured:boolean;account:PanAccount|null;libraryRoot:string|null;canCreate:boolean;libraryError?:string;readOnly?:boolean}|null>(null);
  const [tab,setTab]=useState<'search'|'files'|'history'>('files');
  const [input,setInput]=useState(''),[keyword,setKeyword]=useState(''),[searchIn,setSearchIn]=useState('title');
  const [episodeSlot,setEpisodeSlot]=useState<HTMLDivElement|null>(null);
  const [searchId,setSearchId]=useState(0);
  const [shares,setShares]=useState<PanShare[]>([]),[page,setPage]=useState(1),[pages,setPages]=useState(1);
  const [validation,setValidation]=useState<{checked:number;valid:number;invalid:number;unknown:number}|null>(null);
  const [dir,setDir]=useState(''),[filePage,setFilePage]=useState(1),[files,setFiles]=useState<PanFile[]>([]),[more,setMore]=useState(false),[fileReload,setFileReload]=useState(0);
  const [history,setHistory]=useState<PanHistory[]>([]),[playing,setPlaying]=useState<{id:string;name:string;resume:number;account:string}|null>(null);
  const [reading,setReading]=useState(false),[searching,setSearching]=useState(false),[notice,setNotice]=useState(''),[historyError,setHistoryError]=useState(''),[searchFailed,setSearchFailed]=useState(false);
  const busy=tab==='files'?reading:tab==='search'&&searching;
  const player=useRef<HTMLVideoElement>(null),last=useRef(0),requestId=useRef(0);
  const accountRef=useRef<string|null>(null),stateEpoch=useRef(0);
  const account=state?.account,roots=account?.paths??[];
  const root=roots.find(path=>inLibrary(path,dir,true))??state?.libraryRoot;
  const secondary=state?.readOnly||root===CLI_LIBRARY||root!==state?.libraryRoot;
  const [libraryBusy,setLibraryBusy]=useState(false),[deleting,setDeleting]=useState<string|null>(null);
  const [fileError,setFileError]=useState('');
  const dirRef=useRef(dir);
  useEffect(()=>{dirRef.current=dir},[dir]);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const epoch=++stateEpoch.current;
    const current=await request<NonNullable<typeof state>>('state');
    if(signal?.aborted||epoch!==stateEpoch.current)return;
    const next=current.account?.id||null;
    if(accountRef.current!==next){
      requestId.current++;accountRef.current=next;setDir(current.libraryRoot||'');setFilePage(1);
      setPlaying(null);setHistory([]);setFiles([]);setHistoryError('');setFileError('');setMore(false);
      setShares([]);setInput('');setKeyword('');setValidation(null);setSearching(false);setTab('files');
    }
    else if(current.account&&!current.account.paths.some(path=>inLibrary(path,dirRef.current,true))){
      setDir(current.libraryRoot||'');setFiles([]);setFilePage(1);
    }
    setState(current);
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    const update=()=>void refresh(controller.signal).catch(e=>{
      if(!controller.signal.aborted){accountRef.current=null;setState(null);setPlaying(null);setFiles([]);setHistory([]);setNotice(msg(e))}
    });
    update();window.addEventListener('focus',update);
    return()=>{controller.abort();window.removeEventListener('focus',update)};
  },[refresh]);
  useEffect(()=>{
    const params=new URLSearchParams(window.location.search),error=params.get('panError');
    if(error)setNotice(error.slice(0,180));
    if(params.has('view')||params.has('legacy')||params.has('panError'))window.history.replaceState(null,'','/');
  },[]);
  const reloadHistory=useCallback(async()=>{
    if(!account)return;
    try{const result=await request<{items:PanHistory[]}>('history',undefined,{account:account.id});if(accountRef.current===account.id){setHistory(result.items);setHistoryError('')}}
    catch(e){if(accountRef.current===account.id)setHistoryError(msg(e))}
  },[account]);
  useEffect(()=>{if(account)void reloadHistory()},[account,reloadHistory]);
  useEffect(()=>{
    if(!account||!root||tab!=='files'){setReading(false);return}
    let alive=true;
    setFiles([]);setMore(false);setReading(true);setFileError('');
    request<{files:PanFile[];more:boolean}>('files',undefined,{account:account.id,dir,page:String(filePage)})
      .then(result=>{if(alive&&accountRef.current===account.id){setFiles(result.files);setMore(result.more)}})
      .catch(e=>{if(alive&&accountRef.current===account.id)setFileError(msg(e))})
      .finally(()=>{if(alive)setReading(false)});
    return()=>{alive=false};
  },[account,root,tab,dir,filePage,fileReload]);
  async function search(query:string,nextPage:number){
    const term=query.trim();if(!term||!account)return;
    const generation=++requestId.current;
    setSearchId(generation);setSearching(true);setNotice('');setSearchFailed(false);setShares([]);setValidation(null);setKeyword(term);setTab('search');
    if(!state?.searchConfigured){setSearching(false);setSearchFailed(true);return}
    try{const result=await request<{items:PanShare[];totalPages:number;validation?:{checked:number;valid:number;invalid:number;unknown:number};balanceInsufficient?:boolean}>('search',{account:account.id,query:term,page:nextPage,searchIn,progressive:true},undefined,share=>{
      if(generation===requestId.current)setShares(rows=>[...rows,share]);
    });if(generation===requestId.current){setShares(rows=>rows.length===result.items.length?rows:result.items);setValidation(result.validation??null);setPage(nextPage);setPages(result.totalPages);if(result.balanceInsufficient)setNotice('搜索服务暂时不可用。')}}
    catch(e){if(generation===requestId.current){setSearchFailed(true);setNotice(msg(e))}}
    finally{if(generation===requestId.current)setSearching(false)}
  }
  function media(id:string,download=false){return '/api/pan/media?'+new URLSearchParams({id,account:account?.id||'',...(download?{download:'1'}:{})}).toString()}
  function persist(force=false){
    const video=player.current;
    if(!playing||accountRef.current!==playing.account||!video||!Number.isFinite(video.duration)||video.currentTime<0)return;
    if(!force&&Date.now()-last.current<15000)return;
    last.current=Date.now();
    return request('progress',{account:playing.account,id:playing.id,name:playing.name,position:video.currentTime,duration:video.duration}).catch(e=>{if(accountRef.current===playing.account)setHistoryError(msg(e))});
  }
  useEffect(()=>{
    if(!playing)return;
    const save=()=>{
      const video=player.current;
      if(!video||accountRef.current!==playing.account||!Number.isFinite(video.duration))return;
      const body=JSON.stringify({account:playing.account,id:playing.id,name:playing.name,position:video.currentTime,duration:video.duration});
      navigator.sendBeacon('/api/pan/progress',new Blob([body],{type:'application/json'}));
    };
    window.addEventListener('pagehide',save);
    return()=>window.removeEventListener('pagehide',save);
  },[playing]);
  function play(file:{id:string;name:string},position?:number){
    if(!account||accountRef.current!==account.id)return;
    persist(true);last.current=0;
    setPlaying({id:file.id,name:file.name,resume:position??history.find(h=>h.id===file.id)?.position??0,account:account.id});
    setNotice('');
  }
  useEffect(()=>{
    if(playing)player.current?.scrollIntoView({block:'center'});
  },[playing]);
  async function logout(){
    if(!account)return;
    player.current?.pause();
    await persist(true);
    if(accountRef.current!==account.id)return;
    try{await request('logout',{account:account.id});announceSessionChange();recheckSession()}catch(e){setNotice(msg(e))}
  }
  function openFolder(path:string){setFiles([]);setMore(false);setFileError('');setDir(path);setFilePage(1)}
  async function createLibrary(){
    if(!account||!state?.canCreate||libraryBusy)return;
    const owner=account.id;setLibraryBusy(true);setFileError('');
    try{const result=await request<{root:string}>('create-library',{account:owner});if(accountRef.current===owner){setDir(result.root);setFilePage(1);setFileReload(n=>n+1)}}
    catch(e){if(accountRef.current===owner)setFileError(msg(e))}
    finally{setLibraryBusy(false)}
  }
  async function deleteVideo(file:PanFile){
    if(!account||deleting||file.folder||!window.confirm('从你的百度网盘影视库删除视频「'+file.name+'」？'))return;
    const owner=account.id;setDeleting(file.id);setFileError('');
    if(playing?.id===file.id){player.current?.pause();await persist(true);setPlaying(null)}
    try{
      const result=await request<{ok:boolean;historyRemoved:boolean}>('delete-video',{account:owner,id:file.id,path:file.path,confirm:true});
      if(accountRef.current===owner){setFiles(previous=>previous.filter(item=>item.id!==file.id));setHistory(previous=>previous.filter(item=>item.id!==file.id));setFileReload(n=>n+1);if(!result.historyRemoved)setNotice('视频已删除，观看记录未同步移除。')}
    }catch(e){if(accountRef.current===owner)setFileError(msg(e))}
    finally{setDeleting(null)}
  }
  const goFiles=()=>{setNotice('');setFileReload(n=>n+1);setTab('files')};
  const logged=Boolean(auth.verified&&account);
  if(!account)return <main className="library-gate">
    <section className="library-access card">
      <h1>我的影视库</h1>
      {notice&&<p className="text-warning break-words text-sm" role="alert">{notice}</p>}
      {!state?notice?<button className="btn-primary" onClick={recheckSession}>重新连接</button>:<p role="status">正在检查网盘登录状态…</p>
      :state.configured?<><p className="text-muted text-sm">用自己的百度网盘登录。影片和观看记录按账号分开保存。</p>
        <button className="btn-primary w-full" onClick={()=>window.location.assign('/api/pan/login')}>登录百度网盘</button></>
      :<p>网盘授权暂不可用，请联系站点主人。</p>}
      <button className="btn-ghost" onClick={()=>void auth.logout()}>退出站点</button>
    </section>
  </main>;
  return <div className="min-h-screen bg-page text-content">
    <header className="border-b border-line sticky top-0 z-20 bg-surface/95 backdrop-blur">
      <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3 flex-wrap">
        <span className="text-xl font-semibold">池边影の影视小站</span>
        <div className="flex-1"/>
        <ThemeToggle/>
        <span className="text-sm text-muted truncate max-w-[42vw]">{account.name}</span>
        <button className="btn-ghost" onClick={()=>void logout()}>切换网盘</button>
        <button className="btn-ghost" onClick={async()=>{player.current?.pause();await persist(true);await auth.logout()}}>退出站点</button>
      </div>
    </header>
    <main className="max-w-6xl mx-auto px-4 py-8 space-y-6">
      <nav className="flex flex-wrap gap-2 border-b border-line pb-3" aria-label="私人影视库">
        {([['files','我的影视库'],['history','观看历史'],['search','找资源']] as const).map(([id,label])=>
          <button key={id} aria-pressed={tab===id} className={tab===id?'btn-primary':'btn-ghost'} onClick={()=>{setNotice('');setTab(id);if(id==='history')void reloadHistory()}}>{label}</button>)}
      </nav>
      {tab==='search'&&<section className="text-center space-y-3">
        <form className="flex gap-2 max-w-3xl mx-auto flex-wrap" onSubmit={e=>{e.preventDefault();void search(input,1)}}>
          <input className="input flex-1 min-w-0 basis-48" aria-label="搜索百度网盘资源" placeholder="搜索百度网盘资源" value={input} maxLength={100} onChange={e=>setInput(e.target.value)}/>
          <select className="input" aria-label="搜索范围" value={searchIn} onChange={e=>setSearchIn(e.target.value)}><option value="title">标题</option><option value="files">文件</option></select>
          <button className="btn-primary" disabled={!auth.verified||searching||!input.trim()}>搜索</button>
        </form>
      </section>}
      {notice&&<p role="status" className="text-sm rounded-lg bg-chip p-3 text-warning">{notice}</p>}
      {historyError&&<p role="status" className="text-sm text-warning">观看记录未同步：{historyError}</p>}
      {playing&&logged&&playing.account===account?.id&&<div className="flex flex-col lg:flex-row gap-4 items-start">
        <section className="card p-3 space-y-3 w-full min-w-0 lg:flex-1">
        <div className="flex gap-2 flex-wrap items-center"><h2 className="flex-1 font-medium break-all">{playing.name}</h2><a className="btn-ghost" href={media(playing.id,true)}>下载本地</a><button className="btn-ghost" onClick={()=>{const saved=persist(true);setPlaying(null);void Promise.resolve(saved).then(reloadHistory)}}>关闭</button></div>
        <video key={playing.id+'-'+playing.account} ref={player} src={media(playing.id)} controls autoPlay playsInline className="w-full max-h-[65vh] bg-black rounded-lg"
          onLoadedMetadata={e=>{const video=e.currentTarget;if(playing.resume>0&&playing.resume<video.duration-3)video.currentTime=playing.resume}}
          onTimeUpdate={()=>persist()} onPause={()=>persist(true)} onEnded={()=>persist(true)}
          onError={e=>setNotice(e.currentTarget.error?.code===3?'视频解码失败，请下载后用本地播放器打开。':'未能读取视频流或当前设备不支持此格式。可尝试下载原文件。')}/>
        </section>
        <div ref={setEpisodeSlot} className="w-full lg:w-80 min-w-0 empty:hidden">
          {tab==='files'&&files.some(f=>f.id===playing.id)&&<section className="card p-4">
            <EpisodeList files={files} current={playing.id} play={file=>play(file)} size={size}/>
          </section>}
        </div>
      </div>}
      {busy&&<p className="text-muted text-sm">正在读取…</p>}
      {tab==='search'&&<section className="space-y-3">
        <p className="text-muted text-sm">{keyword?'“'+keyword+'” 的搜索结果':state?.searchConfigured?'搜索影视库和百度分享。请仅使用有权观看的资源。':'搜索我的影视库'}</p>
        {validation&&validation.unknown>0&&!notice&&<p className="text-sm text-muted">部分链接暂时无法确认有效性，已隐藏。</p>}
        <PanSearch key={account.id} searchId={searchId} slot={episodeSlot} playingId={playing?.id} account={account.id} roots={roots} keyword={keyword} shares={shares}
          request={request} refreshState={refresh} size={size} play={play} open={path=>{openFolder(path);goFiles()}}/>
        {keyword&&!busy&&!searchFailed&&!shares.length&&<p className="text-muted">{validation?'本页没有确认有效的分享，可尝试下一页。':'没有找到可显示的百度网盘分享。'}</p>}
        {keyword&&!searchFailed&&<div className="flex gap-3 items-center justify-center"><button className="btn-ghost" disabled={busy||page<=1} onClick={()=>void search(keyword,page-1)}>上一页</button><span>{page} / {pages}</span><button className="btn-ghost" disabled={busy||page>=pages} onClick={()=>void search(keyword,page+1)}>下一页</button></div>}
        {shares.length>0&&<button className="btn-ghost" onClick={goFiles}>已保存，打开我的影视库</button>}
      </section>}
      {tab==='files'&&<section className="space-y-3">
        {!logged?<p className="text-muted">登录百度网盘后查看你的专属影视库。</p>:!root?<div className="card p-4 space-y-3">
          <p>{state?.libraryError||'尚未连接专属目录。'}</p>
          <button className="btn-primary" disabled={libraryBusy} onClick={async()=>{setLibraryBusy(true);try{await refresh()}catch(e){setNotice(msg(e))}finally{setLibraryBusy(false)}}}>{libraryBusy?'检测中…':'重新检测'}</button>
          <button className="btn-ghost" onClick={()=>window.location.assign('/api/pan/login')}>选择授权目录</button>
        </div>:<>
          {secondary&&<p className="text-sm text-muted">{root} · 只读</p>}
          {roots.length>1&&<nav aria-label="影视库目录" className="flex flex-wrap gap-2">
            {roots.map(path=><button key={path} aria-pressed={path===root} disabled={path===root}
              className={path===root?'btn-primary':'btn-ghost'} onClick={()=>openFolder(path)}>
              {path===CLI_LIBRARY?'转存影视库（只读）':'原影视库'}
            </button>)}
          </nav>}
          <div className="flex gap-2 flex-wrap items-center"><span className="text-muted text-sm break-all flex-1">{dir===root?'我的影视库':dir.slice(root.length+1)}</span><button className="btn-ghost" onClick={()=>{setFilePage(1);setFileReload(value=>value+1)}}>刷新</button>{dir!==root&&dir.startsWith(root+'/')&&<button className="btn-ghost" onClick={()=>openFolder(dir.slice(0,dir.lastIndexOf('/')))}>上一级</button>}</div>
          {fileError&&<p role="status" className="text-warning text-sm">{fileError}</p>}
          {fileError&&!secondary&&state?.canCreate&&dir===root&&<button className="btn-primary" disabled={libraryBusy} onClick={()=>void createLibrary()}>创建专属影视库</button>}
          {files.map(file=><article className="card p-3 flex items-center gap-3 flex-wrap" key={file.id}><span className="flex-1 break-all">{file.folder?'📁 ':''}{file.name}</span>{file.folder?<button className="btn-primary" onClick={()=>openFolder(file.path)}>打开</button>:<><span className="text-xs text-muted">{size(file.size)}</span><button className="btn-primary" onClick={()=>play(file)}>播放</button><a className="btn-ghost" href={media(file.id,true)}>下载</a>{!secondary&&<button className="btn-ghost text-danger" disabled={!!deleting} onClick={()=>void deleteVideo(file)}>{deleting===file.id?'删除中…':'删除'}</button>}</>}</article>)}
          {!busy&&!fileError&&!files.length&&<p className="text-muted">影视库暂无视频或子目录，请将有权观看的资源保存至专属文件夹后刷新。</p>}
          {(more||filePage>1)&&<div className="flex gap-2 justify-center items-center"><button className="btn-ghost" disabled={busy||filePage<=1} onClick={()=>setFilePage(p=>p-1)}>上一页</button><span>{filePage}</span><button className="btn-ghost" disabled={busy||!more} onClick={()=>setFilePage(p=>p+1)}>下一页</button></div>}
        </>}
      </section>}
      {tab==='history'&&<section className="space-y-3">
        {!logged?<p className="text-muted">登录百度网盘后查看该账号独立的观看记录。</p>:<>
          <p className="text-muted text-sm">记录按百度网盘账号同步，与其他账号隔离。</p>
          {history.map(item=><article key={item.id} className="card p-3 flex flex-wrap gap-3 items-center"><div className="flex-1"><h3 className="break-all">{item.name}</h3><p className="text-muted text-xs">{displayTime(item.position)} / {displayTime(item.duration)}</p></div><button className="btn-primary" onClick={()=>play(item,item.position)}>继续观看</button><button className="btn-ghost" onClick={()=>{void request('remove-history',{account:account?.id,id:item.id}).then(reloadHistory).catch(e=>setNotice(msg(e)))}}>移除</button></article>)}
          {!history.length&&<p className="text-muted">暂无观看记录。</p>}
        </>}
      </section>}
    </main>
  </div>
}
