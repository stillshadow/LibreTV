import crypto from 'node:crypto';
import type {Source} from './screen-catalog';
import {fetchFilms} from './screen-search';
import {openTicket,measure} from './screen-network';
import {tier} from './screen';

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
    return {matches,checked:reports.length,measured:measured.length,hd:measured.filter(s=>tier(s)>=1080).length,
      qhd:measured.filter(s=>tier(s)>=1440).length,uhd:measured.filter(s=>tier(s)>=2160).length,
      samples:reports.map(s=>({width:s?.width,height:s?.height,latency:s?.latency,bitrate:s?.bitrate,speed:s?.speed}))};
  }catch{return {matches,checked:0,failed:true}}
}
