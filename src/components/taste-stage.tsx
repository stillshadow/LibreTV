'use client';
import {useEffect,useRef,useState,type CSSProperties} from 'react';
import {PictureCredits} from './film-credit';
import {Icon} from './icon';
import {screen,type Write} from '@/lib/screen-client';
import {genres,nextBatch,orderedFilms,posterDeck,savedTastes,selectFilms,tasteLimit,type Discovery,type Genre,type PickReason} from '@/lib/screen-taste';
import type {CatalogItem,Entry,Film} from '@/lib/screen';

type Props={
  visible:boolean;viewer:string;ai:boolean;preferences:Entry['value']|undefined;items:Map<string,Entry>;
  sources:CatalogItem[];write:Write;watch:(film:Film)=>void;favorite:(film:Film)=>void;openSearch:()=>void;
};
type Phase='loading'|'ready'|'thinking'|'fallback'|'error';
type Snapshot=Discovery&ReturnType<typeof posterDeck>&{key:string;expires:number};
const iconPaths:Record<Genre,string>={
  科幻:'M13 6a6 6 0 1 0 5 6 6 6 0 0 0-5-6ZM6 11C-3 18 2 22 14 15S25 3 17 7M5 3v4M3 5h4',
  悬疑:'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0ZM14.5 14.5 21 21M8.4 8a2 2 0 1 1 3.1 2.3l-1 1M10.5 13h.01',
  喜剧:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM7.5 10l1-1 1 1M14.5 10l1-1 1 1M8 14q4 6 8 0Z',
  爱情:'M12 21C10 19 2 14 2 8a5 5 0 0 1 10-1A5 5 0 0 1 22 8c0 6-8 11-10 13Z',
  动作:'M13 2 4 14h7l-1 8 10-12h-8z',
  动画:'M7 7Q1 2 4 12a8 8 0 1 0 16 0q3-10-3-5Q12 4 7 7ZM8 12v1m8-1v1M10 16q2 2 4 0',
  剧情:'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1Zm0 0v14',
  冒险:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM16 8l-2 6-6 2 2-6Z',
  奇幻:'M10 3q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9Zm9 0v5m-2.5-2.5h5M19 16v4m-2-2h4',
  惊悚:'M2 12q10-14 20 0-10 14-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  纪录:'M3 6h12v12H3zM15 10l6-4v12l-6-4Z',
  经典:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l4 2M6 4 4 6'
};
function fallbackNote(error:unknown){
  const issue=error instanceof Error&&'issue' in error?error.issue:undefined;
  if(issue==='timeout'||error instanceof Error&&error.name==='TimeoutError')return 'AI 选片超时';
  if(issue==='busy')return 'AI 繁忙，请稍后重试';
  if(issue==='service')return 'DeepSeek 服务异常';
  if(issue==='network')return '小站未能连接 DeepSeek';
  if(error instanceof TypeError)return '设备未能连接小站';
  if(issue==='limit')return '今日 AI 次数已用完';
  return 'AI 暂不可用';
}
function Glyph({name}:{name:Genre}){
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={iconPaths[name]}/></svg>;
}
function StageImage({film}:{film:Film}){
  const [failed,setFailed]=useState(false);
  if(!film.poster||failed)return <span className="monogram" aria-hidden="true">{film.title.slice(0,1)}</span>;
  return (
    // The site's authenticated media proxy signs individual CMS covers.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={film.poster} alt="" decoding="async" onError={()=>setFailed(true)}/>
  );
}
export function TasteStage({visible,viewer,ai,preferences,items,sources,write,watch,favorite,openSearch}:Props){
  const likes=savedTastes(preferences),filter=likes.join(',');
  const identity=JSON.stringify([viewer,sources.map(s=>s.id),ai,filter]);
  const [failure,setFailure]=useState('');
  const [phase,setPhase]=useState<Phase>('loading'),[paused,pause]=useState(false);
  const [snapshot,setSnapshot]=useState<Snapshot>(),[hovered,choose]=useState('');
  const [slots,setSlots]=useState(12),[retry,request]=useState(0);
  const userAction=useRef(''),cache=useRef(new Map<string,Snapshot>()),touch=useRef(false);
  const wall=useRef<HTMLDivElement>(null),intent=useRef<ReturnType<typeof setTimeout>|null>(null);
  function cancelHover(){
    if(intent.current)clearTimeout(intent.current);
    intent.current=null;
  }
  function preview(key:string){
    cancelHover();
    // Passing over the second row on the way to Play / Save should not
    // silently switch the film that those controls apply to.
    intent.current=setTimeout(()=>{choose(key);intent.current=null},105);
  }
  useEffect(()=>cancelHover,[identity,visible,snapshot]);
  useEffect(()=>{
    const resize=()=>setSlots(window.innerWidth<=620?6:window.innerWidth<=960?8:12);
    resize();window.addEventListener('resize',resize);
    return ()=>window.removeEventListener('resize',resize);
  },[]);
  useEffect(()=>{
    if(!visible)return;
    const ctrl=new AbortController(),signal=ctrl.signal;
    const selected=savedTastes(filter);
    const explicit=filter!==''&&userAction.current===filter;
    const previous=cache.current.get(identity);
    const reused=previous&&previous.expires>Date.now()?previous:undefined;
    if(reused){
      setSnapshot(reused);setPhase('ready');
    }else setPhase('loading');
    const save=(data:Discovery)=>{
      const next={...data,...posterDeck(data.films,data.picks),key:identity,expires:Date.now()+240000};
      if(cache.current.size>=8)cache.current.delete(cache.current.keys().next().value!);
      cache.current.set(identity,next);setSnapshot(next);
    };
    const load=async()=>{
      try{
        const result=reused||await screen<Discovery>({action:'discover',viewer,genres:selected},signal);
        if(signal.aborted)return;
        if(!reused)save(result);
        userAction.current='';
        if(!explicit||!ai||!result.ticket||result.picks?.length){setPhase('ready');return}
        setPhase('thinking');
        try{
          const {picks}=await screen<{picks:PickReason[]}>({action:'curate',viewer,ticket:result.ticket},signal);
          if(!signal.aborted){save({...result,picks,ticket:undefined});setPhase('ready')}
        }catch(error){
          if(!signal.aborted){setFailure(fallbackNote(error));setPhase('fallback')}
        }
      }catch{if(!signal.aborted)setPhase('error')}
    };
    // Coalesce quick taps so an intermediate combination doesn't trigger
    // multiple paid requests. Already loaded covers can respond immediately.
    const timer=setTimeout(()=>void load(),explicit?540:0);
    return ()=>{clearTimeout(timer);ctrl.abort()};
  },[identity,filter,visible,viewer,ai,retry]);
  const current=snapshot?.key===identity?snapshot:undefined;
  const matches=current?.films||selectFilms(snapshot?.films.filter(f=>sources.some(s=>s.id===f.source))||[],likes);
  const all=current?.deck||orderedFilms(matches);
  const offset=Math.min(current?.offset||0,Math.max(0,all.length-slots));
  const batch=all.slice(offset,offset+slots);
  const entry=batch.find(row=>row.film.key===hovered)||batch[0];
  const film=entry?.film;
  const liked=!!film&&items.has('fav:'+film.key);
  const playing=!!film&&items.has('play:'+film.key);
  const loading=phase==='loading'||!current&&phase!=='error';
  const note=phase==='error'?'片库连接中断':loading?'正在匹配片库…':phase==='thinking'?'DeepSeek 正在选片…':
    current?.picks?.length?'DeepSeek 精选 · 随机搭配':current?.limited?'今日 AI 次数已用完 · 按类型匹配':
    phase==='fallback'?failure+' · 按类型匹配':likes.length?'按类型匹配':'从下方选择喜欢的类型';
  function change(list:Genre[]){
    const value=genres.filter(g=>list.includes(g)).join(',');
    userAction.current=value;choose('');
    write('tastes',value||null);
  }
  function again(){
    cache.current.delete(identity);userAction.current=filter;request(n=>n+1);
  }
  function shuffle(){
    if(!current||all.length<=slots)return;
    const next={...current,...nextBatch({deck:all,offset},slots)};
    cache.current.set(identity,next);
    setSnapshot(next);choose('');
  }
  return <div hidden={!visible}><section className="taste" aria-labelledby="tasteTitle" data-still={paused}>
    <div className="tasteHead">
      <div><h1 id="tasteTitle">{likes.length?likes.join(' · '):'今晚想看什么？'}</h1>
        <p role="status" className="tasteState" data-busy={loading||phase==='thinking'}>
          <span aria-hidden="true"/>{note}
          {phase==='error'?<button onClick={again}>重试</button>:
            !loading&&!all.length&&sources.length>0?<button onClick={again}>重新加载</button>:
            !loading&&phase!=='thinking'&&!(phase==='fallback'&&failure==='今日 AI 次数已用完')&&ai&&current?.ticket&&<button onClick={again}>{phase==='fallback'?'重试 AI 选片':'AI 选片'}</button>}
        </p>
      </div>
      <div className="tasteTools">
        {current&&all.length>slots&&<button onClick={shuffle}><Icon name="refresh" className="w-4 h-4"/>换一批</button>}
        <button className="motion" onClick={()=>pause(!paused)} aria-pressed={paused}
          title={paused?'恢复海报浮动':'暂停海报浮动'} aria-label={paused?'恢复海报浮动':'暂停海报浮动'}>
          <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path d={paused?'M5 2L18 10L5 18Z':'M4 3h4v14H4zM12 3h4v14h-4z'}/>
          </svg>
        </button>
      </div>
    </div>
    <div className="posterViewport">
    <div className="posterField" ref={wall} data-count={batch.length} aria-label="推荐电影">
      {batch.map(({film:f},i)=><div className="floater" key={f.key} style={{'--order':i} as CSSProperties}>
        <button className="floatCard" data-wide={f.poster?.startsWith('/stills/')&&!f.poster.includes('poster.')} data-picked={f.key===film?.key}
          aria-label={f.title+'，'+[f.year,f.type].filter(Boolean).join('，')} aria-describedby="tasteDetail"
          onPointerEnter={e=>{if(e.pointerType==='mouse')preview(f.key)}} onPointerLeave={cancelHover}
          onPointerDown={e=>{cancelHover();touch.current=e.pointerType!=='mouse'&&f.key!==film?.key}}
          onFocus={()=>{cancelHover();choose(f.key)}}
          onKeyDown={e=>{
            if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
            e.preventDefault();
            const step=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:e.key==='ArrowDown'?slots/2:-slots/2;
            wall.current?.querySelectorAll('button')[((i+step)%batch.length+batch.length)%batch.length]?.focus();
          }}
          onClick={e=>{
            if(touch.current&&e.detail!==0){touch.current=false;choose(f.key);return}
            watch(f);
          }}>
          <StageImage key={f.poster} film={f}/>
          <span className="floatTitle"><small>{[f.year,f.type].filter(Boolean).join(' · ')}</small><strong>{f.title}</strong></span>
        </button>
      </div>)}
      {!batch.length&&(loading?Array.from({length:slots},(_,i)=><div className="floatGhost" aria-hidden="true" key={i}/>):
        <div className="tasteEmpty">
          <strong>{phase==='error'?'暂时无法连接片库':likes.length?'这组偏好暂时没有匹配影片':sources.length?'片源暂未返回电影':'还没有启用片源'}</strong>
          <p>{sources.length?(likes.length?'换个类型试试，也可以直接搜索片名。':'可以选择下方类型，或直接搜索片名。'):'请联系站长启用片源。'}</p>
          {!!sources.length&&<button onClick={openSearch}>搜索影片</button>}
        </div>)}
    </div>
    </div>
    <div id="tasteDetail" className="tasteDetail">
      {film&&<>
        <div className="tasteCopy">
          <div><strong title={film.title}>{film.title}</strong><small>{[film.year,film.type].filter(Boolean).join(' · ')}</small></div>
          <p>{entry.reason||film.summary?.split(' · ').slice(0,film.id.startsWith('sky')?2:1).join(' · ')||'选中影片，即可查看播放线路。'}</p>
        </div>
        <div className="tasteActions">
          <button className="mainAction" onClick={()=>watch(film)}>
            <svg viewBox="0 0 20 20" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M4 2L18 10L4 18Z"/></svg>{playing?'继续观看':'立即播放'}
          </button>
          <button className="tasteSave" aria-label={liked?'取消收藏':'收藏影片'} aria-pressed={liked}
            onClick={()=>favorite(film)}><Icon name={liked?'check':'plus'}/><span>{liked?'已收藏':'收藏'}</span></button>
        </div>
      </>}
    </div>
    <div className="tasteDock">
      <div className="dockLabel"><strong>喜欢什么类型</strong><span>{likes.length?likes.length+' / '+tasteLimit:'最多选三种'}</span>
        {likes.length>0&&<button onClick={()=>change([])}>清空</button>}
      </div>
      <div className="genreList" role="group" aria-label="喜欢的类型，最多选三种">
        {genres.map(g=>{
          const active=likes.includes(g);
          return <button key={g} aria-pressed={active} disabled={!active&&likes.length>=tasteLimit}
            onClick={()=>change(active?likes.filter(a=>a!==g):[...likes,g])}>
            <Glyph name={g}/>{g}
          </button>;
        })}
      </div>
    </div>
  </section>
    <PictureCredits films={batch.map(row=>row.film)}/>
  </div>;
}
