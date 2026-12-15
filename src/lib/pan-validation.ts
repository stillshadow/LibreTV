import { createHash } from 'node:crypto';
import type { PanShare } from './pan-model';
import { upstream } from './pan-upstream';

type Validity = 'valid' | 'invalid' | 'unknown' | 'balance';
type Validator = (share:PanShare,key:string)=>Promise<Validity>;
const ttl=10*60*1000;
const cache=new Map<string,{status:Validity,until:number}>();
const inFlight=new Map<string,Promise<Validity>>();
const identity=(share:PanShare)=>createHash('sha256').update(JSON.stringify([share.url,share.password])).digest('hex');

export function classifyValidation(data:unknown):Validity{
  if(!data||typeof data!=='object')return 'unknown';
  const row=data as {code?:unknown;result?:{valid?:unknown;status?:unknown}};
  if(Number(row.code)===1005)return 'balance';
  if(row.code!==0||!row.result)return 'unknown';
  if(row.result.valid===true&&row.result.status==='valid')return 'valid';
  if(row.result.valid===false&&['invalid','expired','deleted','not_found','cancelled','canceled','password_error','wrong_password'].includes(String(row.result.status)))return 'invalid';
  return 'unknown';
}
async function validate(share:PanShare,key:string):Promise<Validity>{
  const target=new URL('https://apiok.us/api/b9d1/validate');
  target.searchParams.set('apikey',key);
  try{
    const raw=await upstream(target,'海搜有效性检测',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({url:share.url,...(share.password?{pwd:share.password}:{})})},12_000);
    return classifyValidation(JSON.parse(raw));
  }catch(error){return error instanceof Error&&error.message.endsWith('HTTP 402')?'balance':'unknown'}
}
function cachedValidate(share:PanShare,key:string,validator:Validator):Promise<Validity>{
  const id=identity(share),saved=cache.get(id);
  if(saved&&saved.until>Date.now())return Promise.resolve(saved.status);
  const running=inFlight.get(id);if(running)return running;
  const promise=validator(share,key).catch(()=>'unknown' as const).then(status=>{
    if(status==='valid'||status==='invalid'){
      if(cache.size>=1000){for(const [k,v] of cache){if(v.until<=Date.now())cache.delete(k)}if(cache.size>=1000)cache.delete(cache.keys().next().value!)}
      cache.set(id,{status,until:Date.now()+ttl});
    }
    return status;
  }).finally(()=>inFlight.delete(id));
  inFlight.set(id,promise);return promise;
}
export function uniqueShares(shares:PanShare[]){
  const seen=new Set<string>();
  return shares.filter(share=>{const id=identity(share);if(seen.has(id))return false;seen.add(id);return true});
}
/** Always verify search results. Stop scheduling additional checks after a balance error. */
export async function filterValidShares(shares:PanShare[],key:string,validator:Validator=validate,onValid?:(share:PanShare)=>void,cancelled=()=>false){
  const list=uniqueShares(shares).slice(0,30);
  const statuses:Validity[]=new Array(list.length).fill('unknown');
  let cursor=0,balanceInsufficient=false;
  await Promise.all(Array.from({length:Math.min(6,list.length)},async()=>{
    while(!cancelled()&&!balanceInsufficient&&cursor<list.length){const index=cursor++;statuses[index]=await cachedValidate(list[index],key,validator);if(statuses[index]==='valid')onValid?.(list[index]);if(statuses[index]==='balance')balanceInsufficient=true}
  }));
  return {items:list.filter((_,i)=>statuses[i]==='valid'),validation:{checked:list.length,valid:statuses.filter(v=>v==='valid').length,invalid:statuses.filter(v=>v==='invalid').length,unknown:statuses.filter(v=>v==='unknown'||v==='balance').length},balanceInsufficient};
}
