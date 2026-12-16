import {catalog,active,publicSources} from '@/lib/screen-catalog';
import {json,siteSession,currentMember,entries,writeEntry,sameSite,memberAction} from '@/lib/screen-member';
import {fetchFilms,validID} from '@/lib/screen-search';
import {openTicket} from '@/lib/screen-network';
import {attachSamples,measured} from '@/lib/screen-probes';
import {publicCinemaIssue} from '@/lib/pan-ai';
import {cinemaStatus} from '@/lib/pan-rank';
import {tastes} from '@/lib/screen-taste';
import {discover} from '@/lib/screen-discover';
import {preparePicks,curate} from '@/lib/screen-recommend';
import {prioritized} from '@/lib/screen-audit';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:Request){
  if(!sameSite(req))return json({error:'请在本站操作'},403);
  if(Number(req.headers.get('content-length'))>16000)return json({error:'请求过大'},413);
  let input:Record<string,unknown>;
  try{
    const raw=await req.text();if(raw.length>16000)throw Error();
    input=JSON.parse(raw);if(!input||typeof input!=='object')throw Error();
  }catch{return json({error:'请求格式无效'},400)}
  try{
    const session=await siteSession(req);
    if(!session)return json({error:'请重新登录'},401);
    const member=currentMember(req,session);
    const {action,source,query,id,ticket}=input;
    if(action==='view'){
      if(member.guest)return json({member,sources:[],entries:[],ai:false,cursor:Date.now()});
      const [sources,records,ai]=await Promise.all([catalog().then(publicSources).then(prioritized),
        entries(member.id),cinemaStatus().then(s=>s.enabled).catch(()=>false)]);
      return json({member,sources,entries:records,ai,cursor:Date.now()});
    }
    if(input.viewer!==member.id)return json({error:'成员已切换，请刷新页面'},409);
    if(action==='member')return await memberAction(req,session,member,input);
    if(member.guest)return json({error:'请先输入用户名'},403);
    if(action==='write')return await writeEntry(member.id,input);
    if(action==='discover'){
      const genres=tastes(input.genres);
      if(!genres)return json({error:'请选择最多三种电影类型'},400);
      const films=await discover(session,genres,req.signal);
      return json(await preparePicks(session,member.id,genres,films));
    }
    if(action==='curate'){
      try{return json({picks:await curate(session,member.id,ticket)})}
      catch(error){return json({error:'本次 AI 选片不可用，保留类型匹配结果',issue:publicCinemaIssue(error)},422)}
    }
    if(action==='measure'&&typeof ticket==='string'){
      let permit;
      try{permit=openTicket(session,ticket);if(permit.kind!=='stream')throw Error()}
      catch{return json({error:'请刷新播放信息'},403)}
      const signal=AbortSignal.any([req.signal,AbortSignal.timeout(7500)]);
      return json(await measured(permit.url,signal,input.fresh===true));
    }
    if(action==='films'&&typeof source==='string'&&typeof query==='string'&&query.length<=80&&
      (id===undefined||typeof id==='string'&&validID(id))){
      const origin=active(await catalog()).find(row=>row.id===source);
      if(!origin)return json({error:'来源已停用'},404);
      const signal=AbortSignal.any([req.signal,AbortSignal.timeout(8500)]);
      const films=await fetchFilms(origin,session,signal,query.trim(),id);
      if(input.fresh!==true)await attachSamples(films,session);
      return json({films});
    }
    return json({error:'未知操作'},400);
  }catch{return json({error:'暂时无法连接，请稍后再试'},503)}
}
