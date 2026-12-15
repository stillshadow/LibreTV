'use client';
import React,{useState} from 'react';
import {episodes} from '@/lib/pan-episodes';
import type {PanFile} from '@/lib/pan-model';

export function EpisodeList({files,current,play,disabled=false,size}:{
  files:PanFile[];current?:string;play:(file:PanFile)=>void;disabled?:boolean;size:(bytes:number)=>string;
}){
  const [desc,setDesc]=useState(false);
  const list=episodes(files,desc);
  const index=list.findIndex(row=>row.file.id===current);
  if(!list.length)return null;
  const series=list.some(row=>row.part);
  const step=desc?-1:1;
  return <div className="space-y-2 min-w-0">
    <div className="flex items-center gap-2 flex-wrap">
      <h3 className="font-semibold flex-1">{series?'选集':'视频'} · {list.length}</h3>
      {list.length>1&&<button className="btn-ghost text-xs" onClick={()=>setDesc(v=>!v)}>{desc?'倒序':'正序'}</button>}
    </div>
    {index>=0&&list.length>1&&<div className="flex gap-2">
      {[-1,1].map(n=><button key={n} className="btn-ghost flex-1" disabled={disabled||!list[index+n*step]} onClick={()=>play(list[index+n*step].file)}>{n<0?'上一':'下一'}{series?'集':'个'}</button>)}
    </div>}
    <div className="max-h-[42vh] overflow-y-auto space-y-1 overscroll-contain" aria-label="可播放视频">
      {list.map(({file,part})=>{
        const active=file.id===current;
        return <button key={file.id} disabled={disabled||active} aria-current={active?'true':undefined}
          className={'flex w-full items-center gap-2 p-3 text-left rounded-lg hover:bg-chip '+(active?'bg-chip font-semibold':'')}
          onClick={()=>play(file)}>
          <span title={file.path} className="min-w-0 flex-1 break-all text-sm">{part&&<strong className="block mb-1">{part.label}</strong>}{file.name}
            {!!file.size&&<small className="block text-muted">{size(file.size)}</small>}</span>
          <span className="text-xs shrink-0">{active?'当前视频':'播放'}</span>
        </button>;
      })}
    </div>
  </div>;
}
