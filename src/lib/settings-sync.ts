'use client';
import { useAppStore } from './store';
import { flushPendingPersist } from './persist-storage';
import { mergeSettings, parseSettings, sameSettings, snapshot, type CloudSettings } from './settings-sync-model';

const KEY='libretv-cloud-settings-base-v1';
interface ResponseData {enabled:boolean;accepted:boolean;revision:number;value:CloudSettings|null}
async function request(body:object):Promise<ResponseData>{
  const response=await fetch('/api/settings-sync',{method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('Settings sync unavailable');
  const data=await response.json();
  if(data.enabled===false)return data;
  if(data.enabled!==true||!Number.isSafeInteger(data.revision)||(data.value!==null&&!parseSettings(data.value)))throw Error('Invalid settings sync response');
  return data;
}
function readBase():CloudSettings|null{
  try{return parseSettings(JSON.parse(localStorage.getItem(KEY)||'null'))}catch{return null}
}
function saveBase(value:CloudSettings){
  try{localStorage.setItem(KEY,JSON.stringify(value))}catch{/* storage unavailable */}
}
export function startSettingsSync():()=>void {
  let stopped=false,busy=false,disabled=false,applying=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let last=snapshot(useAppStore.getState());
  let base=readBase();
  const schedule=(delay=1000)=>{
    if(stopped||disabled)return;
    clearTimeout(timer);timer=setTimeout(()=>{void sync()},delay);
  };
  async function sync(){
    if(stopped||busy||disabled||!navigator.onLine)return;
    if(!useAppStore.persist.hasHydrated()){schedule();return}
    busy=true;
    try{
      let remote=await request({action:'read'});
      if(stopped)return;
      if(!remote.enabled){disabled=true;return}
      for(let attempt=0;attempt<3;attempt++){
        const local=snapshot(useAppStore.getState());
        const knownLiveEnvUrls=useAppStore.getState().liveEnvSources.filter(s=>remote.value?.liveEnvKeysSeen.includes(s.key)).map(s=>s.url);
        const merged=remote.value?mergeSettings(base,local,remote.value,knownLiveEnvUrls):local;
        if(!remote.value||!sameSettings(merged,remote.value)){
          remote=await request({action:'write',revision:remote.revision,value:merged});
          if(stopped)return;
          if(!remote.enabled){disabled=true;return}
          if(!remote.accepted)continue;
        }
        if(!remote.value)return;
        // 合并上传期间发生的新编辑，下一次同步仍会提交这些变化。
        const now=snapshot(useAppStore.getState());
        const next=mergeSettings(local,now,remote.value);
        applying=true;
        try{
          if(!sameSettings(now,next))useAppStore.setState(next);
          flushPendingPersist();
          base=remote.value;saveBase(base);
          last=snapshot(useAppStore.getState());
        }finally{applying=false}
        if(!sameSettings(last,base))schedule();
        return;
      }
      schedule(3000);
    }catch{/* offline or transient failure: persisted local changes are retained */}
    finally{busy=false}
  }
  const unsubscribe=useAppStore.subscribe(state=>{
    const next=snapshot(state);
    if(!applying&&!sameSettings(next,last))schedule();
    last=next;
  });
  const refresh=()=>schedule(0);
  const visible=()=>{if(document.visibilityState==='visible')refresh()};
  const poll=setInterval(visible,30000);
  window.addEventListener('online',refresh);window.addEventListener('focus',refresh);
  document.addEventListener('visibilitychange',visible);
  refresh();
  return ()=>{
    stopped=true;clearTimeout(timer);clearInterval(poll);unsubscribe();
    window.removeEventListener('online',refresh);window.removeEventListener('focus',refresh);
    document.removeEventListener('visibilitychange',visible);
  };
}
