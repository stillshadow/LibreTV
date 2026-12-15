/** Public data contract. Source URLs and subscription credentials never reach the player. */
export type Preference = 'auto' | 'quality' | 'smooth';
export interface Picture { width:number; height:number }
export const issues={
  timeout:'读取超时',network:'暂时连不上',limited:'上游限流',denied:'来源拒绝访问',missing:'地址已失效',
  format:'未识别视频格式',unsupported:'请在播放时确认',range:'不支持分段读取',server:'上游暂不可用'
} as const;
export type Sample = Partial<Picture> & {
  declared?:Picture; measured?:boolean; bitrate?:number; latency?:number; speed?:number;
  cached?:boolean; until?:number; codec?:string; format?:string; failed?:boolean; sampled?:boolean; hls?:boolean; problem?:keyof typeof issues
};
export type Episode = { key:string; name:string; ticket:string; sample?:Sample; hls?:boolean; webm?:boolean };
export type Line = { key:string; source:string; name:string; episodes:Episode[] };
export type Film = {
  title:string; year:string; type:string; key:string; poster?:string;
  summary?:string; credit?:string; genres?:import('./screen-taste').Genre[]; source:string; id:string; updated?:string; lines?:Line[]; preview?:Line[]
};
export type Group = Film & { versions:Film[] };
export type SavedFilm = Pick<Film,'key'|'title'|'year'|'type'|'id'|'source'>;
export type Progress = SavedFilm & { episode:string; label:string; line:string; time:number; duration:number };
export type Setting = { preference:Preference; intro:number; outro:number; next:boolean };
export const defaults:Setting={preference:'quality',intro:0,outro:0,next:true};
export type Entry = { key:string; value:Progress|SavedFilm|Setting|string|null; rev:number; updated:number };
export type Member = { id:string; name:string; guest:boolean };
export type CatalogItem = { id:string; name:string; kind:'cms'|'film'|'collection' };
export type View = { ai?:boolean; member:Member; sources:CatalogItem[]; entries:Entry[]; cursor:number };
export type Option = { line:Line; episode:Episode; sample?:Sample; stalls?:number; bad?:boolean };
export const cleanTitle=(s:string)=>s.normalize('NFKC').toLowerCase()
  .replace(/[\[【(（]\s*(?:4k|8k|超清|高清|蓝光|uhd|hd|1080p|2160p)\s*[\]】)）]/gi,'')
  .replace(/[\s·•:：._-]/g,'').trim();
export function filmKey(title:string,year:string,type:string) {
  // Keep season, edition, language and actual title numbers. Never use a fuzzy
  // match to move an episode or position between unrelated titles.
  const kind=/动漫|动画|卡通/.test(type)?'动画':/连续|电视|剧集|^(?!喜剧$|戏剧$).*剧$/.test(type)?'剧集':
    /综艺|真人秀/.test(type)?'综艺':'电影';
  return [cleanTitle(title),year,kind].join('|');
}
export function groupFilms(films:Film[]):Group[]{
  const byId=new Map<string,Group>();
  for(const film of films){
    const group=byId.get(film.key);
    if(!group){byId.set(film.key,{...film,versions:[film]});continue}
    if(!group.versions.some(row=>row.id===film.id&&row.source===film.source))group.versions.push(film);
    if(!group.poster&&film.poster)group.poster=film.poster;
  }
  return [...byId.values()];
}
// Interleave providers within a result page. A fast response from one index
// should neither fill all visible cards nor starve the other sources of probes.
export function distribute(films:Film[],sources:CatalogItem[]){
  const order=new Map(sources.map((s,i)=>[s.id,i]));
  const slots=new Map<string,number>();
  return films.map(f=>{
    const slot=slots.get(f.source)||0;
    slots.set(f.source,slot+1);
    return {film:f,rank:Math.floor(slot/3)*sources.length+(order.get(f.source)??sources.length)};
  }).sort((a,b)=>a.rank-b.rank).map(row=>row.film);
}
export function episodeKey(name:string) {
  const label=name.normalize('NFKC').replace(/\s/g,'').toLowerCase();
  const match=label.match(/^(?:第|ep?|episode)?0*(\d{1,5})(?:集|期|话)?$/);
  if(match)return 'ep'+Number(match[1]);
  if(/^(?:正片|高清|超清|电影|完整版|hd|蓝光|4k|1080p|720p|hd中字|bd中字|播放)$/.test(label))return 'main';
  return label.slice(0,72);
}
export function optionsFor(lines:Line[],key:string):Option[]{
  return lines.flatMap(line=>{
    const episode=line.episodes.find(e=>e.key===key);
    return episode?[{line,episode}]:[];
  });
}
export function tier(p?:Partial<Picture>) {
  if(!p?.width||!p.height)return 0;
  const w=Math.max(p.width,p.height),h=Math.min(p.width,p.height);
  // Letterboxed cinema frames may be cropped at the source. Preserve exact
  // dimensions in details and reject extreme aspect ratios as a high tier.
  if(w>=7680&&h>=2880)return 4320;
  if(w>=3840&&h>=1440)return 2160;
  if(w>=2560&&h>=960)return 1440;
  if(w>=1920&&h>=720||w>=1350&&h>=1080)return 1080;
  if(w>=1280&&h>=480)return 720;
  return Math.min(h,719);
}
export function badge(p?:Partial<Picture>) {
  const h=tier(p);
  return h===4320?'8K':h===2160?'4K':h===1440?'2K':h?h+'P':'待检测';
}
export function formatTime(value:number){
  const seconds=Math.max(0,Math.floor(Number.isFinite(value)?value:0));
  const parts=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60];
  return parts.slice(parts[0]?0:1).map((n,i)=>i?n.toString().padStart(2,'0'):String(n)).join(':');
}
export function score(option:Option,preference:Preference) {
  const s=option.sample;
  if(option.bad||s?.failed)return -10000;
  if(!s)return -50;
  const quality=tier(s)||tier(s.declared);
  const detail=quality>=2160?5:quality>=1440?4:quality>=1080?3:quality>=720?2:quality?1:0;
  const rate=s.bitrate||0;
  const unstable=!!(s.speed&&rate&&s.speed<rate*1.2);
  const cost=Math.min(8,(s.latency||0)/750);
  const stalls=Math.min(8,option.stalls||0);
  const verified=s.measured?10:s.declared?(preference==='quality'?-80:preference==='auto'?-36:-8):s.sampled?4:0;
  const bandwidth=Math.min(6,rate/2500000);
  if(preference==='smooth')return detail*5+verified-cost*6-(unstable?25:0)-stalls*18;
  if(preference==='quality')return detail*35+verified+bandwidth-cost-stalls*4;
  const deficit=unstable?Math.min(48,(1-s.speed!/(rate*1.2))*60):0;
  return detail*18+verified+bandwidth-cost*2-deficit-stalls*15;
}
export function saved(f:SavedFilm):SavedFilm{
  const {title,year,key,type,source,id}=f;return {title,year,key,type,source,id};
}
export function compareEpisode(a:Episode,b:Episode){
  if(/^ep\d+$/.test(a.key)&&/^ep\d+$/.test(b.key))return Number(a.key.slice(2))-Number(b.key.slice(2));
  return 0;
}
