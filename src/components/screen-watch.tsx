'use client';

import {useState,useEffect,useRef,useMemo} from 'react';
import {badge,compareEpisode,formatTime,issues,optionsFor,score,saved,tier,
  type CatalogItem,type Line,type Group,type Progress,type Setting,type Option,type Film,type Picture} from '@/lib/screen';
import {cacheSample,films,invalidateSamples,lines,parallel,sample,type Write} from '@/lib/screen-client';
import {Icon} from './icon';
import {FilmCredit} from './film-credit';
import {ScreenPlayer} from './screen-player';

type WatchProps={
  viewer:string; group:Group; progress?:Progress; setting:Setting; sources:CatalogItem[]; write:Write;
  close:()=>void; favorite:boolean; toggle:()=>void; fromLibrary:boolean;
};
export function qualityDescription(item:Option){
  const s=item.sample;
  if(item.bad)return '播放失败';
  if(!s)return '检测中';
  const size=s.measured?s:s.declared;
  const problem=s.problem&&issues[s.problem];
  const flag=s.measured?'实测':s.declared?'标称':problem||(s.failed?'待重试':'待播放确认');
  return [size?flag+' '+badge(size):flag,size&&size.width+'×'+size.height,
    !s.measured&&s.declared&&problem,
    s.format,s.bitrate&&((s.hls?'标称 ':'平均 ')+(s.bitrate/1000000).toFixed(1)+' Mbps'),
    s.cached?'缓存结果':s.latency!==undefined&&s.latency+' ms'].filter(Boolean).join(' · ');
}
export function ScreenWatch({viewer,group,progress,setting,sources,write,close,toggle,favorite,fromLibrary}:WatchProps){
  const [found,setFound]=useState<Line[]>([]);
  const [busy,setBusy]=useState(true),[episode,setEpisode]=useState(progress?.episode||'');
  const [selected,setSelected]=useState<Option>(),[options,setOptions]=useState<Option[]>([]);
  const [tab,setTab]=useState<'lines'|'episodes'>('lines');
  const [message,setMessage]=useState(''),[round,setRound]=useState(0),[rate,setRate]=useState(1);
  const initial=useRef(progress),pos=useRef(progress&&progress.time<progress.duration-10?progress.time:0);
  const now=useRef(selected);now.current=selected;
  const preference=setting.preference;
  const [lastError,setError]=useState('');
  const allEpisodes=useMemo(()=>{
    const m=new Map(found.flatMap(l=>l.episodes.map(e=>[e.key,e] as const)));
    return [...m.values()].sort(compareEpisode);
  },[found]);
  const active=episode||allEpisodes[0]?.key||'';
  const index=allEpisodes.findIndex(e=>e.key===active);
  const next=index>=0?allEpisodes[index+1]:undefined;
  useEffect(()=>{
    const run=new AbortController(),signal=run.signal;
    const seen=new Set<string>();
    const collect=async(film:Film)=>{
      const key=film.source+':'+film.id;
      if(seen.has(key)||film.key!==group.key)return;
      seen.add(key);
      try{
        const available=await lines(viewer,film,signal);
        if(!signal.aborted&&available.length){
          setFound(existing=>[...new Map([...existing,...available].map(l=>[l.key,l])).values()]);
          setEpisode(current=>current||available[0].episodes[0].key);
        }
      }catch{/* A source can fail without blocking the remaining results. */}
    };
    const resolve=async()=>{
      setBusy(true);
      // A stalled primary provider must not hold back all alternatives.
      const primary=parallel(group.versions,4,signal,collect);
      if((fromLibrary||!group.versions.length)&&!sources.some(s=>s.kind==='collection'&&s.id===group.source)){
        await parallel(sources.filter(s=>s.kind!=='collection'&&!group.versions.some(f=>f.source===s.id)),4,signal,async source=>{
          try{
            const matches=await films(viewer,source.id,group.title,signal);
            for(const row of matches)if(!signal.aborted&&row.key===group.key)await collect(row);
          }catch{/* Other sources are independent. */}
        });
      }
      await primary;
      if(!signal.aborted)setBusy(false);
    };
    void resolve();
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!document.fullscreenElement)close()};
    window.addEventListener('keydown',key);
    return ()=>{run.abort();window.removeEventListener('keydown',key)};
  },[group,viewer,round,fromLibrary,sources,close]);
  useEffect(()=>{
    const run=new AbortController(),signal=run.signal;
    const candidates=optionsFor(found,active);
    setOptions(prev=>candidates.map(c=>prev.find(p=>p.episode.ticket===c.episode.ticket)||c));
    const video=document.createElement('video');
    const supported=!!video.canPlayType('video/webm');
    void parallel(candidates,6,signal,async item=>{
      try{
        const info=await sample(viewer,group,item,signal,round>0);
        if(signal.aborted)return;
        const codec=info.codec?.split(',').map(c=>c.trim()).find(c=>/^(?:hvc1|hev1|av01|dvh1|dvhe)\./i.test(c));
        const mime='video/mp4; codecs="'+codec+'"';
        const incompatible=codec&&!video.canPlayType(mime)&&!window.MediaSource?.isTypeSupported?.(mime);
        setOptions(prev=>prev.map(p=>p.episode.ticket!==item.episode.ticket?p:
          {...p,sample:info,bad:p.bad||p.episode.webm&&!supported||!!incompatible&&!info.hls}));
      }catch{
        if(!signal.aborted)setOptions(prev=>prev.map(p=>p.episode.ticket===item.episode.ticket?{...p,sample:{failed:true}}:p));
      }
    });
    return ()=>run.abort();
  },[found,viewer,group,active,round]);
  const ranked=useMemo(()=>[...options].sort((a,b)=>score(b,preference)-score(a,preference)||
    Number(b.line.key===initial.current?.line)-Number(a.line.key===initial.current?.line)),[options,preference]);
  const latest=useRef(ranked);latest.current=ranked;
  const [ready,setReady]=useState(false);
  const hasOptions=options.length>0;
  useEffect(()=>{
    if(!active||!hasOptions)return;
    const timer=setTimeout(()=>setReady(true),preference==='quality'?2200:preference==='smooth'?650:1250);
    return ()=>clearTimeout(timer);
  },[active,hasOptions,preference]);
  useEffect(()=>{
    if(selected||!ranked.length||!ranked.every(o=>o.episode.key===active))return;
    const top=ranked.find(o=>!o.bad);
    if(!top){if(!busy)setError('当前集的线路都未能播放，可手动重试或选择其他集。');return}
    if(ready||!busy&&ranked.every(o=>o.sample)||preference==='quality'&&tier(top.sample)>=2160&&top.sample?.measured){
      setError('');setSelected(top);
    }
  },[selected,ranked,ready,busy,active,preference]);
  function change(key:string){
    if(key===active)return;
    pos.current=0;setError('');setMessage('');setSelected(undefined);setReady(false);setOptions([]);setEpisode(key);
  }
  function choose(option:Option){
    if(!option||option.episode.key!==active)return;
    if(now.current?.episode.ticket===option.episode.ticket)return;
    setSelected(option);setError('');setMessage('');
  }
  function prefer(value:Setting['preference']){
    write('settings',{...setting,preference:value});
    const best=ranked.filter(p=>!p.bad&&p.sample&&!p.sample.failed)
      .sort((a,b)=>score(b,value)-score(a,value))[0];
    if(selected&&best)choose(best);
  }
  const remember=(time:number,duration:number)=>{
    if(!selected||now.current?.episode.ticket!==selected.episode.ticket)return;
    pos.current=time;
    write('play:'+group.key,{...saved(group),time,duration,line:selected.line.key,episode:selected.episode.key,label:selected.episode.name});
  };
  function failure(reason:string){
    if(!selected)return;
    const other=latest.current.find(p=>!p.bad&&p.episode.key===active&&p.episode.ticket!==selected.episode.ticket);
    setOptions(prev=>prev.map(p=>p.episode.ticket===selected.episode.ticket?{...p,bad:true}:p));
    setSelected(other);
    if(!other)setError(reason+'，请尝试其他线路或重新加载。');
    else setMessage(reason+'，已切换到 '+other.line.source+' · '+other.line.name);
  }
  function actual(size:Picture){
    if(!selected)return;
    const item=latest.current.find(p=>p.episode.ticket===selected.episode.ticket);
    if(!item||item.sample?.measured&&item.sample.width===size.width&&item.sample.height===size.height)return;
    const data=cacheSample(viewer,group,item,{...item.sample,...size,measured:true,failed:false,cached:false,until:undefined,problem:undefined});
    setOptions(prev=>prev.map(p=>p.episode.ticket===selected.episode.ticket?{...p,sample:data}:p));
  }
  function refresh(){
    invalidateSamples(viewer,group);
    setError('');setMessage('');setFound([]);setSelected(undefined);setOptions([]);setReady(false);
    for(const f of group.versions)f.lines=undefined;
    setRound(v=>v+1);
  }
  const problem=lastError||(!busy&&!found.length?'暂未找到可播放线路':!busy&&index===-1?'没有找到之前观看的同一集，请手动选集。':'');
  const detail=group.versions.find(f=>f.id===group.id&&f.source===group.source);
  const credit=group.credit||detail?.credit;
  return <section className="watchGrid">
    <header className="watchHeader">
      <button onClick={close}><Icon name="chevronDown" className="h-4 w-4 rotate-90"/>返回</button>
      <h1>{group.title}</h1>
      <span>{allEpisodes[index]?.name}</span>
      <button aria-pressed={favorite} onClick={toggle}><Icon name={favorite?'check':'plus'}/>{favorite?'已收藏':'收藏'}</button>
    </header>
    <div className="watchMain">
      {selected?<ScreenPlayer key={selected.episode.ticket} item={selected} rate={rate} onRate={setRate}
        preference={preference} from={pos.current||setting.intro} outro={setting.outro}
        hasNext={!!next&&setting.next} onNext={()=>next&&change(next.key)} onFailure={failure}
        onProgress={remember} onSize={actual} onPosition={time=>{pos.current=time}}
        onStall={()=>setOptions(prev=>prev.map(p=>p.episode.ticket===selected.episode.ticket?{...p,stalls:(p.stalls||0)+1}:p))}/>
        :<div className="emptyScreen" role="status">
          <span>{problem||(!found.length?'正在查找播放线路':'正在比较清晰度和响应时间')}</span>
          {problem&&<button onClick={refresh}><Icon name="refresh"/>重新加载</button>}
          {!problem&&ranked[0]&&<button onClick={()=>choose(ranked[0])}>立即播放</button>}
        </div>}
      {message&&<p className="watchNote" role="status">{message}</p>}
      <div className="watchMeta"><span>{group.year}</span><span>{group.type}</span>
        {initial.current&&<span>上次看到 {initial.current.label} · {formatTime(initial.current.time)}</span>}
        <button onClick={refresh} title="更新播放地址"><Icon name="refresh"/>刷新线路</button>
      </div>
      <p className="synopsis">{group.summary||detail?.summary}</p>
      {credit&&<FilmCredit credit={credit}/>}
      {sources.some(s=>s.kind==='collection'&&s.id===group.source)&&<a href="/open-films.txt" target="_blank" rel="noreferrer">开放电影署名与许可 ↗</a>}
    </div>
    <aside className="watchPanel">
      <div className="switcher">
        <button aria-pressed={tab==='lines'} onClick={()=>setTab('lines')}>线路 {options.length}</button>
        <button aria-pressed={tab==='episodes'} onClick={()=>setTab('episodes')}>选集 {allEpisodes.length}</button>
      </div>
      {tab==='episodes'?<div className="episodeList">
        {allEpisodes.map(e=><button key={e.key} aria-pressed={e.key===active} onClick={()=>change(e.key)}>{e.name}</button>)}
      </div>:<>
        <select aria-label="选源偏好" value={preference} onChange={e=>prefer(e.target.value as Setting['preference'])}>
          <option value="auto">自动 · 均衡</option><option value="quality">画质优先</option><option value="smooth">流畅优先</option>
        </select>
        <div className="lineList">
          {ranked.map(p=><button key={p.episode.ticket} aria-pressed={p.episode.ticket===selected?.episode.ticket} onClick={()=>choose(p)}>
            <strong>{p.line.source} · {p.line.name}</strong>
            <small>{qualityDescription(p)}</small>
          </button>)}
          {!busy&&!options.length&&<p>此集暂时没有匹配的线路</p>}
        </div>
        <small className="probeHelp">实测来自视频画面，标称来自播放列表。刷新线路可重新检测。</small>
      </>}
      <details><summary>连播与片头片尾</summary>
        <label><input type="checkbox" checked={setting.next} onChange={e=>write('settings',{...setting,next:e.target.checked})}/>自动播放下一集</label>
        {(['intro','outro'] as const).map(k=><label key={k}>跳过片{k==='intro'?'头':'尾'}（秒）
          <input type="number" min="0" max="600" value={setting[k]} onChange={e=>write('settings',{...setting,[k]:Math.max(0,Math.min(600,Number(e.target.value)))})}/>
        </label>)}
      </details>
    </aside>
  </section>;
}
