import crypto from 'node:crypto';
import type {Source} from './screen-catalog';
import {fetchFilms} from './screen-search';
import {openTicket,measure} from './screen-network';
import {tier} from './screen';
import {database} from './private-access';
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
async function remember(id:string,report:Audit){
  const db=await database();
  await db.prepare('CREATE TABLE IF NOT EXISTS yingge_source_checks(id TEXT PRIMARY KEY,checked INTEGER,measured INTEGER,hd INTEGER,qhd INTEGER,uhd INTEGER,at INTEGER)').run();
  await db.prepare('INSERT OR REPLACE INTO yingge_source_checks(id,checked,measured,hd,qhd,uhd,at) VALUES(?,?,?,?,?,?,?)')
    .bind(id,report.checked,report.measured,report.hd,report.qhd,report.uhd,Date.now()).run();
}

// Signed desktop audit. Report counts and measured dimensions only. Do not
// disclose search terms, titles, posters, upstream URLs or playback tickets.
export async function auditSource(source:Source,query:string){
  const session=crypto.randomUUID(),signal=AbortSignal.timeout(11500);
  let matches=0;
  try{
    const films=await fetchFilms(source,session,signal,query);
    matches=films.length;
    const reports=await Promise.all(films.slice(0,3).map(async f=>{
      try{
        const lines=f.lines||(await fetchFilms(source,session,signal,'',f.id))[0]?.lines||[];
        const results=await Promise.all(lines.slice(0,3).map(line=>
          measure(openTicket(session,line.episodes[0].ticket).url,signal)));
        return results.sort((a,b)=>tier(b)-tier(a))[0];
      }catch{return undefined}
    }));
    const measured=reports.filter(s=>s?.measured);
    const report={matches,checked:reports.length,measured:measured.length,hd:measured.filter(s=>tier(s)>=1080).length,
      qhd:measured.filter(s=>tier(s)>=1440).length,uhd:measured.filter(s=>tier(s)>=2160).length,
      samples:reports.map(s=>({width:s?.width,height:s?.height,latency:s?.latency,bitrate:s?.bitrate,speed:s?.speed,
        problem:s?.problem,declared:s?.declared,hls:s?.hls,sampled:s?.sampled}))};
    if(!query&&report.checked&&source.kind==='cms')await remember(source.id,report).catch(()=>{});
    return report;
  }catch{return {matches,checked:0,failed:true}}
}
