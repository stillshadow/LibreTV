'use client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {badge,defaults,distribute,formatTime,groupFilms,tier,saved,type View,type Entry,type Group,type Film,type Setting,
  type Progress,type SavedFilm,type Sample,type Member} from '@/lib/screen';
import {Diary,films,invalidateSamples,lines,loadView,parallel,sample,screen,type Write} from '@/lib/screen-client';
import {announceSessionChange,recheckSession,useAuth} from './auth';
import {useToast} from './toast';
import {Icon} from './icon';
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
      <p>{member.guest?'访客记录只属于本次站点登录。创建成员后，可在手机和电脑间同步。':'观看进度、收藏、搜索记录和播放偏好仅在本成员的设备间同步。'}</p>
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
        const key=JSON.stringify(result.sources);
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
    <div className="waitState" role="status">{failure?<><p>未能读取成员和片源</p><button onClick={()=>setAttempt(n=>n+1)}>重新连接</button></>:'正在打开影阁…'}</div>}
  </main>;
}

type Page='home'|'play'|'fav';
const pages=[['home','首页'],['play','观看记录'],['fav','收藏']] as const;
function Library({view,rows,write,status}:{view:View;rows:Entry[];write:Write;status:string}){
  const {member,sources}=view;
  const [profile,setProfile]=useState(false),[page,setPage]=useState<Page>('home');
  const [selection,select]=useState<{group:Group;fromLibrary:boolean}>(),[input,setInput]=useState('');
  const [query,setQuery]=useState(''),[reload,setReload]=useState(0);
  const [found,setFound]=useState<Film[]>([]),[count,setCount]=useState(0),[errors,setErrors]=useState(0);
  const [quality,setQuality]=useState(0),[limit,setLimit]=useState(24);
  const [samples,setSamples]=useState<Record<string,Sample>>({});
  const [searching,focus]=useState(false);
  const form=useRef<HTMLFormElement>(null),scroll=useRef(0);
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
    return tier(samples[b.key])-tier(samples[a.key]);
  }),[groups,query,samples,quality]);
  const loading=count<sources.length;
  function search(q:string){
    q=q.trim();setFound([]);setSamples({});setInput(q);setQuery(q);setQuality(0);setPage('home');setReload(n=>n+1);
    focus(false);if(q)write('query:'+q,q);
  }
  function navigate(next:Page){
    setPage(next);setQuality(0);focus(false);
    if(next==='home'){if(query)setFound([]);setInput('');setQuery('')}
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
    const current=groups.find(g=>g.key===film.key);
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
    const ctrl=new AbortController(),signal=ctrl.signal;
    setFound([]);setSamples({});setCount(0);setErrors(0);setLimit(24);
    void parallel(sources,6,signal,async source=>{
      try{
        const rows=await films(member.id,source.id,query,signal);
        if(!signal.aborted)setFound(old=>[...old,...rows]);
      }catch{if(!signal.aborted)setErrors(n=>n+1)}
      finally{if(!signal.aborted)setCount(n=>n+1)}
    });
    return ()=>ctrl.abort();
  },[member.id,sources,query,reload]);
  const inspected=useRef(new WeakSet<Film>());
  const scan=useRef<{queue:Film[];active:number;ctrl:AbortController}>({queue:[],active:0,ctrl:new AbortController()});
  useEffect(()=>{
    const batch=scan.current={queue:[],active:0,ctrl:new AbortController()};
    inspected.current=new WeakSet();
    return ()=>batch.ctrl.abort();
  },[query,reload,member.id,sources,page,selection]);
  useEffect(()=>{
    if(selection||page!=='home')return;
    const batch=scan.current,signal=batch.ctrl.signal;
    const candidates=groups.slice(0,quality?Math.max(60,limit):limit);
    batch.queue=candidates.flatMap(group=>group.versions.slice(0,quality?4:2))
      .filter(f=>!inspected.current.has(f));
    async function inspect(){
      batch.active++;
      try{
        while(batch.queue.length&&!signal.aborted){
          const film=batch.queue.shift()!;
          inspected.current.add(film);
          try{
            const options=await lines(member.id,film,signal);
            for(const line of options.slice(0,quality?4:3)){
              if(signal.aborted)return;
              const info=await sample(member.id,film,{line,episode:line.episodes[0]},signal);
              if(signal.aborted)return;
              setSamples(current=>{
                const old=current[film.key];
                const rank=(s:Sample)=>tier(s)||tier(s.declared)*0.1;
                return !old||rank(info)>rank(old)?{...current,[film.key]:info}:current;
              });
              if(info.measured&&tier(info)>=2160)break;
            }
            if(!options.length&&!signal.aborted)setSamples(old=>old[film.key]?old:{...old,[film.key]:{failed:true}});
          }catch{if(!signal.aborted)setSamples(old=>old[film.key]?old:{...old,[film.key]:{failed:true}})}
        }
      }finally{batch.active--}
    }
    while(batch.active<4&&batch.queue.length)void inspect();
  },[groups,limit,member.id,quality,selection,page]);
  if(selection)return <ScreenWatch {...selection} viewer={member.id} sources={sources}
    progress={items.get('play:'+selection.group.key)?.value as Progress|undefined} setting={setting} close={close}
    write={write} favorite={items.has('fav:'+selection.group.key)} toggle={()=>toggle(selection.group)}/>;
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
  const feature=groups.find(g=>g.source!=='openfilms'&&g.poster)||groups.find(g=>g.source==='openfilms'&&g.id==='steel')||groups.find(g=>g.poster);
  const libraryRows=page==='play'?history:favorites;
  const measureCount=groups.filter(g=>samples[g.key]?.measured).length;
  const measuring=groups.slice(0,quality?Math.max(60,limit):limit).some(g=>!samples[g.key]);
  return <>
    <header className="cinemaTop">
      <button className="brand" onClick={()=>navigate('home')}><span><Play/></span>影阁</button>
      <nav aria-label="影片导航">{pages.map(([k,name])=><button key={k} aria-current={page===k&&(k!=='home'||!query)?'page':undefined}
        onClick={()=>navigate(k)}>{name}</button>)}</nav>
      <form className="find" ref={form} onSubmit={e=>{e.preventDefault();search(input)}} onBlur={e=>{if(!form.current?.contains(e.relatedTarget))focus(false)}}>
        <Icon name="search"/>
        <input value={input} type="search" maxLength={80} placeholder="搜索电影、剧集、动画" aria-label="搜索影片"
          onFocus={()=>focus(true)} onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')focus(false)}}/>
        <button type="submit">搜索</button>
        {searching&&queries.length>0&&<div className="recents"><strong>最近搜索</strong>
          {queries.map(r=><div key={r.key}><button type="button" onClick={()=>search(String(r.value))}>{String(r.value)}</button>
            <button aria-label="移除这条搜索" type="button" onClick={()=>remove(r)}><Icon name="close" className="w-4 h-4"/></button></div>)}</div>}
      </form>
      <button className="who" title={member.name+' · '+status} onClick={()=>setProfile(true)}>
        <span className="avatar">{member.name[0]}</span><span>{member.name}<small>{member.guest?'成员与同步':status}</small></span>
      </button>
    </header>
    <div className="cinemaBody">
      {page!=='home'?<>
        <div className="bar"><h1>{page==='play'?'观看记录':'我的收藏'}</h1><small>{libraryRows.length} 部</small></div>
        {libraryRows.length?shelf(libraryRows):<div className="waitState"><p>{page==='play'?'播放影片后，可以在这里继续观看。':'喜欢的影片可以收藏在这里。'}</p><button onClick={()=>navigate('home')}>去找影片</button></div>}
      </>:<>
        {!query&&feature&&<section className="feature">
          <Cover film={feature} priority/>
          <div className="featureCopy"><span>{feature.source==='openfilms'?'开放电影':'今日推荐'} · {feature.year} · {feature.type}</span>
            <h1>{feature.title}</h1>
            <p>{feature.summary?.split(' · ©')[0]}</p>
            <button className="mainAction" onClick={()=>watch(feature)}><Play/> {items.has('play:'+feature.key)?'继续观看':'立即播放'}</button>
            <button onClick={()=>toggle(feature)}><Icon name={items.has('fav:'+feature.key)?'check':'plus'}/>{items.has('fav:'+feature.key)?'已收藏':'收藏'}</button>
          </div>
        </section>}
        {!query&&history.length>0&&<><div className="bar"><h2>继续观看</h2><button onClick={()=>navigate('play')}>全部记录</button></div>{shelf(history.slice(0,4))}</>}
        <div className="bar resultBar">
          <div><h2>{query?'“'+query+'” 的搜索结果':'发现影片'}</h2>
            <small role="status">{groups.length} 部 · {loading?'正在搜索 '+count+'/'+sources.length+' 个来源':sources.length+' 个来源'}
              {measureCount?' · '+measureCount+' 部已测画质':''}{errors?' · '+errors+' 个来源暂不可用':''}</small></div>
          <div className="filters">{([[0,'全部'],[2160,'4K'],[1440,'2K 及以上'],[1080,'1080P 及以上']] as const).map(([q,n])=>
            <button key={q} aria-pressed={quality===q} onClick={()=>setQuality(q)}>{n}</button>)}
            <button title="刷新片源" aria-label="刷新片源" onClick={()=>{invalidateSamples(member.id);search(query)}}><Icon name="refresh"/></button></div>
        </div>
        {results.length?<div className="posters">
          {results.slice(0,limit).map(g=><Poster key={g.key} film={g} info={samples[g.key]} favorite={items.has('fav:'+g.key)}
            watch={()=>watch(g)} toggle={()=>toggle(g)}/>)}
        </div>:<div className="waitState" role="status">{loading?'正在搜索…':quality&&measuring?'正在抽样检测画质…':quality?'暂未实测到此清晰度。可切回全部，查看待检测的线路。':sources.length?'没有找到匹配的影片。可以试试原名或缩短关键词。':'当前还没有启用的片源。'}
          {quality>0&&<button onClick={()=>setQuality(0)}>查看全部</button>}</div>}
        {(limit<results.length||quality>0&&Math.max(60,limit)<groups.length)&&<button className="seeMore" onClick={()=>setLimit(v=>Math.max(quality?60:0,v)+24)}>继续加载</button>}
        {!query&&favorites.length>0&&<><div className="bar"><h2>我的收藏</h2><button onClick={()=>navigate('fav')}>查看全部</button></div>{shelf(favorites.slice(0,4))}</>}
        {!sources.some(s=>s.kind!=='collection')&&<p className="adminHint">当前仅启用开放电影。站长可在工作台「影阁 → 管理」添加片源或订阅。</p>}
      </>}
      <footer>影阁 · {member.guest?'访客记录仅在本次登录有效':status} <span>v{process.env.APP_VERSION}</span></footer>
    </div>
    {profile&&<Profile member={member} close={()=>setProfile(false)}/>}
  </>;
}
function Play(){return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden><path d="M6 4.6a1.6 1.6 0 0 1 2.4-1.4l12 7.4a1.6 1.6 0 0 1 0 2.8l-12 7.4A1.6 1.6 0 0 1 6 19.4z"/></svg>}
function Cover({film,priority=false}:{film:Film;priority?:boolean}){
  return film.poster?(
    // Poster requests need the signed same-site session, never an image optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={film.poster} alt="" loading={priority?'eager':'lazy'} decoding="async" onError={e=>{e.currentTarget.hidden=true}}/>
  ):null;
}
function Poster({film,info,favorite,watch,toggle}:{film:Group;info?:Sample;favorite:boolean;watch:()=>void;toggle:()=>void}){
  const n=film.versions.reduce((sum,v)=>sum+(v.lines?.length||1),0);
  const label=info?.measured?badge(info):info?.declared?'标称 '+badge(info.declared):info?'待播放确认':'检测中';
  return <article className="film">
    <button onClick={watch} className="filmOpen" aria-label={'播放 '+film.title}>
      <div className="art"><span>{film.title}</span><Cover film={film}/>
        <b className={info?.measured?'confirmed':''} title={info?.measured?info.width+' × '+info.height+' · 抽样检测':label}>{label}</b>
        <i>{film.updated||n+' 条线路'}</i><span className="overPlay"><Play/></span>
      </div>
      <strong>{film.title}</strong><small>{[film.year,film.type,film.versions.length>1?film.versions.length+' 个来源':''].filter(Boolean).join(' · ')}</small>
    </button>
    <button onClick={toggle} className="saveFilm" aria-pressed={favorite} aria-label={(favorite?'取消收藏 ':'收藏 ')+film.title}>
      <Icon name={favorite?'check':'plus'}/></button>
  </article>;
}
