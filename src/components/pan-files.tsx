'use client';
import {useEffect,useState} from 'react';
import {CLI_LIBRARY,inLibrary,type PanFile,type PanAccount} from '@/lib/pan-model';
import {Connection} from './pan-share';
import {request,msg,size,media,type PanState} from './pan-request';

export function PanFiles({account,state,play,refresh,removeRecord}:{
  account:PanAccount;state:PanState;refresh:()=>Promise<void>;
  play:(file:PanFile,files:PanFile[])=>void;removeRecord:(id:string)=>void;
}){
  const [dir,setDir]=useState(state.libraryRoot||''),[filePage,setFilePage]=useState(1);
  const [files,setFiles]=useState<PanFile[]>([]),[more,setMore]=useState(false),[fileReload,setFileReload]=useState(0);
  const [busy,setReading]=useState(false),[notice,setNotice]=useState('');
  const roots=account.paths;
  const root=roots.find(path=>inLibrary(path,dir,true))??state.libraryRoot;
  const secondary=state.readOnly||root===CLI_LIBRARY||root!==state.libraryRoot;
  const [libraryBusy,setLibraryBusy]=useState(false),[deleting,setDeleting]=useState<string|null>(null);
  const [fileError,setFileError]=useState('');
  useEffect(()=>{
    if(!account.paths.some(path=>inLibrary(path,dir,true))&&dir!==(state.libraryRoot||'')){
      setDir(state.libraryRoot||'');setFilePage(1);setFiles([]);
    }
  },[account.paths,dir,state.libraryRoot]);
  useEffect(()=>{
    if(!root){setReading(false);return}
    let alive=true;
    setFiles([]);setMore(false);setReading(true);setFileError('');
    request<{files:PanFile[];more:boolean}>('files',undefined,{account:account.id,dir,page:String(filePage)})
      .then(result=>{if(alive){setFiles(result.files);setMore(result.more)}})
      .catch(e=>{if(alive)setFileError(msg(e))})
      .finally(()=>{if(alive)setReading(false)});
    return()=>{alive=false};
  },[account.id,root,dir,filePage,fileReload]);
  function openFolder(path:string){setFiles([]);setMore(false);setFileError('');setDir(path);setFilePage(1)}
  async function createLibrary(){
    if(!account||!state?.canCreate||libraryBusy)return;
    const owner=account.id;setLibraryBusy(true);setFileError('');
    try{const result=await request<{root:string}>('create-library',{account:owner});setDir(result.root);setFilePage(1);setFileReload(n=>n+1)}
    catch(e){setFileError(msg(e))}
    finally{setLibraryBusy(false)}
  }
  async function deleteVideo(file:PanFile){
    if(!account||deleting||file.folder||!window.confirm('从你的百度网盘影视库删除视频「'+file.name+'」？'))return;
    const owner=account.id;setDeleting(file.id);setFileError('');
    try{
      const result=await request<{ok:boolean;historyRemoved:boolean}>('delete-video',{account:owner,id:file.id,path:file.path,confirm:true});
      setFiles(previous=>previous.filter(item=>item.id!==file.id));removeRecord(file.id);setFileReload(n=>n+1);if(!result.historyRemoved)setNotice('视频已删除，观看记录未同步移除。')
    }catch(e){setFileError(msg(e))}
    finally{setDeleting(null)}
  }
  return <section className="space-y-4">
    <h1 className="text-lg font-semibold">网盘文件</h1>
    <p className="text-sm text-muted">这里是已授权的目录。转存视频可直接去百度网盘删除，删除后原观看记录可能无法续播。</p>
    <Connection account={account.id} granted={roots.includes(CLI_LIBRARY)} refresh={refresh}/>
    {notice&&<p role="status" className="text-sm text-warning">{notice}</p>}
    {busy&&<p role="status" className="text-muted">正在读取…</p>}
        {!root?<div className="card p-4 space-y-3">
          <p>{state?.libraryError||'尚未连接专属目录。'}</p>
          <button className="btn-primary" disabled={libraryBusy} onClick={async()=>{setLibraryBusy(true);try{await refresh()}catch(e){setNotice(msg(e))}finally{setLibraryBusy(false)}}}>{libraryBusy?'检测中…':'重新检测'}</button>
          <button className="btn-ghost" onClick={()=>window.location.assign('/api/pan/login')}>选择授权目录</button>
        </div>:<>
          {secondary&&<p className="text-sm text-muted">{root} · 只读</p>}
          {roots.length>1&&<nav aria-label="影视库目录" className="flex flex-wrap gap-2">
            {roots.map(path=><button key={path} aria-pressed={path===root} disabled={path===root}
              className={path===root?'btn-primary':'btn-ghost'} onClick={()=>openFolder(path)}>
              {path===CLI_LIBRARY?'转存目录（只读）':'个人目录'}
            </button>)}
          </nav>}
          <div className="flex gap-2 flex-wrap items-center"><span className="text-muted text-sm break-all flex-1">{dir===root?'网盘目录':dir.slice(root.length+1)}</span><button className="btn-ghost" onClick={()=>{setFilePage(1);setFileReload(value=>value+1)}}>刷新</button>{dir!==root&&dir.startsWith(root+'/')&&<button className="btn-ghost" onClick={()=>openFolder(dir.slice(0,dir.lastIndexOf('/')))}>上一级</button>}</div>
          {fileError&&<p role="status" className="text-warning text-sm">{fileError}</p>}
          {fileError&&!secondary&&state?.canCreate&&dir===root&&<button className="btn-primary" disabled={libraryBusy} onClick={()=>void createLibrary()}>创建专属影视库</button>}
          {files.map(file=><article className="card p-3 flex items-center gap-3 flex-wrap" key={file.id}><span className="flex-1 break-all">{file.folder?'📁 ':''}{file.name}</span>{file.folder?<button className="btn-primary" onClick={()=>openFolder(file.path)}>打开</button>:<><span className="text-xs text-muted">{size(file.size)}</span><button className="btn-primary" onClick={()=>play(file,files)}>播放</button><a className="btn-ghost" href={media(account.id,file.id,true)}>下载</a>{!secondary&&<button className="btn-ghost text-danger" disabled={!!deleting} onClick={()=>void deleteVideo(file)}>{deleting===file.id?'删除中…':'删除'}</button>}</>}</article>)}
          {!busy&&!fileError&&!files.length&&<p className="text-muted">此目录暂无视频或子目录。</p>}
          {(more||filePage>1)&&<div className="flex gap-2 justify-center items-center"><button className="btn-ghost" disabled={busy||filePage<=1} onClick={()=>setFilePage(p=>p-1)}>上一页</button><span>{filePage}</span><button className="btn-ghost" disabled={busy||!more} onClick={()=>setFilePage(p=>p+1)}>下一页</button></div>}
        </>}
      </section>;
}
