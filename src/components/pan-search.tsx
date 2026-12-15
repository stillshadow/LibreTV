'use client';
import {useRef,useState} from 'react';
import {videoName,type PanFile,type PanShare} from '@/lib/pan-model';
import {EpisodeList} from './pan-episodes';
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
  return <button className="btn-ghost shrink-0" aria-pressed={saved} disabled={!!shelf.pending}
    onClick={()=>shelf.toggle(share)}>{shelf.pending===share.id?'同步中…':saved?'取消收藏':'收藏'}</button>;
}

export function ResourceRows({shares,open,shelf}:Resources){
  return <div className="grid gap-3 sm:grid-cols-2">
    {shares.map(share=><article key={share.id} className="card flex items-center gap-2 pr-3 hover:border-accent/60">
      <button className="flex items-center gap-3 flex-1 min-w-0 text-left px-4 py-5 focus-visible:outline-accent focus-visible:-outline-offset-4"
        onClick={()=>open(share)}>
        <span className="min-w-0 flex-1">
          <span className="break-all line-clamp-3 font-medium">{share.title}</span>
          <span className="mt-2 flex gap-2 text-xs text-muted"><span className="text-accent">查看视频 ›</span>{size(share.size)}</span>
        </span>
      </button>
      <FavoriteButton share={share} shelf={shelf}/>
    </article>)}
  </div>;
}

type Props=Omit<Resources,'shares'>&{
  account:string; configured:boolean; local:boolean;
  play:(file:PanFile,files:PanFile[])=>void;
  empty:ReadonlySet<string>;
};
type SearchResult={items:PanShare[];totalPages:number;validation?:{unknown:number};balanceInsufficient?:boolean};
export function PanSearch({account,configured,local,play,empty,open,shelf}:Props){
  const [input,setInput]=useState(''),[keyword,setKeyword]=useState('');
  const [scope,setScope]=useState('title'),[lastScope,setLastScope]=useState('title');
  const [page,setPage]=useState(1),[pages,setPages]=useState(1);
  const [shares,setShares]=useState<PanShare[]>([]),[found,setFound]=useState<PanFile[]>([]);
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[lookup,setLookup]=useState('');
  const epoch=useRef(0);
  async function search(term:string,next:number,mode:string){
    const query=term.trim();
    if(!query)return;
    const id=++epoch.current;
    setKeyword(query);setLastScope(mode);setPage(next);setShares([]);setBusy(true);setStatus('');
    if(next===1){
      setFound([]);setLookup('');setPages(1);
      if(local){
        setLookup('正在搜索自己的网盘…');
        void request<{items:PanFile[];limited:boolean}>('library-search',{account,query}).then(result=>{
          if(epoch.current!==id)return;
          setFound(result.items.filter(file=>!file.folder&&videoName(file.name)));
          setLookup(result.limited?'仅显示部分网盘结果。':'');
        }).catch(e=>{if(epoch.current===id)setLookup(msg(e))});
      }
    }
    if(!configured){setBusy(false);return}
    try{
      const result=await request<SearchResult>('search',{account,query,page:next,searchIn:mode,progressive:true},
        undefined,share=>{if(epoch.current===id)setShares(rows=>rows.some(s=>s.id===share.id)?rows:[...rows,share])});
      if(id!==epoch.current)return;
      setShares(rows=>rows.length?rows:Array.from(new Map(result.items.map(s=>[s.id,s])).values()));
      setPages(result.totalPages);
      if(result.balanceInsufficient)setStatus('分享搜索服务额度不足，请稍后再试。');
      else if(result.validation?.unknown)setStatus('已隐藏暂时无法验证的分享。');
    }catch(e){if(id===epoch.current)setStatus(msg(e))}
    finally{if(id===epoch.current)setBusy(false)}
  }
  const visible=shares.filter(s=>!empty.has(s.id));
  return <section className="space-y-5">
    <form role="search" className={'mx-auto max-w-3xl '+(keyword?'':'py-8 sm:py-16')} onSubmit={e=>{e.preventDefault();void search(input,1,scope)}}>
      {!keyword&&<h1 className="mb-5 text-2xl sm:text-3xl font-semibold text-center">今天想看什么？</h1>}
      <div className="card flex items-center gap-2 rounded-2xl p-2 shadow-sm focus-within:border-accent">
        <input className="px-2 sm:px-4 h-11 flex-1 min-w-0 bg-transparent outline-none text-base placeholder:text-muted"
          aria-label="搜索影视资源" placeholder="输入片名或剧名" type="search" maxLength={100} value={input} onChange={e=>setInput(e.target.value)}/>
        {configured&&<select className="text-sm text-muted bg-surface p-1" aria-label="搜索范围" value={scope} onChange={e=>setScope(e.target.value)}>
          <option value="title">标题</option><option value="files">文件</option>
        </select>}
        <button className="btn-primary h-11 px-4 sm:px-7 rounded-xl" disabled={!input.trim()||(busy&&keyword===input.trim()&&scope===lastScope)}>搜索</button>
      </div>
      {!keyword&&<p className="mt-4 text-center text-sm text-muted">{configured?'搜索百度网盘资源，点开查看视频。收藏不会占用网盘空间。':local?'搜索已授权的网盘视频。':'暂未配置分享搜索，请先连接网盘目录。'}</p>}
    </form>
    {lookup&&<p role="status" className="text-sm text-muted">{lookup}</p>}
    {!!found.length&&<details open className="card p-4">
      <summary className="cursor-pointer font-medium mb-3">我的网盘 · 可直接观看</summary>
      <EpisodeList files={found} size={size} play={file=>play(file,found)}/>
    </details>}
    {keyword&&configured&&<div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold break-all">“{keyword}” 的分享</h2>
        <span role="status" className="text-sm text-muted">{busy?'正在查找有效资源…':visible.length+' 条资源'}</span>
      </div>
      {status&&<p role="status" className="text-sm text-muted">{status}</p>}
      <ResourceRows shares={visible} open={open} shelf={shelf}/>
      {!busy&&!visible.length&&<p className="text-muted text-sm">这页没有可显示的视频资源，可以换个关键词或搜索范围。</p>}
      {(pages>1||page>1)&&<div className="flex gap-3 items-center justify-center">
        <button className="btn-ghost" disabled={busy||page<=1} onClick={()=>void search(keyword,page-1,lastScope)}>上一页</button>
        <span>{page} / {pages}</span>
        <button className="btn-ghost" disabled={busy||page>=pages} onClick={()=>void search(keyword,page+1,lastScope)}>下一页</button>
      </div>}
    </div>}
    {keyword&&!configured&&!found.length&&!lookup&&<p className="text-muted">已授权目录内没有匹配的视频。</p>}
  </section>;
}
