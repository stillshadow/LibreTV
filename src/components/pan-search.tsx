'use client';
import {useEffect,useRef,useState} from 'react';
import {videoName,type PanFile,type PanShare} from '@/lib/pan-model';
import {pageCache,resolution} from '@/lib/pan-discovery';
import {EpisodeList} from './pan-episodes';
import type {SearchAdvice} from '@/lib/pan-suggestions';
import {request,msg,size} from './pan-request';

export type ShelfControls={
  favorites:PanShare[];
  pending:string;
  toggle:(share:PanShare)=>void;
};
type Resources={
  shares:PanShare[];
  open:(share:PanShare)=>void;
  shelf:ShelfControls;
};
export function FavoriteButton({share,shelf}:{share:PanShare;shelf:ShelfControls}){
  const saved=shelf.favorites.some(item=>item.id===share.id);
  return <button className="btn-ghost shrink-0 favorite-action" aria-pressed={saved} disabled={!!shelf.pending}
    onClick={()=>shelf.toggle(share)}>{shelf.pending===share.id?'同步中…':saved?'取消收藏':'收藏'}</button>;
}

export function ResourceRows({shares,open,shelf,best,light}:Resources&{best?:string;light?:string}){
  return <div className="grid gap-3 sm:grid-cols-2">
    {shares.map(share=><article key={share.id} className="card resource-tile flex items-center gap-2 pr-3 hover:border-accent/60">
      <button className="flex items-center gap-3 flex-1 min-w-0 text-left px-4 py-5 focus-visible:outline-accent focus-visible:-outline-offset-4"
        onClick={()=>open(share)}>
        <span className="min-w-0 flex-1">
          <span className="break-all line-clamp-3 font-medium">{share.title}</span>
          <span className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
            {share.id===best&&<span className="quality-badge">AI 精选</span>}
            {share.id===light&&<span className="quality-badge">流畅优先</span>}
            {resolution(share.title)&&<span className="quality-badge">{resolution(share.title)}</span>}
            {size(share.size)||'大小未知'}<span className="text-accent">查看视频 ›</span>
          </span>
        </span>
      </button>
      <FavoriteButton share={share} shelf={shelf}/>
    </article>)}
  </div>;
}

type Props=Omit<Resources,'shares'>&{
  account:string; configured:boolean; local:boolean;guest?:boolean;expired?:boolean;
  play:(file:PanFile,files:PanFile[])=>void;
  empty:ReadonlySet<string>;
};
type SearchResult={items:PanShare[];totalPages:number;validation?:{unknown:number};balanceInsufficient?:boolean;filtered?:number;ticket?:string;rankLimited?:boolean;automatic?:boolean};
export function PanSearch({account,configured,local,play,empty,open,shelf,guest,expired}:Props){
  const [input,setInput]=useState(''),[keyword,setKeyword]=useState('');
  const [scope,setScope]=useState('title'),[lastScope,setLastScope]=useState('title');
  const [page,setPage]=useState(1),[pages,setPages]=useState(1),[broad,setBroad]=useState(false);
  const [shares,setShares]=useState<PanShare[]>([]),[found,setFound]=useState<PanFile[]>([]);
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[lookup,setLookup]=useState('');
  const [cache]=useState(()=>pageCache<SearchResult>());
  const [ticket,setTicket]=useState(''),[ranking,setRanking]=useState(false),[advice,setAdvice]=useState<SearchAdvice|null>(null);
  const interacting=useRef(false);
  const [ranked,setRanked]=useState(false),[rankNote,setRankNote]=useState('');
  const epoch=useRef(0),active=useRef<AbortController|null>(null),library=useRef<AbortController|null>(null);
  useEffect(()=>()=>{epoch.current++;active.current?.abort();library.current?.abort()},[]);
  async function search(term:string,next:number,mode:string,wide=false,force=false){
    const query=term.trim();
    if(!query)return;
    const id=++epoch.current;
    active.current?.abort();
    const controller=active.current=new AbortController();
    setKeyword(query);setLastScope(mode);setPage(next);setShares([]);setBusy(true);setStatus('');setBroad(wide);
    interacting.current=false;setTicket('');setAdvice(null);setRanked(false);setRanking(false);setRankNote('');
    if(next===1&&(query!==keyword||force)){
      library.current?.abort();
      setFound([]);setLookup('');setPages(1);
      if(local){
        const job=library.current=new AbortController();
        setLookup(guest?'正在查找点播过的视频…':'正在搜索自己的网盘…');
        void request<{items:PanFile[];limited:boolean}>('library-search',{account,query},undefined,undefined,job.signal).then(result=>{
          if(job.signal.aborted)return;
          setFound(result.items.filter(file=>!file.folder&&videoName(file.name)));
          setLookup(result.limited?'仅显示部分视频。':'');
        }).catch(e=>{if(!job.signal.aborted)setLookup(msg(e))});
      }
    }
    if(!configured){setBusy(false);return}
    const key=JSON.stringify([query,next,mode,wide]);
    try{
      const cached=!force&&cache.get(key);
      const result=cached||await request<SearchResult>('search',{account,query,page:next,searchIn:mode,broad:wide,progressive:true},
        undefined,share=>{if(epoch.current===id)setShares(rows=>rows.some(s=>s.id===share.id)?rows:[...rows,share])},controller.signal);
      if(id!==epoch.current)return;
      if(!Array.isArray(result.items))throw Error('搜索结果不完整，请重试。');
      // Final ordering is relevance based, independent of network arrival order.
      setShares(result.items);setPages(result.totalPages);setTicket(result.ticket||'');
      if(result.automatic&&result.ticket)void refine(result.ticket,true,id,controller.signal);
      else if(result.rankLimited)setRankNote('今日额度已用完，仍可使用已缓存的建议。');
      if(result.balanceInsufficient)setStatus('分享搜索服务额度不足，请稍后再试。');
      else if(result.validation?.unknown)setStatus('有 '+result.validation.unknown+' 条分享暂时无法验证。');
      else{
        if(!cached)cache.put(key,result);
        setStatus([cached&&'最近搜索',result.filtered&&'已过滤 '+result.filtered+' 条'].filter(Boolean).join(' · '));
      }
    }catch(e){if(id===epoch.current)setStatus(msg(e))}
    finally{if(id===epoch.current)setBusy(false)}
  }
  async function refine(proof:string,automatic:boolean,id:number,signal?:AbortSignal){
    setRanking(true);setRankNote('');
    try{
      const result=await request<SearchAdvice>('refine',{account,ticket:proof,automatic},undefined,undefined,signal);
      if(id===epoch.current){
        setAdvice(result);setRanked(!automatic||!interacting.current);
        if(automatic&&interacting.current)setRankNote('已保留当前排序，可查看 AI 精选。');
      }
    }catch(e){if(id===epoch.current)setRankNote(automatic?'自动精选未应用，保留本地结果。':msg(e))}
    finally{if(id===epoch.current)setRanking(false)}
  }
  const visible=(ranked&&advice?.order.length?advice.order.map(i=>shares[i]):shares).filter(s=>s&&!empty.has(s.id));
  const repeat=(n=page,wide=broad,force=false)=>void search(keyword,n,lastScope,wide,force);
  return <section className="space-y-5">
    <form role="search" className={'mx-auto max-w-3xl '+(keyword?'':'search-welcome')} onSubmit={e=>{e.preventDefault();void search(input,1,scope)}}>
      {!keyword&&<h1 className="mb-5 text-2xl sm:text-3xl font-semibold text-center">今天想看什么？</h1>}
      <div className="card search-box flex items-center gap-2 p-2 focus-within:border-accent">
        <input className="px-2 sm:px-4 h-11 flex-1 min-w-0 bg-transparent outline-none text-base placeholder:text-muted"
          aria-label="搜索影视资源" placeholder="输入片名或剧名" type="search" maxLength={100} value={input} onChange={e=>setInput(e.target.value)}/>
        {configured&&<select className="text-sm text-muted bg-card p-1" aria-label="搜索范围" value={scope} onChange={e=>setScope(e.target.value)}>
          <option value="title">标题</option><option value="files">文件</option>
        </select>}
        <button className="btn-primary h-11 px-4 sm:px-7 rounded-xl" disabled={!input.trim()||(busy&&keyword===input.trim()&&scope===lastScope)}>搜索</button>
      </div>
      {!keyword&&<p className="mt-4 text-center text-sm text-muted">{guest?
        expired?'站长需要重新连接网盘，暂时只能搜索和收藏。':configured?'搜片名，选一集就能看。首次点播由家庭主机准备视频。':'暂时只能搜索点播过的视频。':
        configured?'同时查找百度分享和已授权的网盘视频。收藏不占网盘空间。':local?'搜索已授权的网盘视频。':'暂未配置分享搜索，请先连接网盘目录。'}</p>}
    </form>
    {lookup&&<p role="status" className="text-sm text-muted">{lookup}</p>}
    {!!found.length&&<details open className="card p-4">
      <summary className="cursor-pointer font-medium mb-3">{guest?'点播过的视频 · 直接观看':'我的网盘 · 可直接观看'}</summary>
      <EpisodeList files={found} size={size} play={file=>play(file,found)}/>
    </details>}
    {keyword&&configured&&<div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold break-all">“{keyword}” <span role="status" className="text-sm text-muted font-normal">{busy?'正在验证 · ':''}{visible.length} 条分享</span></h2>
        <div className="flex gap-1 items-center flex-wrap">
          <button className="btn-ghost" aria-pressed={broad} onClick={()=>repeat(1,!broad)}>{broad?'恢复精选':'放宽筛选'}</button>
          {ticket&&(!advice||!!shares.length)&&<button className="btn-ghost text-accent" aria-pressed={ranked} disabled={ranking}
            onClick={()=>advice?setRanked(v=>!v):void refine(ticket,false,epoch.current,active.current?.signal)}>
            {ranking?'AI 分析中…':ranked?'恢复原排序':shares.length?'AI 精选':'找其他片名'}</button>}
          <button className="btn-ghost" disabled={busy} onClick={()=>repeat(page,broad,true)}>重新搜索</button>
        </div>
      </div>
      <div className="text-xs text-muted flex flex-wrap gap-x-3 gap-y-1" role="status">
        <span>{broad?'含小文件和宽泛匹配':(lastScope==='files'?'按文件名搜索':'按标题匹配')+' · 隐藏小于 32 MiB 的分享'}</span>
        {status&&<span>{status}</span>}
        {ticket&&<span>{ranking||advice?'DeepSeek 辅助分析搜索词和分享标题':'AI 分析会将搜索词和分享标题发送给 DeepSeek。'}</span>}
        {rankNote&&<span>{rankNote}</span>}
      </div>
      {busy&&!visible.length&&<div className="search-wait" aria-hidden="true"/>}
      {!!advice?.aliases?.length&&<div className="flex items-center gap-2 flex-wrap text-sm">
        <span className="text-muted">换个片名搜</span>
        {advice.aliases.map(alias=><button className="btn-ghost text-accent" key={alias}
          onClick={()=>{setInput(alias);void search(alias,1,scope)}}>{alias}</button>)}
      </div>}
      <div onPointerDown={()=>{interacting.current=true}} onFocus={()=>{interacting.current=true}}>
        <ResourceRows shares={visible} open={open} shelf={shelf}
          best={ranked&&advice?shares[advice.order[0]]?.id:undefined}
          light={ranked&&advice?.light!==undefined?shares[advice.light]?.id:undefined}/>
      </div>
      {!busy&&!visible.length&&<p className="text-muted text-sm">没有匹配的分享。试试{!broad?'放宽筛选，或':''}改用文件名搜索。</p>}
      {(pages>1||page>1)&&<div className="flex gap-3 items-center justify-center">
        <button className="btn-ghost" disabled={busy||page<=1} onClick={()=>repeat(page-1)}>上一页</button>
        <span>{page} / {pages}</span>
        <button className="btn-ghost" disabled={busy||page>=pages} onClick={()=>repeat(page+1)}>下一页</button>
      </div>}
    </div>}
    {keyword&&!configured&&!found.length&&!lookup&&<p className="text-muted">{guest?'没有找到点播过的视频。':'已授权目录内没有匹配的视频。'}</p>}
  </section>;
}
