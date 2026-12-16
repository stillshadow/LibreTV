'use client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {flushSync} from 'react-dom';
import {badge,issues,defaults,distribute,formatTime,groupFilms,tier,saved,type View,type Entry,type Group,type Film,type Setting,
  type Progress,type SavedFilm,type Sample,type Member} from '@/lib/screen';
import {Diary,films,invalidateSamples,loadView,parallel,screen,type Write} from '@/lib/screen-client';
import {announceSessionChange,recheckSession,useAuth} from './auth';
import {useToast} from './toast';
import {Icon} from './icon';
import {Inspector,resultAction} from '@/lib/screen-inspect';
import {PictureCredits} from './film-credit';
import {TasteStage} from './taste-stage';
import {ScreenWatch} from './screen-watch';

function Profile({member,close}:{member:Member;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [mode,setMode]=useState<'main'|'create'|'join'>('main');
  const [text,setText]=useState(''),[secret,setSecret]=useState(''),[error,setError]=useState('');
  const [loading,setLoading]=useState(false),[adopt,setAdopt]=useState(member.guest);
  const {logout}=useAuth(),{toast}=useToast();
  useEffect(()=>{const el=ref.current!;el.showModal();return()=>el.close()},[]);
  async function submit(op:string){
    if(loading)return;
    setLoading(true);setError('');
    try{
      const response=await screen<{code?:string}>({action:'member',viewer:member.id,op,name:text.trim(),code:text.trim(),adopt});
      if(op==='code'){setSecret(response.code||'');return}
      if(op==='create')toast('成员已创建，点击头像可查看并保存同步码');
      announceSessionChange();recheckSession();
    }catch(e){setError((e as Error).message)}
    finally{setLoading(false)}
  }
  function select(next:typeof mode){setText('');setMode(next);setSecret('');setError('')}
  return <dialog className="profilePanel" ref={ref} onCancel={close} aria-labelledby="profileTitle">
    <div className="bar"><h2 id="profileTitle">{mode==='main'?'谁在观看？':mode==='create'?'新建成员':'在这台设备上继续'}</h2>
      <button aria-label="关闭" onClick={close}><Icon name="close"/></button></div>
    {mode==='main'?<>
      <div className="person"><span className="avatar">{member.name[0]}</span><strong>{member.name}</strong></div>
      <p>{member.guest?'访客记录只属于本次站点登录。创建成员后，可在手机和电脑间同步。':'选片偏好、观看进度、收藏和搜索记录仅在本成员的设备间同步。'}</p>
      {!member.guest&&(!secret?<button className="mainAction" disabled={loading} onClick={()=>submit('code')}>查看我的同步码</button>:
        <div className="shareCode">
          <code>{secret}</code>
          <button onClick={()=>navigator.clipboard.writeText(secret).then(()=>toast('同步码已复制')).catch(()=>toast('请选中同步码手动复制'))}>复制</button>
          <p>在另一台设备登录小站后，选择「使用同步码」。请妥善保管，这串码可以访问你的个人记录。</p>
        </div>)}
      <button className={member.guest?'mainAction':''} onClick={()=>select('create')}><Icon name="plus"/>新建成员</button>
      <button onClick={()=>select('join')}><Icon name="link"/>使用同步码</button>
      {!member.guest&&<button disabled={loading} onClick={()=>submit('leave')}>切回访客</button>}
      <button disabled={loading} onClick={()=>void logout()}>退出小站</button>
    </>:<form onSubmit={e=>{e.preventDefault();void submit(mode)}}>
      <label>{mode==='create'?'成员昵称':'个人同步码'}
        <input autoFocus required value={text} onChange={e=>setText(e.target.value)}
          minLength={mode==='create'?1:24} maxLength={mode==='create'?20:24}
          type={mode==='create'?'text':'password'} placeholder={mode==='create'?'怎么称呼你？':'24 位同步码'} autoComplete="off"/>
      </label>
      {mode==='join'?<p>在原设备选择头像，点「查看我的同步码」。</p>:<>
        <p>创建后请在头像菜单中保存同步码，以便在其他设备登录。</p>
        {member.guest&&<label><input type="checkbox" checked={adopt} onChange={e=>setAdopt(e.target.checked)}/>带上本次访客记录</label>}
      </>}
      <button type="submit" disabled={loading||!text.trim()} className="mainAction">{mode==='create'?'创建并使用':'切换成员'}</button>
      <button type="button" disabled={loading} onClick={()=>select('main')}>返回</button>
    </form>}
    {error&&<p role="alert">{error}</p>}
  </dialog>;
}

export function ScreenHome(){
  const [view,setView]=useState<View>(),[failure,setFailure]=useState(false);
  const [rows,setRows]=useState<Entry[]>([]),[pending,setPending]=useState(0);
  const [attempt,setAttempt]=useState(0);
  const diary=useRef<Diary|null>(null),{toast}=useToast();
  useEffect(()=>{
    let closed=false,loading=false,id='',signature='';
    async function refresh(){
      if(closed||loading)return;
      loading=true;
      try{
        const result=await loadView();
        if(closed)return;
        if(id&&result.member.id!==id){recheckSession();return}
        if(!id){
          id=result.member.id;
          diary.current=new Diary(id,result.entries,(next,queued)=>{setRows(next);setPending(queued)},
            ()=>toast('其他设备已更新，已保留云端记录','info'));
        }
        setFailure(false);
        const key=JSON.stringify([result.sources,result.ai]);
        if(key!==signature){signature=key;setView(result)}
        diary.current?.sync(result.entries);
      }catch{if(!closed)setFailure(true)}
      finally{loading=false}
    }
    const visible=()=>{if(!document.hidden)void refresh()};
    const timer=setInterval(visible,45000);
    window.addEventListener('online',visible);window.addEventListener('focus',visible);
    document.addEventListener('visibilitychange',visible);
    void refresh();
    return ()=>{
      closed=true;clearInterval(timer);diary.current?.close();
      window.removeEventListener('online',visible);window.removeEventListener('focus',visible);
      document.removeEventListener('visibilitychange',visible);
    };
  },[attempt,toast]);
  const write=useCallback<Write>((key,value)=>diary.current?.write(key,value),[]);
  return <main className="cinema">
    {view?<Library view={view} rows={rows} write={write} status={failure?'离线，恢复连接后同步':pending?'同步中':'已同步'}/>:
    <div className="waitState" role="status">{failure?<><p>未能读取成员和片源</p><button onClick={()=>setAttempt(n=>n+1)}>重新连接</button></>:'正在打开池边影的影视小站…'}</div>}
  </main>;
}

const pages=[['home','为你推荐'],['play','观看记录'],['fav','收藏']] as const;
type Page=typeof pages[number][0];
function Library({view,rows,write,status}:{view:View;rows:Entry[];write:Write;status:string}){
  const {member,sources}=view;
  const [profile,setProfile]=useState(false),[tab,setTab]=useState<Page>('home');
  const [selection,select]=useState<{group:Group;fromLibrary:boolean}>(),[input,setInput]=useState('');
  const [query,setQuery]=useState(''),[reload,setReload]=useState(0);
  const [found,setFound]=useState<Film[]>([]),[count,setCount]=useState(0),[errors,setErrors]=useState(0);
  const [quality,setQuality]=useState(0),[limit,setLimit]=useState(24);
  const [checking,setChecking]=useState(false);
  const inspector=useRef<Inspector|null>(null),force=useRef(false);
  const [samples,setSamples]=useState<Record<string,Sample>>({});
  const [searching,focus]=useState(false);
  const searchInput=useRef<HTMLInputElement>(null),scroll=useRef(0);
  const {toast}=useToast();
  const items=useMemo(()=>new Map(rows.map(r=>[r.key,r])),[rows]);
  const history=rows.filter(e=>e.key.startsWith('play:')),favorites=rows.filter(e=>e.key.startsWith('fav:'));
  const queries=rows.filter(e=>e.key.startsWith('query:')).slice(0,10);
  const setting=(items.get('settings')?.value as Setting)||defaults;
  const groups=useMemo(()=>groupFilms(distribute(found,sources)),[found,sources]);
  const results=useMemo(()=>groups.filter(f=>tier(samples[f.key])>=quality).sort((a,b)=>{
    if(query){
      const exact=Number(b.title===query)-Number(a.title===query);
      if(exact)return exact;
    }
    return 0;
  }),[groups,query,samples,quality]);
  const page=query?'results':tab;
  const loading=!!query&&count<sources.length;
  const action=resultAction(groups.length,results.length,limit,quality>0,loading,checking);
  const key=member.id;
  function openSearch(){
    // Reveal the compact input within the tap so mobile keyboards can open.
    flushSync(()=>focus(true));
    searchInput.current?.focus();
  }
  function search(q:string,fresh=false){
    q=q.trim();
    if(!q){openSearch();return}
    force.current=fresh;
    setFound([]);setSamples({});setInput(q);setQuery(q);setQuality(0);setLimit(24);setCount(0);setErrors(0);setReload(n=>n+1);
    searchInput.current?.blur();focus(false);window.scrollTo(0,0);write('query:'+q,q);
  }
  function navigate(next:Page){
    setTab(next);focus(false);window.scrollTo(0,0);
    setInput('');setQuery('');setQuality(0);
  }
  const leave=useCallback(()=>{
    select(undefined);
    requestAnimationFrame(()=>window.scrollTo(0,scroll.current));
  },[]);
  const close=useCallback(()=>{if(window.history.state?.screen)window.history.back();else leave()},[leave]);
  useEffect(()=>{
    window.addEventListener('popstate',leave);
    return()=>window.removeEventListener('popstate',leave);
  },[leave]);
  function watch(film:SavedFilm,fromLibrary=false){
    const current=query?groups.find(g=>g.key===film.key):undefined;
    scroll.current=window.scrollY;
    window.history.pushState({...window.history.state,screen:true},'',location.pathname+'#watch');
    window.scrollTo(0,0);
    select({group:current||{...film,versions:[{...film}]},fromLibrary:fromLibrary||loading});
  }
  function toggle(f:SavedFilm){
    const key='fav:'+f.key;
    const was=items.has(key);
    write(key,was?null:saved(f));toast(was?'已取消收藏':'已加入收藏');
  }
  function remove(r:Entry){
    write(r.key,null);
    toast('已移除','info',{action:{label:'撤销',onClick:()=>write(r.key,r.value)}});
  }
  useEffect(()=>{
    if(!query)return;
    const ctrl=new AbortController(),signal=ctrl.signal;
    const fresh=force.current;
    setFound([]);setSamples({});setCount(0);setErrors(0);setLimit(24);
    void parallel(sources,6,signal,async source=>{
      try{
        const rows=await films(key,source.id,query,signal,undefined,fresh);
        if(!signal.aborted)setFound(old=>[...old,...rows]);
      }catch{if(!signal.aborted)setErrors(n=>n+1)}
      finally{if(!signal.aborted)setCount(n=>n+1)}
    });
    return ()=>ctrl.abort();
  },[key,sources,query,reload]);
  useEffect(()=>{
    setChecking(false);
    if(!query||selection)return;
    const batch=new Inspector(key,force.current,(id,info)=>setSamples(old=>({...old,[id]:info})),setChecking);
    inspector.current=batch;
    return ()=>{batch.close();inspector.current=null};
  },[query,reload,key,sources,selection]);
  useEffect(()=>{
    inspector.current?.plan(groups.slice(0,limit),quality>0);
  },[groups,limit,key,quality,selection,query]);
  function shelf(data:Entry[]){
    return <div className="memoryGrid">{data.map(row=>{
      const movie=row.value as Progress;
      const p=items.get('play:'+movie.key)?.value as Progress|undefined;
      const detail=groups.find(g=>g.key===movie.key);
      return <article className="memory" key={row.key}>
        <button className="memoryBody" onClick={()=>watch(movie,true)}>
          <span className="stamp">{detail?.poster&&<Cover film={detail}/>}<Play/></span>
          <span><strong>{movie.title}</strong><small>{p?p.label+' · '+formatTime(p.time)+' / '+formatTime(p.duration):[movie.year,movie.type].filter(Boolean).join(' · ')||'点此播放'}</small></span>
        </button>
        {p&&p.duration>0&&<progress value={p.time} max={p.duration}/>}
        <button className="erase" aria-label={'移除 '+movie.title} onClick={()=>remove(row)}><Icon name="close" className="w-4 h-4"/></button>
      </article>;
    })}</div>;
  }
  const libraryRows=page==='play'?history:favorites;
  const measureCount=groups.filter(g=>samples[g.key]?.measured).length;
  const visibleHome=page==='home'&&!selection;
  const inspected=groups.slice(0,limit).filter(g=>samples[g.key]).length;
  return <>
    {selection&&<ScreenWatch {...selection} viewer={member.id} sources={sources}
      progress={items.get('play:'+selection.group.key)?.value as Progress|undefined} setting={setting} close={close}
      write={write} favorite={items.has('fav:'+selection.group.key)} toggle={()=>toggle(selection.group)}/>}
    <div hidden={!!selection}>
    <header className="cinemaTop" data-search={searching||!!query}>
      <button className="brand" onClick={()=>navigate('home')}><span><Play/></span>池边影的影视小站</button>
      <nav aria-label="影片导航">{pages.map(([k,name])=><button key={k} aria-current={page===k?'page':undefined}
        onClick={()=>navigate(k)}>{name}</button>)}</nav>
      <form className="find" role="search" onSubmit={e=>{e.preventDefault();search(input)}}
        onMouseDown={e=>{if((e.target as Element).closest('button'))e.preventDefault()}}
        onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))focus(false)}}>
        <Icon name="search"/>
        <input ref={searchInput} value={input} type="search" enterKeyHint="search" maxLength={80} placeholder="搜索电影、剧集、动画" aria-label="搜索影片"
          onFocus={()=>focus(true)} onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')e.currentTarget.blur()}}/>
        <button type="submit">搜索</button>
        {searching&&queries.length>0&&<div className="recents"><strong>最近搜索</strong>
          {queries.map(r=><div key={r.key}><button type="button" onClick={()=>search(String(r.value))}>{String(r.value)}</button>
            <button aria-label="移除这条搜索" type="button" onClick={()=>remove(r)}><Icon name="close" className="w-4 h-4"/></button></div>)}</div>}
      </form>
      {!searching&&!query&&<button className="quickSearch" aria-label="搜索影片" onClick={openSearch}><Icon name="search"/></button>}
      <button className="who" title={member.name+' · '+status} onClick={()=>setProfile(true)}>
        <span className="avatar">{member.name[0]}</span><span>{member.name}<small>{member.guest?'成员与同步':status}</small></span>
      </button>
    </header>
    <TasteStage visible={visibleHome} viewer={key} preferences={items.get('tastes')?.value}
      ai={!!view.ai} sources={sources} items={items} write={write} watch={f=>watch(f,true)} favorite={toggle}
      openSearch={openSearch}/>
    <div className="cinemaBody">
      {page==='home'?<>
        {history.length>0&&<><div className="bar"><h2>继续观看</h2><button onClick={()=>navigate('play')}>全部记录</button></div>{shelf(history.slice(0,4))}</>}
      </>:page!=='results'?<>
        <div className="bar"><h1>{page==='play'?'观看记录':'我的收藏'}</h1><small>{libraryRows.length} 部</small></div>
        {libraryRows.length?shelf(libraryRows):<div className="waitState"><p>{page==='play'?'播放影片后，可以在这里继续观看。':'喜欢的影片可以收藏在这里。'}</p><button onClick={openSearch}>搜索影片</button></div>}
      </>:<>
        <div className="bar resultBar">
          <div><h2>“{query}” 的搜索结果</h2>
            <small role="status">{groups.length} 部 · {loading?'正在搜索 '+count+'/'+sources.length+' 个来源':sources.length+' 个来源'}
              {measureCount?' · '+measureCount+' 部已实测':''}
              {checking?' · 检测中 '+inspected+'/'+Math.min(groups.length,limit):''}{errors?' · '+errors+' 个来源暂不可用':''}</small></div>
          <div className="filters">{([[0,'全部'],[2160,'4K'],[1440,'2K 及以上'],[1080,'1080P 及以上']] as const).map(([q,n])=>
            <button key={q} aria-pressed={quality===q} onClick={()=>{setQuality(q);if(!q)setLimit(24)}}>{n}</button>)}
            <button title="刷新片源" aria-label="刷新片源" onClick={()=>{invalidateSamples(member.id);search(query,true)}}><Icon name="refresh"/></button></div>
        </div>
        {results.length?<div className="posters">
          {results.slice(0,limit).map(g=><Poster key={g.key} film={g} info={samples[g.key]} favorite={items.has('fav:'+g.key)}
            watch={()=>watch(g)} toggle={()=>toggle(g)}/>)}
        </div>:<div className="waitState" role="status">
          {action==='loading'?'正在搜索可用来源…':action==='checking'?'正在检测画质，匹配的影片会直接显示。':
            action==='scan'?'这批影片中还没有测到符合条件的画质。':
            action==='clear'?'暂未测到符合条件的画质，部分线路需播放时确认。':
            sources.length?'没有找到匹配的影片，可以试试原名或缩短关键词。':'当前还没有启用的片源。'}
        </div>}
        {(action==='scan'||action==='more'||action==='clear')&&<button className="seeMore"
          onClick={()=>{if(action==='clear'){setQuality(0);setLimit(24)}else setLimit(v=>v+24)}}>
          {action==='scan'?'继续检测下一批':action==='clear'?'查看全部':'继续加载'}
        </button>}
        <PictureCredits films={results.slice(0,limit)}/>
        {!sources.some(s=>s.kind!=='collection')&&<p className="adminHint">{sources.length?'当前仅启用开放电影。':'暂无可用片源。'}站长可在工作台「影阁 → 管理」添加片源或订阅。</p>}
      </>}
      <footer>池边影的影视小站 · {member.guest?'访客记录仅在本次登录有效':status} <span>v{process.env.APP_VERSION}</span></footer>
    </div>
    </div>
    {profile&&<Profile member={member} close={()=>setProfile(false)}/>}
  </>;
}
function Play(){return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden><path d="M6 4.6a1.6 1.6 0 0 1 2.4-1.4l12 7.4a1.6 1.6 0 0 1 0 2.8l-12 7.4A1.6 1.6 0 0 1 6 19.4z"/></svg>}
function Cover({film,priority=false}:{film:Film;priority?:boolean}){
  return film.poster?(
    // Poster requests need the signed same-site session, never an image optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    <img key={film.poster} src={film.poster} alt="" loading={priority?'eager':'lazy'} decoding="async" onError={e=>{e.currentTarget.hidden=true}}/>
  ):null;
}
function Poster({film,info,favorite,watch,toggle}:{film:Group;info?:Sample;favorite:boolean;watch:()=>void;toggle:()=>void}){
  const n=film.versions.reduce((sum,v)=>sum+(v.lines?.length||1),0);
  const label=info?.measured?badge(info):info?.declared?'标称 '+badge(info.declared):info?.problem?issues[info.problem]:info?'待播放确认':'检测中';
  return <article className="film">
    <button onClick={watch} className="filmOpen" aria-label={'播放 '+film.title}>
      <div className="art"><span>{film.title}</span><Cover film={film}/>
        <b className={info?.measured?'confirmed':''} title={info?.measured?info.width+' × '+info.height+(info.cached?' · 缓存结果':' · 抽样检测'):label}>{label}</b>
        <i>{film.updated||n+' 条线路'}</i><span className="overPlay"><Play/></span>
      </div>
      <strong>{film.title}</strong><small>{[film.year,film.type,film.versions.length>1?film.versions.length+' 个来源':''].filter(Boolean).join(' · ')}</small>
    </button>
    <button onClick={toggle} className="saveFilm" aria-pressed={favorite} aria-label={(favorite?'取消收藏 ':'收藏 ')+film.title}>
      <Icon name={favorite?'check':'plus'}/></button>
  </article>;
}
