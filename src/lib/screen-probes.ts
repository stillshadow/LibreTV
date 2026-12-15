import {favoriteRef} from './pan-seal';
import {database} from './private-access';
import {openTicket,measure} from './screen-network';
import {issues,type Film,type Sample,type Episode} from './screen';

const schema='CREATE TABLE IF NOT EXISTS yingge_probes(id TEXT PRIMARY KEY,expires INTEGER NOT NULL,result TEXT NOT NULL)';
const lifetime=(s:Sample)=>s.measured?6*3600000:s.failed?45000:180000;
export const probeId=(url:string)=>favoriteRef('media-dimensions-v1',url);

// Never persist a URL, title, session, or free-form upstream error. Throughput
// and latency are point-in-time values, not properties of the cached image.
export function technical(s:Sample):Sample{
  const result:Sample={};
  for(const k of ['width','height','bitrate'] as const){
    const n=s[k];if(n&&Number.isSafeInteger(n)&&n>0)result[k]=n;
  }
  for(const k of ['measured','sampled','hls','failed'] as const)if(s[k])result[k]=true;
  if(s.declared?.width&&s.declared.height)result.declared={width:s.declared.width,height:s.declared.height};
  if(s.problem&&Object.hasOwn(issues,s.problem))result.problem=s.problem;
  if(s.format&&/^[a-z0-9. -]{1,16}$/i.test(s.format))result.format=s.format;
  if(s.codec&&/^[\w., -]{1,96}$/.test(s.codec))result.codec=s.codec;
  return result;
}
type Row={id:string;result:string;expires:number};
async function read(ids:string[]){
  const map=new Map<string,Sample>();
  if(ids.length)try{
    const db=await database(),now=Date.now();
    const rows=await db.prepare('SELECT id,expires,result FROM yingge_probes WHERE expires>? AND id IN ('+ids.map(()=>'?').join(',')+')')
      .bind(now,...ids).all<Row>();
    for(const row of rows.results)map.set(row.id,{...technical(JSON.parse(row.result)),cached:true,until:row.expires});
  }catch{/* A missing or damaged cache never blocks a fresh measurement. */}
  return map;
}
type DB=Awaited<ReturnType<typeof database>>;
export function probeWrites(db:DB,records:Map<string,Sample>){
  const now=Date.now(),statements=[];
  for(const [id,value] of records)if(!value.cached&&value.problem!=='timeout'){
    statements.push(db.prepare('INSERT OR REPLACE INTO yingge_probes(id,expires,result) VALUES(?,?,?)')
      .bind(id,now+lifetime(value),JSON.stringify(technical(value))));
  }
  if(statements.length&&[...records.keys()].some(id=>id.startsWith('0')))
    statements.push(db.prepare('DELETE FROM yingge_probes WHERE id IN (SELECT id FROM yingge_probes WHERE expires<=? LIMIT 256)').bind(now));
  return statements;
}
export function probeSchema(db:DB){
  return [db.prepare(schema),db.prepare('CREATE INDEX IF NOT EXISTS yingge_probe_expiry ON yingge_probes(expires)')];
}
export async function probeMany(urls:string[],signal:AbortSignal,fresh=false){
  const unique=new Map(urls.map(url=>[probeId(url),url]));
  const results=fresh?new Map<string,Sample>():await read([...unique.keys()]);
  await Promise.all([...unique].map(async ([id,url])=>{
    if(!results.has(id))results.set(id,await measure(url,signal));
  }));
  return results;
}
export async function measured(url:string,signal:AbortSignal,fresh=false){
  const records=await probeMany([url],signal,fresh),result=records.get(probeId(url))!;
  if(!result.cached&&!signal.aborted)try{
    const db=await database(),writes=probeWrites(db,records);
    if(writes.length)try{await db.batch(writes)}catch(error){
      if(/no such table: (?:main\.)?yingge_probes\b/i.test(String(error)))await db.batch([...probeSchema(db),...writes]);
    }
  }catch{/* A successful sample can be used without the cache. */}
  return result;
}
export async function attachSamples(films:Film[],session:string){
  const targets=new Map<Episode,string>();
  for(const film of films){
    for(const line of (film.lines||film.preview||[]).slice(0,3)){
      const episode=line.episodes[0];
      if(episode&&targets.size<72){
        const key=probeId(openTicket(session,episode.ticket).url);
        targets.set(episode,key);
      }
    }
  }
  const hits=await read([...new Set(targets.values())]);
  for(const [episode,key] of targets){
    const hit=hits.get(key);
    if(hit)episode.sample=hit;
  }
}
