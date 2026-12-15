import {videoName,type PanShare} from './pan-model';

const compact=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
const archive=/(?:\.(?:zip|rar|7z|tar|gz|iso)(?:\.\d+)?(?:$|[^a-z0-9])|压缩包|解压(?:码|密码)|解压后|分卷压缩|仅字幕|字幕包|有声书|电子书|图文教程)/i;
export function resolution(name:string){
  const n=name.normalize('NFKC').match(/(?:^|[^\da-z])(8k|4320p?|4k|2160p?|1440p?|1080[pi]?|720p?|480p?)(?!\d)/i)?.[1]?.toLowerCase();
  return !n?'':/^(8k|4320)/.test(n)?'8K':/^(4k|2160)/.test(n)?'4K':parseInt(n)+'p';
}

// Apply cheap checks before the paid per-link validation. A missing size
// is unknown, not a zero-byte archive. In file mode the parent title may
// differ from the matching filename.
export function prioritize(items:PanShare[],query:string,byFile=false,broad=false){
  const key=compact(query),tokens=query.trim().split(/\s+/).map(compact).filter(Boolean);
  const seen=new Set<string>();
  const ranked=items.flatMap(item=>{
    const title=compact(item.title);
    if(seen.has(item.id)||archive.test(item.title))return [];
    const match=key&&title.includes(key)||tokens.length>1&&tokens.every(part=>title.includes(part));
    if(!broad&&((item.size>0&&item.size<32*1024**2)||(!byFile&&!match)))return [];
    seen.add(item.id);
    const quality=resolution(item.title);
    const score=(title===key?100:match?45:0)+(title.startsWith(key)?12:0)+
      (videoName(item.title)?6:0)+(item.size>=256*1024**2?4:0)+
      (quality==='4K'||quality==='8K'?5:quality==='1080p'?3:quality?1:0)-
      (/预告|解说|花絮|混剪|片段|原声|主题曲/.test(item.title)&&!/预告|解说|花絮|混剪|片段|原声|主题曲/.test(query)?25:0);
    return [{item,score}];
  });
  return ranked.sort((a,b)=>b.score-a.score).map(row=>row.item);
}

// Explicitly per signed-in Cinema instance. No persistence or reuse between
// accounts, pages, filters or searches against private directories.
export function pageCache<T>(now=Date.now){
  const entries=new Map<string,{value:T;until:number}>();
  return {
    get(key:string){
      const row=entries.get(key);
      if(row&&row.until>now())return row.value;
      entries.delete(key);
    },
    put(key:string,value:T){
      entries.delete(key);
      if(entries.size>=12)entries.delete(entries.keys().next().value!);
      entries.set(key,{value,until:now()+180000});
    }
  };
}
