export type PanFile = { id: string; name: string; path: string; folder: boolean; size: number; choice?:string; analysis?:string };
export type PanShare = { id: string; title: string; url: string; password: string; size: number; permit?:string };
export type PanAccount = { id: string; name: string; membership: number; paths: string[] };
export type PanSource = {share:PanShare; videoId:string};
export type PanHistory = { id: string; name: string; position: number; duration: number; updated: number; source?:PanSource };
export const validId = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{0,20}$/.test(value);
export const validPath = (value: unknown): value is string => typeof value === 'string' && value.length <= 2048 && value.startsWith('/') && (value === '/' || value.slice(1).split('/').every(x => x && x !== '.' && x !== '..' && !/[\x00-\x1f\\]/.test(x)));
export const videoName = (name: string) => /\.(mp4|m4v|webm|ogv|mov|mkv|avi|flv|ts|wmv|mpg|mpeg)$/i.test(name);
// A collection title often has no extension (or ends in a release tag).
// Only reject explicit non-video filenames before reading the actual tree.
export const possibleVideo = (name:string)=>!/\.(?:txt|pdf|docx?|pptx?|xlsx?|epub|mobi|azw3|zip|rar|7z|tar|gz|iso|jpg|jpeg|gif|webp|png|psd|srt|ass|vtt|ssa|mp3|m4a|flac|wav|ogg|aac|ape|apk|exe|dmg|torrent|url|lnk|html?|nfo|md)$/i.test(name.trim());
export function baiduShare(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'pan.baidu.com' && !url.port && !url.username && !url.password && /^\/(?:s\/[A-Za-z0-9_-]+|share\/init)$/.test(url.pathname) ? url.href : null;
  } catch { return null; }
}
export function baiduMedia(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/(?:^|\.)(?:baidupcs\.com|pcs\.baidu\.com|pan\.baidu\.com)$/.test(url.hostname)) throw Error('百度网盘返回了不受信任的下载地址');
  return url;
}
export function parseBaidu(text: string): Record<string, unknown> {
  // Preserve long numeric IDs before JSON.parse turns them into floating-point numbers.
  const data = JSON.parse(text.replace(/("(?:fs_id|fsid|uk)"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('网盘响应格式错误');
  return data;
}
export function fileFrom(value: unknown): PanFile | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const id = String(row.fs_id ?? row.fsid ?? ''), path = row.path;
  if (!validId(id) || !validPath(path) || path === '/') return null;
  return {id, path, name: String(row.server_filename || row.filename || path.split('/').at(-1)).slice(0, 512),
    folder: Number(row.isdir) === 1, size: Math.max(0, Number(row.size) || 0)};
}
export function shareFrom(value: unknown): PanShare | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>, url = baiduShare(row.shareUrl);
  if (row.platform !== 'baidu' || !url || typeof row.title !== 'string' || !possibleVideo(row.title)) return null;
  return checkedShare({title:row.title.trim().slice(0,512),url,password:row.sharePwd||'',size:Math.max(0,Number(row.sizeBytes)||0)});
}
export function checkedShare(value:unknown):PanShare|null{
  if(!value||typeof value!=='object')return null;
  const row=value as Record<string,unknown>,url=baiduShare(row.url);
  if(!url||url.length>2048||typeof row.title!=='string'||!row.title.trim()||row.title.length>512||!possibleVideo(row.title)||
    typeof row.size!=='number'||!Number.isSafeInteger(row.size)||row.size<0)return null;
  const parsed=new URL(url),password=row.password||parsed.searchParams.get('pwd')||'';
  if(typeof password!=='string'||!/^([a-z0-9]{4})?$/i.test(password))return null;
  const id=parsed.pathname.startsWith('/s/')?parsed.pathname.slice(3):'1'+(parsed.searchParams.get('surl')||'');
  if(!/^[a-zA-Z0-9_-]{2,256}$/.test(id))return null;
  const permit=typeof row.permit==='string'&&/^[a-f0-9]{64}$/.test(row.permit)?row.permit:undefined;
  return {id,title:row.title.trim(),url,password,size:row.size,...(permit?{permit}:{})};
}
export function previewLink(share:PanShare){
  const url=new URL(share.url);
  if(share.password)url.searchParams.set('pwd',share.password);
  return url.href;
}
export function progressFrom(value: unknown): Omit<PanHistory,'updated'> | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string,unknown>;
  if (!validId(v.id) || typeof v.name !== 'string' || !v.name || v.name.length>512 || !videoName(v.name) ||
      typeof v.position !== 'number' || !Number.isFinite(v.position) || v.position<0 || v.position>1e7 ||
      typeof v.duration !== 'number' || !Number.isFinite(v.duration) || v.duration<0 || v.duration>1e7) return null;
  let source: PanSource|undefined;
  if(v.source!==undefined){
    const ref=v.source as Partial<PanSource>|null,share=checkedShare(ref?.share);
    if(!share||!validId(ref?.videoId))return null;
    source={share,videoId:ref.videoId};
  }
  return {id:v.id,name:v.name,position:v.duration?Math.min(v.position,v.duration):v.position,duration:v.duration,...(source?{source}:{})};
}

export const LIBRARY_NAME='池边影的影视小站';
export const DEFAULT_LIBRARY='/'+LIBRARY_NAME;
// Normalize provider grants only. File paths and browser input stay literal.
export function libraryGrants(value:unknown):string[]{
  if(!Array.isArray(value))return [];
  const paths=new Set<string>();
  for(const entry of value){
    if(typeof entry!=='string')continue;
    let path=entry;
    if(/^%2f/i.test(path)||path.toLowerCase().endsWith(encodeURIComponent(LIBRARY_NAME).toLowerCase())){
      try{path=decodeURIComponent(path)}catch{continue}
    }
    if(path!=='/')path=path.replace(/\/+$/,'');
    if(validPath(path))paths.add(path);
  }
  return [...paths];
}
/** Only a deliberately named cinema directory, or its canonical root location
 * under an explicitly authorized root, can become a library. Never select the
 * user's first arbitrary authorized folder (it may contain unrelated projects). */
export function libraryRoot(paths:string[]):string|null{
  const exact=[...new Set(paths.filter(p=>validPath(p)&&p.endsWith('/'+LIBRARY_NAME)))];
  if(exact.includes('/'+LIBRARY_NAME)||paths.includes('/'))return '/'+LIBRARY_NAME;
  const nonCli=exact.filter(root=>root!==CLI_LIBRARY);
  if(nonCli.length===1)return nonCli[0];
  return exact.length===1?exact[0]:null;
}
// Retain the existing primary library. Only an explicit second grant adds read access.
export const CLI_LIBRARY='/apps/bdpan/'+LIBRARY_NAME;
export function readableLibraries(paths:string[]):string[]{
  const primary=libraryRoot(paths);
  if(!primary)return [];
  return primary!==CLI_LIBRARY && paths.includes(CLI_LIBRARY)
    ? [primary,CLI_LIBRARY] : [primary];
}
export function readRoot(paths:string[],path:string){
  return readableLibraries(paths).find(root=>inLibrary(root,path,true))??null;
}
export function inLibrary(root:string|null,path:unknown,includeRoot=false):path is string{
  return !!root&&validPath(root)&&validPath(path)&&(path.startsWith(root+'/')||(includeRoot&&path===root));
}
export function libraryChild(root:string|null,dir:string,file:PanFile){
  return inLibrary(root,dir,true)&&inLibrary(root,file.path)&&file.path.slice(0,file.path.lastIndexOf('/'))===dir;
}
