'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from './auth';
import { ThemeToggle } from './theme';
import { credits, publicVideo, type Film, type Programme } from '@/lib/screening';
import { bindPlayback } from '@/lib/screening-playback';
import { requestLogin } from '@/lib/client-api';

function Player({film}:{film:Film}){
  const detail=credits[film.id],video=useRef<HTMLVideoElement>(null);
  const [state,setState]=useState<'ready'|'failed'|'recovering'>('ready');
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const element=video.current;
    if(!element)return;
    return bindPlayback(element,{
      id:film.id,src:film.src,report:setState,
      backup:detail?'/screening/'+film.id+'.mp4':undefined
    });
  },[film.id,film.src,detail,attempt]);
  return <article className="screening-feature">
    <video ref={video} controls playsInline preload={detail?'metadata':'none'} aria-label={film.title}
      poster={detail?'/screening/'+film.id+'.jpg':undefined}/>
    {state==='recovering'&&<p role="status" className="mt-3 text-muted">连接中断，正在恢复播放…</p>}
    {state==='failed'&&<p role="alert" className="mt-3 text-warning">影片加载失败，请检查连接或更换浏览器。
      <button className="btn-ghost" onClick={()=>{setState('ready');setAttempt(x=>x+1)}}>重试</button></p>}
    <h1>{film.title}</h1>
    {film.description&&<p className="text-muted leading-relaxed break-words">{film.description}</p>}
    {detail&&<p className="text-muted text-xs leading-relaxed mt-3">
      <a href={detail.source} rel="noreferrer" target="_blank">{detail.name}</a> · © Blender Foundation / caminandes.com · {detail.year} ·
      {' '}<a href={detail.terms} rel="noreferrer" target="_blank">{detail.license}</a> · 仅转码，封面取自影片
    </p>}
  </article>;
}

function Editor({programme,save,saving}:{programme:Programme;save:(films:Film[])=>Promise<boolean>;saving:boolean}){
  const [title,setTitle]=useState(''),[source,setSource]=useState(''),[description,setDescription]=useState('');
  const [confirm,setConfirm]=useState(false),[remove,setRemove]=useState('');
  const src=publicVideo(source.trim()),films=programme.films;
  const duplicate=films.some(film=>film.src===src);
  return <main className="screening-admin">
    <section>
      <h1>公开片单</h1>
      <p className="text-muted text-sm mb-4">已上架的影片无需登录即可播放。下架仅移出片单，原地址仍可访问。</p>
      {films.map((film,i)=><article className="screening-row" key={film.id}>
        <div className="flex-1 min-w-0"><b className="block break-words">{film.title}</b>
          <small className="block text-muted break-all mt-1">{credits[film.id]?.name||new URL(film.src).hostname}</small>
        </div>
        {remove===film.id?<><span>从片单移除？</span><button className="btn-ghost" onClick={()=>setRemove('')}>取消</button>
          <button disabled={saving} className="btn-ghost text-danger" onClick={()=>void save(films.filter(item=>item!==film))}>确认移除</button></>:
        <div className="flex items-center gap-1">
          {i>0&&<button disabled={saving} className="btn-ghost" onClick={()=>void save([film,...films.filter(item=>item!==film)])}>置顶</button>}
          <button disabled={saving} className={film.visible?'btn-ghost':'btn-primary'} onClick={()=>void save(films.map(row=>row===film?{...film,visible:!film.visible}:row))}>{film.visible?'下架':'上架'}</button>
          {!credits[film.id]&&<button disabled={saving} className="btn-ghost text-danger" onClick={()=>setRemove(film.id)}>移除</button>}
        </div>}
      </article>)}
    </section>
    <form className="screening-form" onSubmit={async event=>{
      event.preventDefault();
      if(!src||!title.trim()||duplicate||!confirm||saving||films.length>=50)return;
      if(await save([{id:crypto.randomUUID(),title,src,description,visible:true},...films])){
        setSource('');setTitle('');setDescription('');setConfirm(false);
      }
    }}>
      <h2>上架影片</h2>
      <label>片名<input className="input" value={title} onChange={e=>setTitle(e.target.value)} required maxLength={80}/></label>
      <label>公开直链<input className="input" type="url" placeholder="https://…/movie.mp4" value={source} required maxLength={700} onChange={e=>{setSource(e.target.value);setConfirm(false)}}/></label>
      <p className="text-xs text-muted">{duplicate?'该地址已在片单中。':source&&!src?'请填写 HTTPS 的 MP4 或 WebM 直链，不能包含登录信息、参数或网盘分享。':'请使用支持在线播放的永久地址。私人影视库不会自动公开。'}</p>
      <label>简介或署名（选填）<textarea className="input resize-y" value={description} maxLength={180} onChange={e=>setDescription(e.target.value)}/></label>
      <label className="flex gap-2 items-center"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>我有权向所有访客公开此影片和地址</label>
      <button className="btn-primary w-full" disabled={saving||!confirm||!title.trim()||!src||duplicate||films.length>=50}>{films.length>=50?'片单已满':'发布到网站'}</button>
    </form>
  </main>;
}

export function Screening({manage,embedded}:{manage:boolean;embedded:boolean}){
  const auth=useAuth();
  const [programme,setProgramme]=useState<Programme|null>(null);
  const [selected,setSelected]=useState(''),[notice,setNotice]=useState(''),[saving,setSaving]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [reading,setReading]=useState(false);
  const ready=!manage||auth.verified;
  useEffect(()=>{
    setNotice('');
    if(!ready){setProgramme(null);setReading(false);return}
    setReading(true);
    const controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]);
    fetch('/api/screening'+(manage?'?manage=1':''),{cache:'no-store',signal})
      .then(async response=>{
        const data=await response.json().catch(()=>null);
        if(controller.signal.aborted)return;
        if(response.status===401&&manage){requestLogin();return}
        if(!response.ok||!Array.isArray(data?.films)){
          setNotice(data?.error||'暂时无法读取片单');return;
        }
        if(!manage){
          try{setSelected(localStorage.getItem('screening:last')||'')}catch{/* Private mode. */}
        }
        setProgramme(data);
      }).catch(()=>{if(!controller.signal.aborted)setNotice('读取片单失败，请检查网络后重试')})
      .finally(()=>{if(!controller.signal.aborted)setReading(false)});
    return ()=>controller.abort();
  },[manage,attempt,ready]);
  const save=useCallback(async(films:Film[])=>{
    if(!programme||reading||saving||!manage||!ready)return false;
    setSaving(true);setNotice('');
    try{
      const response=await fetch('/api/screening',{method:'POST',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json','X-Screening-Action':'publish'},
        body:JSON.stringify({revision:programme.revision,films})});
      if(response.status===401){requestLogin();return false}
      const result=await response.json().catch(()=>null);
      if(!response.ok||!Array.isArray(result?.films)){setNotice(result?.error||'请重新读取片单，确认保存结果');return false}
      setProgramme(result);setNotice('片单已更新');return true;
    }catch{setNotice('连接中断，请重新读取片单，确认保存结果');return false}
    finally{setSaving(false)}
  },[programme,reading,saving,manage,ready]);
  const film=programme?.films.find(row=>row.id===selected)??programme?.films[0];
  return <div className="screening">
    <header>
      <div className="screening-bar">
        <span className="screening-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><path d="M7 4.8a1 1 0 0 1 1.5-.87l12 7.2a1 1 0 0 1 0 1.74l-12 7.2A1 1 0 0 1 7 19.2Z" fill="currentColor"/></svg></span>
        <b className="mr-auto">{manage?'放映管理':'池边影的影视小站'}</b>
        <nav>
          <Link href={'/?view=library'+(embedded?'&desktop=1':'')} className="btn-ghost">私人影视库</Link>
          {!embedded&&<Link href={manage?'/':'/?view=manage'} className="btn-ghost">{manage?'去观影':'管理'}</Link>}
          {manage&&auth.verified&&<button className="btn-ghost" disabled={saving} onClick={()=>void auth.logout()}>退出</button>}
          <ThemeToggle/>
        </nav>
      </div>
    </header>
    {notice&&<div role="status" className="screening-note">{notice}
      {notice!=='片单已更新'&&<button className="btn-ghost" onClick={()=>setAttempt(value=>value+1)}>重新读取</button>}</div>}
    {!ready?<main className="screening-login"><h1>管理影视小站</h1>
      <p className="text-muted">使用站点密码管理放映片单。私人文件需另行登录网盘。</p>
      <button className="btn-primary" disabled={!auth.checked} onClick={auth.openLogin}>站点登录</button>
    </main>:!programme?(!notice&&<p role="status" className="text-center p-10 text-muted">正在读取片单…</p>):
    manage?<Editor programme={programme} save={save} saving={saving||reading}/>:film?
    <main className="screening-watch">
      <Player key={film.id} film={film}/>
      <aside><h2>放映列表 <small className="text-muted">{programme.films.length}</small></h2>
        {programme.films.map(item=><button key={item.id} className="screening-choice" aria-pressed={item.id===film.id}
          onClick={()=>{
            try{localStorage.setItem('screening:last',item.id)}catch{/* Private mode. */}
            setSelected(item.id);window.scrollTo({top:0});
          }}>
          <span className="screening-still" style={credits[item.id]?{backgroundImage:'url(/screening/'+item.id+'.jpg)'}:undefined}/>
          <span className="min-w-0 break-words">{item.title}<small className="block mt-1 text-muted">{credits[item.id]?.duration||'在线影片'}</small></span>
        </button>)}
      </aside>
    </main>:<p className="text-center p-10 text-muted">目前没有上架的影片。</p>}
  </div>;
}
