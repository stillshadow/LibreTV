import crypto from 'node:crypto';
import type {Source} from './screen-catalog';
import {fetchFilms} from './screen-search';
import {openTicket} from './screen-network';
import {probeId,probeMany,probeSchema,probeWrites} from './screen-probes';
import {tier,type Sample} from './screen';
import {database} from './private-access';
import {favoriteRef} from './pan-seal';
import type {CatalogItem} from './screen';

// A signed, unfiltered audit can improve the order in which the browser probes
// providers. The aggregate contains neither a title nor a member identifier.
type Audit={checked:number;measured:number;hd:number;qhd:number;uhd:number};
type Result=Audit&{id:string;at:number};
const lifetime=7*86400000;
export function rankProviders(sources:CatalogItem[],rows:Result[],now=Date.now()){
  const map=new Map<string,number>();
  for(const row of rows){
    if(row.at<now-lifetime||!row.checked)continue;
    const value=(row.measured+2*row.hd+3*row.qhd+4*row.uhd)/row.checked;
    map.set(row.id,value||-1);
  }
  const priority=(s:CatalogItem)=>s.kind==='collection'?0:map.get(s.id)??0;
  return sources.slice().sort((a,b)=>priority(b)-priority(a));
}
export async function prioritized(sources:CatalogItem[]){
  try{
    const db=await database();
    const rows=await db.prepare('SELECT id,checked,measured,hd,qhd,uhd,at FROM yingge_source_checks WHERE at>=?')
      .bind(Date.now()-lifetime).all<Result>();
    return rankProviders(sources,rows.results);
  }catch{return sources}
}
type Summary=(Audit&{matches:number;samples:Sample[]})|{matches:number;checked:0;failed:true};
const auditId=(source:string,query:string)=>favoriteRef('source-audit-v1',JSON.stringify([source,query]));
export async function priorAudit(source:string,query:string):Promise<Summary|undefined>{
  try{
    const db=await database();
    const prev=await db.prepare('SELECT value FROM yingge_audit_cache WHERE id=? AND expires>?')
      .bind(auditId(source,query),Date.now()).first<{value:string}>();
    if(!prev)return;
    const report:Summary=JSON.parse(prev.value);
    if(!('samples' in report))return report;
    return {...report,samples:report.samples.map(s=>({...s,cached:true,speed:undefined,latency:undefined}))};
  }catch{/* Empty cache on upgrade. */}
}

// Write an entire audit in one D1 transaction. Cache only anonymous
// measurements, never titles, query text, session information or media URLs.
async function save(source:Source,query:string,report:Summary,records:Map<string,Sample>){
  const db=await database(),now=Date.now();
  const writes=probeWrites(db,records);
  if(!query&&'samples' in report&&report.checked&&source.kind==='cms'){
    writes.push(db.prepare('INSERT OR REPLACE INTO yingge_source_checks(id,checked,measured,hd,qhd,uhd,at) VALUES(?,?,?,?,?,?,?)')
      .bind(source.id,report.checked,report.measured,report.hd,report.qhd,report.uhd,now));
  }
  writes.push(db.prepare('INSERT OR REPLACE INTO yingge_audit_cache(id,expires,value) VALUES(?,?,?)')
    .bind(auditId(source.id,query),now+('measured' in report&&report.measured?90000:45000),JSON.stringify(report)),
    db.prepare('DELETE FROM yingge_audit_cache WHERE expires<?').bind(now));
  try{await db.batch(writes)}catch(error){
    if(!/no such table/i.test(String(error)))throw error;
    await db.batch([...probeSchema(db),
      db.prepare('CREATE TABLE IF NOT EXISTS yingge_source_checks(id TEXT PRIMARY KEY,checked INTEGER,measured INTEGER,hd INTEGER,qhd INTEGER,uhd INTEGER,at INTEGER)'),
      db.prepare('CREATE TABLE IF NOT EXISTS yingge_audit_cache (id TEXT PRIMARY KEY,expires INTEGER NOT NULL,value TEXT NOT NULL)'),...writes]);
  }
}
export async function auditSource(source:Source,query:string){
  const session=crypto.randomUUID(),signal=AbortSignal.timeout(6500);
  let matches=0,report:Summary,records=new Map<string,Sample>();
  try{
    const films=await fetchFilms(source,session,signal,query);
    matches=films.length;
    const groups=await Promise.all(films.slice(0,3).map(async f=>{
      try{
        const lines=f.lines||f.preview||(await fetchFilms(source,session,signal,'',f.id))[0]?.lines||[];
        return lines.slice(0,3).map(line=>openTicket(session,line.episodes[0].ticket).url);
      }catch{return []}
    }));
    records=await probeMany(groups.flat(),signal);
    const samples=groups.map(group=>{
      const s=group.map(url=>records.get(probeId(url))!).sort((a,b)=>tier(b)-tier(a))[0];
      return {width:s?.width,height:s?.height,latency:s?.latency,bitrate:s?.bitrate,speed:s?.speed,
        problem:s?.problem,cached:s?.cached,declared:s?.declared,hls:s?.hls,sampled:s?.sampled,measured:s?.measured};
    });
    const measured=samples.filter(s=>s.measured);
    report={matches,checked:samples.length,measured:measured.length,hd:measured.filter(s=>tier(s)>=1080).length,
      qhd:measured.filter(s=>tier(s)>=1440).length,uhd:measured.filter(s=>tier(s)>=2160).length,samples};
  }catch{report={matches,checked:0,failed:true}}
  await save(source,query,report,records).catch(()=>{});
  return report;
}
