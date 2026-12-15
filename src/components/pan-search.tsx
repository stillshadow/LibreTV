'use client';
import { useEffect, useRef, useState } from 'react';
import { CLI_LIBRARY, type PanFile, type PanShare } from '@/lib/pan-model';

type State={paired:boolean;online:boolean;job?:string};
type Result={file?:PanFile;job?:string;phase?:string;items?:PanFile[];more?:boolean};
type Choice={share:PanShare;items:PanFile[];dir:string;page:number;more:boolean};
type Props={
  account:string;roots:string[];keyword:string;shares:PanShare[];
  request:<T>(action:string,body:Record<string,unknown>)=>Promise<T>;
  play:(file:PanFile)=>void;open:(dir:string)=>void;size:(n:number)=>string;refreshState:()=>Promise<void>;
};
const message=(e:unknown)=>e instanceof Error?e.message:'请求失败';
export function PanSearch({account,roots,keyword,shares,request,play,open,size,refreshState}:Props){
  const [device,setDevice]=useState<State|null>(null),[code,setCode]=useState('');
  const [found,setFound]=useState<PanFile[]>([]),[lookup,setLookup]=useState('');
  const [notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[choice,setChoice]=useState<Choice|null>(null);
  const [recent,setRecent]=useState(false),[refresh,setRefresh]=useState(0);
  const [pinned,setPinned]=useState<PanShare|null>(null);
  const pages=useRef(new Map<string,{choice:Choice;until:number}>());
  const waiting=useRef(false),sequence=useRef(0);
  const granted=roots.includes(CLI_LIBRARY);
  const paths=roots.join('\n');
  const panel=useRef<HTMLDivElement>(null);
  const settings=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    let alive=true;
    const cancel=()=>{sequence.current++};
    const status=()=>request<State>('transfer',{account,op:'status'})
      .then(value=>{if(alive)setDevice(value)}).catch(()=>{if(alive)setDevice(null)});
    void status();
    const timer=setInterval(status,15000);
    return()=>{alive=false;clearInterval(timer);cancel()};
  },[account,request,granted]);
  useEffect(()=>{
    const focus=()=>{if(waiting.current){waiting.current=false;setRecent(true);setRefresh(n=>n+1)}};
    window.addEventListener('focus',focus);
    return()=>window.removeEventListener('focus',focus);
  },[]);
  useEffect(()=>{
    if(!keyword||!paths){setFound([]);setLookup('');return}
    let alive=true;
    setFound([]);setLookup(recent?'正在检查最近保存的影片…':'正在搜索影视库…');
    request<{items:PanFile[];limited:boolean}>('library-search',{account,query:keyword,recent})
      .then(({items,limited})=>{
        if(!alive)return;
        setFound(items);setLookup(limited?'仅显示部分结果，可打开影视库查看更多。':items.length?'':'未找到对应影片。');
      }).catch(e=>{if(alive)setLookup(message(e))});
    return()=>{alive=false};
  },[account,paths,keyword,request,recent,refresh]);

  async function pair(unlink=false){
    setBusy(true);setNotice('');
    try{
      const result=await request<State>('transfer',{account,op:unlink?'unlink':device?.paired?'restore':'pair',code});
      setCode('');setDevice(result);setNotice(unlink?'已解除配对。':'');
      await refreshState();
    }catch(e){setNotice(message(e))}finally{setBusy(false)}
  }
  async function start(share:PanShare|null,dir='',page=1,select='',resume=''){
    const seq=++sequence.current;
    const key=JSON.stringify([account,share?.url,share?.password,dir,page]);
    const cached=pages.current.get(key);
    panel.current?.scrollIntoView({block:'start'});
    if(share&&!select&&cached&&cached.until>Date.now()){
      setChoice(cached.choice);setNotice('');return;
    }
    setBusy(true);setNotice(select?'正在核对影视库…':'正在读取资源列表…');
    const api=(input:Record<string,unknown>)=>request<Result>('transfer',{account,...input});
    try{
      let result:Result=share?await api({op:select?'start':'browse',url:share.url,password:share.password,dir,page,select}):{job:resume};
      const job=result.job;
      for(let i=0;seq===sequence.current;i++){
        if(seq!==sequence.current)return;
        if(result.file){setNotice('');play(result.file);return}
        if(result.phase==='choose'){
          if(!share){setNotice('此分享需要选集，请重新打开对应搜索结果。');return}
          const choice={share,dir,page,items:result.items??[],more:!!result.more};
          if(pages.current.size>=20)pages.current.delete(pages.current.keys().next().value!);
          pages.current.set(key,{choice,until:Date.now()+120000});
          setChoice(choice);
          setNotice('');return;
        }
        if(!job||i>=80){setNotice('尚未确认入库，可稍后检查转存进度。');return}
        setNotice(result.phase==='submitted'?'百度已收到转存请求，确认入库后自动播放…':result.phase==='running'?(select?'正在转存所选视频…':'正在读取分享…'):'正在等待配对电脑响应…');
        await new Promise(resolve=>setTimeout(resolve,i<8?850:i<18?1800:4500));
        if(seq!==sequence.current)return;
        result=await api({op:'poll',job});
      }
    }catch(e){if(seq===sequence.current)setNotice(message(e))}
    finally{if(seq===sequence.current)setBusy(false)}
  }
  const pin=(share:PanShare)=><button className="btn-ghost" aria-pressed={pinned?.url===share.url} onClick={()=>setPinned(pinned?.url===share.url?null:share)}>{pinned?.url===share.url?'取消置顶':'置顶'}</button>;
  const resource=(share:PanShare)=><article key={share.url} className="card p-4 flex flex-wrap gap-3 items-center">
    <div className="flex-1 min-w-[180px]"><h3 className="break-all">{share.title}</h3>
      <p className="text-sm text-muted">{size(share.size)}</p></div>
    {device?.paired&&granted?<button className="btn-primary" disabled={busy} onClick={()=>void start(share)}>查看资源</button>
      :<button className="btn-primary" onClick={()=>{if(settings.current){settings.current.open=true;settings.current.scrollIntoView({block:'center'})}}}>{device?.paired?'连接转存目录':'配对后查看'}</button>}
    {pin(share)}
    <details className="relative">
      <summary className="btn-ghost cursor-pointer">更多</summary>
      <div className="absolute right-0 top-full z-10 shadow-lg rounded-xl p-2 bg-surface w-44 grid gap-1">
        <a className="btn-ghost" href={share.url} target="_blank" rel="noopener noreferrer" onClick={()=>{waiting.current=true}}>在百度保存</a>
        {share.password&&<button className="btn-ghost" onClick={()=>void navigator.clipboard.writeText(share.password).then(()=>setNotice('提取码已复制')).catch(()=>setNotice('请手动复制提取码 '+share.password))}>复制提取码</button>}
      </div>
    </details>
  </article>;
  const watch=(file:PanFile)=>file.folder?open(file.path):play(file);
  return <>
    <div ref={panel} className="space-y-3 scroll-mt-24">
      <details className="text-sm" ref={settings}>
        <summary className="cursor-pointer text-muted">{device?.paired?(device.online?'转存工具在线':'转存工具离线'):'配对转存工具'} · {granted?'转存目录已连接':'设置自动转存'}</summary>
        <div className="py-3 space-y-2">
          <p>在配对电脑上运行转存工具，用相同的百度账号登录。查看列表不会转存，点击「播放」时保存视频到 {CLI_LIBRARY}，多集分享可选集。</p>
          {!granted&&<><p>先检测现有权限。若百度拒绝读取，请在授权页选中「我的应用数据 / bdpan / 池边影的影视小站」，保留原影视库的勾选。</p>
            {device?.paired&&<button className="btn-primary" disabled={busy} onClick={()=>void pair()}>检测转存目录</button>}
            <button className="btn-primary" onClick={()=>window.location.assign('/api/pan/login')}>选择转存目录</button></>}
          {device?.paired?<button className="btn-ghost" disabled={busy} onClick={()=>void pair(true)}>解除配对</button>
            :<form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();void pair()}}>
              <input aria-label="转存配对码" className="input flex-1 min-w-0" type="password" autoComplete="off" placeholder="粘贴本机工具显示的配对码" value={code} onChange={e=>setCode(e.target.value)} maxLength={160}/>
              <button disabled={busy||!code.trim()} className="btn-primary">配对</button>
            </form>}
        </div>
      </details>
      {notice&&<p role="status" className="text-sm text-warning break-words">{notice}</p>}
      {device?.job&&!busy&&!choice&&<button className="btn-ghost" onClick={()=>void start(null,'',1,'',device.job)}>查看转存进度</button>}
      {pinned&&granted&&<section className="space-y-2"><h3>已置顶</h3>{resource(pinned)}</section>}
      {choice&&granted&&device?.paired&&<div className="card p-4 space-y-2">
        <div className="flex gap-2 items-center"><h3 className="flex-1 break-all">{choice.share.title} {choice.dir}</h3>
          {pin(choice.share)}<button disabled={busy} className="btn-ghost" onClick={()=>setChoice(null)}>关闭</button></div>
        <p className="text-xs text-muted">点击播放后将所选视频保存到自己的网盘。可在这里继续选集。</p>
        <fieldset disabled={busy} className="max-h-80 overflow-y-auto min-w-0">
        {choice.dir&&<button className="btn-ghost" onClick={()=>void start(choice.share,choice.dir.slice(0,choice.dir.lastIndexOf('/')))}>上一级</button>}
        {choice.items.map(item=><button key={item.id} className="btn-ghost w-full flex gap-2" onClick={()=>void start(choice.share,item.folder?item.path:choice.dir,item.folder?1:choice.page,item.folder?'':item.id)}>
          <span className="flex-1 text-left break-all">{item.name}</span>{item.folder?'打开':[size(item.size),'播放'].filter(Boolean).join(' · ')}
        </button>)}
        {!choice.items.length&&<p>当前页没有视频或子目录。</p>}
        {choice.page>1&&<button className="btn-ghost" onClick={()=>void start(choice.share,choice.dir,choice.page-1)}>上一页</button>}
        {choice.more&&<button className="btn-ghost" onClick={()=>void start(choice.share,choice.dir,choice.page+1)}>下一页</button>}
        </fieldset>
      </div>}
    </div>
    {keyword&&paths&&<div className="space-y-2">
      <h3>{recent?'最近保存':'我的影视库'} {recent&&<button className="btn-ghost" onClick={()=>setRecent(false)}>返回搜索结果</button>}</h3>
      {lookup&&<p role="status" className="text-muted text-sm">{lookup}</p>}
      {found.map(file=><button className="card p-3 w-full flex gap-3 items-center text-left" key={file.id} onClick={()=>watch(file)}>
        <span className="flex-1 break-all">{file.name}<small className="block text-muted">{file.path.slice(0,file.path.lastIndexOf('/'))} {size(file.size)}</small></span>
        <span className="btn-primary">{file.folder?'打开':'播放'}</span>
      </button>)}
    </div>}
    {shares.length>0&&<h3>百度分享</h3>}
    {shares.filter(share=>!granted||share.url!==pinned?.url).map(resource)}
  </>;
}
