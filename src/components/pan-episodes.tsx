'use client';
import React,{useEffect,useMemo,useRef,useState} from 'react';
import {episodeGroups} from '@/lib/pan-episodes';
import type {PanFile} from '@/lib/pan-model';
import type {FileHints} from '@/lib/pan-suggestions';

export function EpisodeList({files,current,play,disabled=false,size,action,collection,hints}:{
  collection?:string;
  hints?:FileHints;
  action?:(file:PanFile)=>string;
  files:PanFile[];current?:string;play:(file:PanFile)=>void;disabled?:boolean;size:(bytes:number)=>string;
}){
  const [desc,setDesc]=useState(false),[term,setTerm]=useState(''),[folder,setFolder]=useState('');
  const [original,setOriginal]=useState(false);
  const [filter,setFilter]=useState<'all'|'main'|'light'|'extra'|'regular'>('all');
  const [limit,setLimit]=useState(100);
  const box=useRef<HTMLDivElement>(null);
  const tagged=hints&&!original?Array.from(hints.values()):[];
  const groups=useMemo(()=>{
    const matches=filter==='all'||original||!hints?files:files.filter(file=>{
      const hint=hints.get(file.id);
      return filter==='regular'?!hint?.extra:hint?.[filter];
    });
    return episodeGroups(matches,desc,term,collection,original,hints);
  },[files,desc,term,collection,original,hints,filter]);
  const activeGroup=groups.find(g=>g.rows.some(r=>r.file.id===current));
  const selected=groups.find(g=>g.key===folder)||activeGroup||groups[0];
  const list=selected?.rows||[];
  const index=list.findIndex(row=>row.file.id===current);
  const series=list.length>0&&list.every(row=>!!row.part);
  const step=desc?-1:1;
  const total=groups.reduce((sum,g)=>sum+g.rows.length,0);
  const shown=Math.max(limit,index+10);
  useEffect(()=>{
    if(!box.current)return;
    const element=box.current.querySelector<HTMLElement>('[aria-current=true]');
    box.current.scrollTop=element?Math.max(0,element.offsetTop-box.current.clientHeight/3):0;
  },[current,selected?.key,desc,term,index]);
  if(!files.length)return null;
  return <div className="space-y-3 min-w-0">
    <div className="flex items-center gap-2 flex-wrap">
      <h3 className="font-semibold flex-1">{series?'选集':'视频'} <span className="text-muted text-sm font-normal">· {total}{groups.length>1?' / '+groups.length+' 组':''}</span></h3>
      {current&&activeGroup&&activeGroup!==selected&&<button className="btn-ghost" onClick={()=>setFolder(activeGroup.key)}>正在看</button>}
      {(original||hints||groups.some(group=>group.rows.some(row=>row.part)))&&
        <button className="btn-ghost text-xs" aria-pressed={original} onClick={()=>{
          setOriginal(v=>!v);setFolder('');setFilter('all');setLimit(100);
        }}>{original?'自动识别集数':'按文件名显示'}</button>}
      {list.length>1&&<button className="btn-ghost text-xs" onClick={()=>setDesc(v=>!v)}>{desc?'倒序':'正序'}</button>}
    </div>
    {tagged.some(item=>item.main||item.light||item.extra)&&<div className="flex items-center gap-2 flex-wrap text-sm">
      <span className="text-muted text-xs">AI 筛选</span>
      {([['all','全部'],['main','推荐正片'],['light','流畅版'],['regular','隐藏花絮'],['extra','花絮和预告']] as const)
        .filter(([key])=>key==='all'||tagged.some(item=>item[key==='regular'?'extra':key]))
        .map(([key,title])=><button key={key} className={'btn-ghost text-xs '+(filter===key?'text-accent bg-chip':'')}
          aria-pressed={filter===key} onClick={()=>{setFilter(key);setFolder('');setLimit(100);setTerm('')}}>{title}</button>)}
    </div>}
    {(files.length>1||term)&&<input type="search" className="input w-full text-sm" aria-label="搜索全部视频"
      placeholder="搜全部目录、文件名或集数" value={term} maxLength={100}
      onChange={e=>{setTerm(e.target.value);setFolder('');setLimit(100)}}/>}
    {groups.length>1?<select className="input w-full text-sm truncate" aria-label="切换目录或季" value={selected.key}
      onChange={e=>{setFolder(e.target.value);setLimit(100)}}>
      {groups.map(group=><option key={group.key} value={group.key}>{group.title}（{group.rows.length}）</option>)}
    </select>:selected&&selected.title!=='主目录'&&<p className="text-muted text-xs break-all">{selected.title}</p>}
    {!list.length&&<p role="status" className="text-muted text-sm">没有匹配的视频，试试其他文件名或集数。</p>}
    {index>=0&&list.length>1&&<div className="flex gap-2">
      {[-1,1].map(n=>{
        const next=list[index+n*step]?.file;
        return <button key={n} className="btn-ghost flex-1 flex-wrap" disabled={disabled||!next} onClick={()=>play(next)}>
          <span>{n<0?'上一':'下一'}{series?'集':'个'}</span>{next&&action&&<small>{action(next)}</small>}
        </button>;
      })}
    </div>}
    <div ref={box} className="relative max-h-[48vh] overflow-y-auto space-y-1 overscroll-contain" aria-label="可播放视频">
      {list.slice(0,shown).map(({file,part})=>{
        const active=file.id===current,hint=!original&&hints?.get(file.id);
        return <button key={file.id} disabled={disabled||active} aria-current={active?'true':undefined}
          className={'episode-row flex w-full items-center gap-2 p-3 text-left rounded-lg hover:bg-chip '+(active?'bg-chip font-semibold':'')}
          onClick={()=>play(file)}>
          <span title={file.path} className="min-w-0 flex-1 break-all text-sm">{part&&<strong className="block mb-1">{part.label}</strong>}{file.name}
            <small className="block text-muted">{size(file.size)}
              {hint&&<span className="text-accent">{hint.main?' · 推荐正片':''}{hint.light?' · 流畅版':''}{hint.extra?' · 花絮或预告':''}</span>}
            </small></span>
          <span className="text-xs shrink-0 text-accent">{active?'正在看':action?.(file)??'观看'}</span>
        </button>;
      })}
      {list.length>shown&&<button className="btn-ghost w-full" onClick={()=>setLimit(shown+100)}>再显示 {Math.min(100,list.length-shown)} 个</button>}
    </div>
  </div>;
}
