import {episode} from './pan-episodes';
import type {PanFile} from './pan-model';

export type SearchAdvice={order:number[];aliases?:string[];light?:number};
export type DirectoryAdvice={main?:number;light?:number;extras:number[];series:number[];movies:number[]};
export type FileAdvice={main:boolean;light:boolean;extra:boolean;series:boolean;movie:boolean};
export type FileHints=ReadonlyMap<string,FileAdvice>;

export function adviceMap(sample:PanFile[],result:DirectoryAdvice):FileHints{
  return new Map(sample.map((file,i)=>[file.id,{main:i===result.main,light:i===result.light,extra:result.extras.includes(i),
    series:result.series.includes(i),movie:result.movies.includes(i)}]));
}

// A single request for an ambiguous listing, never one request per video.
// Straightforward, uniquely numbered shows have no need for a model.
export function directorySample(files:PanFile[]){
  const available=files.filter(f=>!!f.analysis&&!f.folder);
  const parts=new Set<string>();
  const clear=available.every(file=>{
    const p=episode(file.name,file.path);
    if(!p||parts.has(p.label))return false;
    parts.add(p.label);return true;
  });
  if(clear||available.length<2)return [];
  const sorted=[...available].sort((a,b)=>b.size-a.size||a.name.localeCompare(b.name,'zh-CN'));
  const sample:PanFile[]=[];
  let length=0;
  for(const file of sorted){
    length+=file.analysis!.length+3;
    if(length>14500||sample.length===20)break;
    sample.push(file);
  }
  return sample.length>1?sample:[];
}
