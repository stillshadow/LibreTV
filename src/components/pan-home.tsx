'use client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {announceSessionChange,recheckSession,useAuth} from './auth';
import {ThemeToggle} from './theme';
import {PanPlayer} from './pan-player';
import {EpisodeList} from './pan-episodes';
import {PanSearch,ResourceRows} from './pan-search';
import {SharePanel} from './pan-share';
import {PanFiles} from './pan-files';
import {useCollection} from './pan-collection';
import {request,msg,displayTime,size,type PanState} from './pan-request';
import {createRunner} from '@/lib/pan-browser';
import {CLI_LIBRARY,type PanAccount,type PanFile,type PanHistory,type PanShare,type PanSource} from '@/lib/pan-model';

const tabs=[['search','找资源'],['favorites','我的影视库'],['history','观看历史']] as const;
type Tab=typeof tabs[number][0]|'files';
type View='browse'|'share'|'watch';
type Playing={id:string;name:string;bytes?:number;resume:number;source?:PanSource;siblings?:PanFile[];instance:number};

export function PanHome(){
  const auth=useAuth();
  const [state,setState]=useState<PanState|null>(null),[notice,setNotice]=useState('');
  const epoch=useRef(0);
  const refresh=useCallback(async()=>{
    const id=++epoch.current;
    try{
      const current=await request<PanState>('state');
      if(id===epoch.current){setState(current);if(current.account)setNotice('')}
    }catch(e){
      // Authentication errors recheck the site gate in request(). A transient
      // focus refresh must not destroy an already buffered player.
      if(id===epoch.current)setNotice(msg(e));
    }
  },[]);
  useEffect(()=>{
    const params=new URLSearchParams(window.location.search),error=params.get('panError');
    if(error)setNotice(error.slice(0,180));
    if(params.has('view')||params.has('legacy')||params.has('panError'))window.history.replaceState(null,'','/');
    void refresh();window.addEventListener('focus',refresh);
    return()=>window.removeEventListener('focus',refresh);
  },[refresh]);
  if(auth.verified&&state?.account)return <Cinema key={state.account.id} account={state.account} state={state} refresh={refresh} connectionError={notice}/>;
  return <main className="library-gate">
    <section className="library-access card">
      <h1>池边影的影视小站</h1>
      {notice&&<p className="text-warning break-words text-sm" role="alert">{notice}</p>}
      {!state?notice?<button className="btn-primary" onClick={recheckSession}>重新连接</button>:<p role="status">正在连接小站…</p>
      :state.configured?<><p className="text-muted text-sm">登录自己的百度网盘，搜索想看的影片。收藏和观看进度按账号独立保存。</p>
        <button className="btn-primary w-full" onClick={()=>window.location.assign('/api/pan/login')}>登录百度网盘</button></>
      :<p>网盘授权暂不可用，请联系站点主人。</p>}
      <button className="btn-ghost" onClick={()=>void auth.logout()}>退出站点</button>
    </section>
  </main>;
}

// Remount the entire private view when the account changes. In-flight responses,
// search state, player sources and the runner queue cannot follow another user.
export function Cinema({state,account,refresh,connectionError}:{state:PanState;account:PanAccount;refresh:()=>Promise<void>;connectionError?:string}){
  const auth=useAuth(),id=account.id,guest=!!state.guest;
  const [tab,setTab]=useState<Tab>('search'),[notice,setNotice]=useState('');
  const [view,setView]=useState<View>('browse');
  const [share,setShare]=useState<PanShare|null>(null),[playing,setPlaying]=useState<Playing|null>(null);
  const [failed,setFailed]=useState(false),instance=useRef(0);
  const [empty,setEmpty]=useState<Set<string>>(()=>new Set());
  const hideEmpty=useCallback((key:string,hidden:boolean)=>setEmpty(rows=>{
    if(rows.has(key)===hidden)return rows;
    const next=new Set(rows);if(hidden)next.add(key);else next.delete(key);
    return next;
  }),[]);
  const {shelf,history,save,loading,forget,removeRecord,reload,historyError,favoriteError}=useCollection(id);
  const runner=useMemo(()=>createRunner(body=>request('transfer',{account:id,...body})),[id]);
  const player=useRef<HTMLVideoElement>(null),last=useRef(0),menu=useRef<HTMLDetailsElement>(null);
  const origin=useRef(0),watch=view==='watch'&&!!playing,detail=view!=='browse';
  const shownShare=watch?playing?.source?.share:view==='share'?share:null;
  const progress=useCallback(()=>{
    const video=player.current;
    if(!playing||!video||video.readyState<1||video.duration<=0||!Number.isFinite(video.duration)||!Number.isFinite(video.currentTime))return;
    return {id:playing.id,name:playing.name,position:video.currentTime,duration:video.duration,source:playing.source};
  },[playing]);
  const persist=useCallback((force=false)=>{
    if(!force&&Date.now()-last.current<15000)return;
    const item=progress();if(!item)return;
    last.current=Date.now();
    return save(item);
  },[progress,save]);
  useEffect(()=>{
    if(!playing)return;
    const send=()=>{
      const item=progress();
      if(item)navigator.sendBeacon('/api/pan/progress',new Blob([JSON.stringify({account:id,...item})],{type:'application/json'}));
    };
    window.addEventListener('pagehide',send);
    return()=>window.removeEventListener('pagehide',send);
  },[playing,progress,id]);

  function enter(next:View){
    if(!detail)origin.current=window.scrollY;
    // A separate watch URL without file names, passwords or share IDs.
    // Same-document transitions keep the media element and its buffer alive.
    if(view!==next){
      const url=new URL(window.location.href);
      url.searchParams.set('view',next);
      window.history[detail?'replaceState':'pushState']({yinggeDetail:next},'',url);
    }
    setView(next);setNotice('');window.scrollTo(0,0);
  }
  function play(file:Pick<PanFile,'id'|'name'>&{size?:number},source?:PanSource,siblings?:PanFile[]){
    if(playing?.id===file.id&&!failed){enter('watch');return}
    void persist(true);last.current=0;enter('watch');
    const record=history.find(item=>item.id===file.id)??(source&&history.find(item=>
      item.source?.share.id===source.share.id&&item.source.videoId===source.videoId));
    const ref=source??record?.source;
    setShare(ref?.share??null);
    setFailed(false);
    const resume=record&&record.position<record.duration-3?record.position:0;
    setPlaying({id:file.id,name:file.name,bytes:file.size,resume,source:ref,siblings,instance:++instance.current});
  }
  const playLocal=(file:PanFile,files:PanFile[])=>play(file,undefined,files);
  const open=(value:PanShare)=>{enter('share');setShare(value)};
  const browse=useCallback(()=>{
    setNotice('');setView('browse');
    window.requestAnimationFrame(()=>window.scrollTo(0,origin.current));
  },[]);
  useEffect(()=>{
    const pop=(event:PopStateEvent)=>{
      const next=event.state?.yinggeDetail;
      if(next==='watch'&&playing||next==='share'&&share){setView(next);window.scrollTo(0,0)}
      else browse();
    };
    window.addEventListener('popstate',pop);
    return()=>window.removeEventListener('popstate',pop);
  },[playing,share,browse]);
  function back(){
    if(window.history.state?.yinggeDetail)window.history.back();
    else browse();
  }
  function closePlayer(){
    void persist(true);player.current?.pause();
    setPlaying(null);setFailed(false);
    if(watch)back();
  }
  function go(next:Tab){
    if(menu.current)menu.current.open=false;
    if(detail){origin.current=0;back()}
    setNotice('');setTab(next);
    if(next==='history'||next==='favorites')void reload();
    window.scrollTo(0,0);
  }
  async function logout(site=false){
    player.current?.pause();await persist(true);
    if(site){await auth.logout();return}
    try{await request('logout',{account:id});announceSessionChange();recheckSession()}catch(e){setNotice(msg(e))}
  }
  const destination=tab==='files'?'网盘文件':tab==='search'?'搜索结果':tabs.find(([key])=>key===tab)?.[1];
  return <div className="min-h-screen bg-page text-content">
    <header className="border-b border-line sticky top-0 z-20 bg-surface/95 backdrop-blur">
      <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-2 sm:gap-4">
        <button className="font-semibold sm:text-xl text-left min-w-0 truncate" onClick={()=>go('search')}>池边影的影视小站</button>
        <div className="flex-1"/>
        <ThemeToggle/>
        <details className="relative" ref={menu} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false}}>
          <summary className="cursor-pointer btn-ghost max-w-[35vw]"><span className="truncate">{account.name||'我的网盘'}</span> ▾</summary>
          <div className="absolute top-full mt-2 right-0 p-2 w-52 card shadow-lg grid gap-2">
            {guest?<><p className="text-xs text-muted p-2">本次登录的收藏和进度只在这个浏览器里可见。退出后无法找回。</p>
              <button className="btn-ghost" onClick={()=>window.location.assign('/api/pan/login')}>使用个人网盘</button></>:<>
              <button className="btn-ghost" onClick={()=>go('files')}>网盘文件与配对</button>
              <button className="btn-ghost" onClick={()=>void logout()}>退出个人网盘</button>
            </>}
            <button className="btn-ghost" onClick={()=>void logout(true)}>退出站点</button>
          </div>
        </details>
      </div>
    </header>
    <main className={'cinema-main mx-auto px-4 py-5 space-y-5 '+(playing&&!watch?'with-dock ':'')+(watch?'max-w-7xl':'max-w-6xl')}>
      <nav className="cinema-nav" aria-label="影视导航">
        {tabs.map(([key,label])=><button key={key} aria-pressed={!detail&&tab===key} onClick={()=>go(key)}>{guest&&key==='favorites'?'我的收藏':label}</button>)}
        {playing&&<button className="watch-tab" aria-pressed={watch} onClick={()=>enter('watch')}>播放中</button>}
      </nav>
      {detail&&<button className="btn-ghost" onClick={back}>‹ 返回{destination}</button>}
      {connectionError&&<div className="flex gap-2 items-center text-sm text-warning" role="status">
        <span>{connectionError}</span><button className="btn-ghost" onClick={()=>void refresh()}>重新连接</button>
      </div>}
      {notice&&<p role="status" className="text-sm rounded-lg bg-chip p-3 text-warning">{notice}</p>}
      {(historyError||favoriteError)&&<div role="status" className="flex items-center gap-2 text-sm text-warning">
        <span>{[historyError,favoriteError].filter(Boolean).join(' · ')}</span><button className="btn-ghost" onClick={()=>void reload()}>重新同步</button>
      </div>}
      <div className={watch?'watch-layout':detail?'max-w-3xl mx-auto':'cinema-idle'}>
        {playing&&<PanPlayer key={playing.instance} guest={guest} account={id} id={playing.id} name={playing.name} bytes={playing.bytes} resume={playing.resume}
          player={player} onFailed={setFailed} persist={persist} compact={!watch} expand={()=>enter('watch')} close={closePlayer}/>}
        {shownShare?<SharePanel key={shownShare.id} guest={guest} account={id} granted={account.paths.includes(CLI_LIBRARY)}
          refresh={refresh} runner={runner} share={shownShare} history={history} current={watch?playing?.source?.videoId:undefined} failed={watch&&failed}
          shelf={shelf} onEmpty={hideEmpty} play={play}/>:
          watch&&playing?.siblings&&<div className="card p-4">
            <EpisodeList files={playing.siblings} current={playing.id} size={size} play={file=>playLocal(file,playing.siblings!)}/>
          </div>}
      </div>
      <div hidden={detail||tab!=='search'}>
        {!detail&&tab==='search'&&history[0]&&history[0].position>0&&history[0].position<history[0].duration-3&&!playing&&
          <button className="resume-strip" onClick={()=>play(history[0],history[0].source)}>
            <span className="shrink-0 text-accent">继续观看</span><span className="truncate">{history[0].name}</span>
            <span className="ml-auto shrink-0 text-muted">{displayTime(history[0].position)}</span>
          </button>}
        <PanSearch account={id} guest={guest} expired={state.expired} configured={state.searchConfigured} local={guest||!!account.paths.length}
          play={playLocal} open={open} shelf={shelf} empty={empty}/>
      </div>
      {!detail&&tab==='favorites'&&<section className="space-y-4">
        <h1 className="text-lg font-semibold">我的收藏</h1>
        <ResourceRows shares={shelf.favorites} open={open} shelf={shelf}/>
        {loading?<p role="status">正在读取收藏…</p>:!shelf.favorites.length&&!favoriteError&&<div className="text-center py-12 space-y-4">
          <p className="text-muted">在搜索结果里点「收藏」，喜欢的影片就会出现在这里。</p>
          <button className="btn-primary" onClick={()=>go('search')}>找资源</button>
        </div>}
      </section>}
      {!guest&&tab==='files'&&<div hidden={detail}>
        <PanFiles account={account} state={state} play={playLocal} refresh={refresh} removeRecord={removeRecord}/>
      </div>}
      {!detail&&tab==='history'&&<section className="space-y-3">
        <h1 className="text-lg font-semibold">观看历史</h1>
        {history.map(item=><HistoryRow key={item.id} item={item} resume={()=>play(item,item.source)} forget={()=>void forget(item.id)}/>)}
        {loading?<p role="status">正在读取记录…</p>:!history.length&&!historyError&&<p className="text-muted">在小站播放视频后，就能从这里继续观看。</p>}
      </section>}
    </main>
  </div>;
}

function HistoryRow({item,resume,forget}:{item:PanHistory;resume:()=>void;forget:()=>void}){
  const done=item.duration>0&&item.position>=item.duration-3;
  return <article className="card p-4 flex flex-wrap gap-3 items-center">
    <div className="flex-1 min-w-[150px]">
      {item.source&&<p className="text-muted text-xs truncate mb-1">{item.source.share.title}</p>}
      <h2 className="break-all">{item.name}</h2>
      <div className="flex gap-3 items-center text-muted text-xs mt-2">
        {item.duration>0&&<progress className="max-w-28 w-1/3 h-1 accent-accent" aria-label="观看进度" value={item.position} max={item.duration}/>}
        {displayTime(item.position)} / {displayTime(item.duration)}
      </div>
    </div>
    <button className="btn-primary" onClick={resume}>{done?'重新观看':'继续观看'}</button>
    <button className="btn-ghost" onClick={forget}>移除</button>
  </article>;
}
