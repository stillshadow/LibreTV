'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useToast } from './toast';

type Status = { verified:boolean; passwordRequired:boolean; version:string };
interface AuthContextValue {
  checked:boolean;
  verified:boolean;
  version:string|null;
  setupRequired:boolean;
  openLogin:()=>void;
  logout:()=>Promise<void>;
}
const AuthContext = createContext<AuthContextValue>({
  checked:false,verified:false,setupRequired:false,version:null,openLogin:()=>{},logout:async()=>{},
});
export const useAuth = () => useContext(AuthContext);
const changeKey='yingge-session-change';
export function announceSessionChange(){
  // No account identifiers or credentials in local storage.
  try{localStorage.setItem(changeKey,String(Date.now()))}catch{/* Focus also triggers revalidation. */}
}
export function recheckSession(){window.dispatchEvent(new Event(changeKey))}

export function AuthProvider({children}:{children:ReactNode}){
  const [status,setStatus]=useState<Status|null>(null);
  const [busy,setBusy]=useState(false);
  const [name,setName]=useState('');
  const [password,setPassword]=useState('');
  const [error,setError]=useState('');
  const epoch=useRef(0);
  const {toast}=useToast();

  const check=useCallback(async(signal?:AbortSignal)=>{
    const id=++epoch.current;
    try{
      const response=await fetch('/api/status',{cache:'no-store',signal:AbortSignal.timeout(12000)});
      if(!response.ok)throw Error();
      const next=await response.json() as Status;
      if(!signal?.aborted&&id===epoch.current){
        setStatus(next);
        setError(!signal&&!next.verified?'登录未能保留，请允许本站使用 Cookie 后重试。':'');
      }
    }catch{
      if(!signal?.aborted&&id===epoch.current){setStatus(null);setError('站点暂时无法连接，请稍后重试。')}
    }
  },[]);
  useEffect(()=>{
    const lifetime = new AbortController();
    const reset=()=>{setStatus(null);setPassword('');void check(lifetime.signal)};
    const otherTab=(event:StorageEvent)=>{if(event.key===changeKey)reset()};
    const restored=(event:PageTransitionEvent)=>{if(event.persisted)reset()};
    void check(lifetime.signal);
    window.addEventListener(changeKey,reset);
    window.addEventListener('storage',otherTab);
    window.addEventListener('pageshow',restored);
    return()=>{
      lifetime.abort();
      window.removeEventListener(changeKey,reset);
      window.removeEventListener('storage',otherTab);
      window.removeEventListener('pageshow',restored);
    };
  },[check]);

  async function login(){
    if(busy||!password||!name.trim())return;
    setBusy(true);setError('');
    try{
      const res=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({password,name:name.trim()}),signal:AbortSignal.timeout(12000)});
      if(!res.ok){setError((await res.json()).error||'验证失败');return}
      setName('');announceSessionChange();
      await check();
    }catch{setError('验证未完成，请检查连接后再试。')}
    finally{setPassword('');setBusy(false)}
  }
  async function logout(){
    try{
      const res=await fetch('/api/auth',{method:'DELETE',signal:AbortSignal.timeout(12000)});
      if(!res.ok)throw Error();
      epoch.current++;
      setStatus(current=>current?{...current,verified:false}:null);
      announceSessionChange();
    }catch{toast('站点退出失败，请检查连接后重试','error')}
  }
  if(status?.verified===true)return (
    <AuthContext.Provider value={{checked:true,verified:true,version:status.version,setupRequired:false,openLogin:recheckSession,logout}}>
      {children}
    </AuthContext.Provider>
  );
  return <main className="library-gate">
    <section className="library-access card">
      <div className="library-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
        <path d="M6 4.6a1.6 1.6 0 0 1 2.4-1.4l12 7.4a1.6 1.6 0 0 1 0 2.8l-12 7.4A1.6 1.6 0 0 1 6 19.4z" fill="currentColor" stroke="none"/>
      </svg></div>
      <h1>池边影的影视小站</h1>
      {!status?<><p role="status">{error||'正在验证访问权限…'}</p>
        {error&&<button className="btn-primary" onClick={recheckSession}>重新连接</button>}</>
      :!status.passwordRequired?<p>站点尚未开放，请联系站点主人。</p>
      :<form className="space-y-4" onSubmit={event=>{event.preventDefault();void login()}}>
        <p className="text-muted text-sm">新用户名会自动创建，换设备用同名就能续看。</p>
        <input className="input w-full" aria-label="用户名" placeholder="用户名" autoComplete="username" maxLength={20}
          value={name} disabled={busy} onChange={event=>setName(event.target.value)} required/>
        <input className="input w-full" type="password" aria-label="站点密码" placeholder="站点密码" autoComplete="current-password"
          value={password} disabled={busy} onChange={event=>setPassword(event.target.value)} required/>
        {error&&<p role="alert" className="text-sm text-danger">{error}</p>}
        <button className="btn-primary w-full" disabled={busy||!password||!name.trim()}>{busy?'正在验证…':'进入小站'}</button>
        <p className="text-muted text-xs">登录后，同名用户共享进度、收藏和搜索记录。站长可查看观看记录。</p>
      </form>}
    </section>
  </main>;
}
