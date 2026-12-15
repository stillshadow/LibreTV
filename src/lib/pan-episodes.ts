import {videoName,type PanFile} from './pan-model';
import type {FileHints} from './pan-suggestions';

const names=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
function numberOf(value:string){
  if(/^\d+$/.test(value))return Number(value);
  if(!/[十百]/.test(value))return Number([...value].map(c=>'零一二三四五六七八九'.indexOf(c.replace('两','二').replace('〇','零'))).join(''));
  let sum=0,num=0;
  for(const char of value){
    const unit=char==='百'?100:char==='十'?10:0;
    if(unit){sum+=(num||1)*unit;num=0}
    else num='零一二三四五六七八九'.indexOf(char.replace('两','二').replace('〇','零'));
  }
  return sum+num;
}
const seasonPattern=/(?:^|[^a-z0-9])s(?:eason)?[ ._-]*(\d{1,3})(?=$|[^a-z0-9]|e(?:p(?:isode)?)?[ ._-]*\d)/i;
const chineseSeason=/第\s*([零〇一二两三四五六七八九十百\d]+)\s*季/;
function seasonOf(text:string){
  const value=text.normalize('NFKC');
  return value.match(seasonPattern)?.[1]||value.match(chineseSeason)?.[1];
}
function label(season:number,n:number){
  return {season,number:n,label:(season?'S'+season+' · ':'')+'第 '+n+' 集'};
}
type Part=ReturnType<typeof label>;
type Hint={group:string;dir:string;padded:boolean;numeric:boolean;number:number};
type Parsed={part:Part|null;hint?:Hint};
const movie=/电影|劇場版|剧场版|部曲|预告|花絮|特典|幕后|演唱会|(?:^|[^a-z])(?:films?|movies?|extras?|trailer|bonus|disc|cd)(?![a-z])/i;
const release=/[\s._\-[【(]+(?:[248]k|(?:480|576|720|1080|1440|2160|4320)[pi]|blu[ .-]?ray|web[ .-]?(?:dl|rip)|bd(?:rip|remux)|[hx][ .]?26[45]|hevc|avc|hdr(?:10\+?)?|dts|truehd|atmos|ddp?|e?ac[ .-]?3|aac|flac|(?:8|10|12)[ .-]?bit)(?=$|[^a-z])/i;
const none:Parsed={part:null};
function parse(name:string,path:string,collection:string):Parsed{
  const text=(videoName(name)?name.slice(0,name.lastIndexOf('.')):name).normalize('NFKC').trim();
  const dir=path.slice(0,Math.max(0,path.lastIndexOf('/')));
  const season=seasonOf(text)||dir.split('/').reverse().map(seasonOf).find(Boolean)||seasonOf(collection);
  const s=season?numberOf(season):0;
  // Explicit markers win over every number from the release name. Do not
  // split audio channels, pack ranges or company names into episode labels.
  const chinese=text.match(/第\s*([零〇一二两三四五六七八九十百\d]{1,6})\s*(?:集(?!团|成|合|结|市)|话|話|期(?!刊)|回(?!忆|归|合))/);
  if(chinese)return {part:label(s,numberOf(chinese[1]))};
  const pair=text.match(/(?:^|[^a-z0-9])(?:s(?:eason)?[ ._-]*(\d{1,3})[ ._-]*e(?:p(?:isode)?)?[ ._-]*(\d{1,4})|(\d{1,2})x(\d{2,3}))(?![a-z0-9])/i);
  if(pair)return {part:label(Number(pair[1]||pair[3]),Number(pair[2]||pair[4]))};
  const explicit=text.match(/(?:^|[^a-z0-9])e(?:p(?:isode)?)?[ ._-]*(\d{1,4})(?![a-z0-9])/i);
  if(explicit)return {part:label(s,Number(explicit[1]))};

  // Bare numbers are weak evidence. Only a full numeric stem or a padded
  // final index can be considered, never an arbitrary token in the middle.
  if(movie.test([text,dir,collection].join(' ')))return none;
  const stem=text.split(release,1)[0].replace(seasonPattern,' ').replace(chineseSeason,' ').trim();
  if(/(?:^|\D)(?:19|20)\d{2}(?:\D|$)|\d[.:/]\d|(?:^|\D)\d{1,2}[-/]\d{1,2}(?:\D|$)/.test(stem))return none;
  const numeric=stem.match(/^[[(【]?\s*(\d{1,3})\s*[\])】]?$/);
  const tail=numeric?null:stem.match(/^(.+?)[\s._\-[【(]+(\d{2,3})[\])】]?$/);
  const digits=numeric?.[1]||tail?.[2];
  if(!digits||!Number(digits)||[264,265,480,576,720].includes(Number(digits))&&!season)return none;
  const prefix=tail?.[1].trim().toLowerCase()||'';
  if(prefix&&/(?:part|vol|disk|track|chapter|ch|no|fps|bit|[hx])$/i.test(prefix))return none;
  if(season)return {part:label(s,Number(digits))};
  return {part:null,hint:{group:JSON.stringify([dir,prefix]),dir,padded:digits.startsWith('0'),numeric:!!numeric,number:Number(digits)}};
}
export function episode(name:string,path=''){
  return parse(name,path,'').part;
}
// A model may confirm that a group is episodic, never supply an episode
// number. Require a padded leading number and an adjacent sibling on disk.
function leading(name:string,path:string,collection:string){
  const stem=name.slice(0,name.lastIndexOf('.')).normalize('NFKC').trim();
  if(movie.test([path,collection].join(' '))||/(?:^|\D)(?:19|20)\d\d(?:\D|$)|\d[.:/]\d/.test(stem.split(release,1)[0]))return;
  const digits=stem.match(/^(?:\[(\d{2,3})\]|【(\d{2,3})】|(\d{2,3})[ _-]+)\s*[^\d.\s_-]/);
  if(!digits)return;
  const n=Number(digits[1]||digits[2]||digits[3]);
  if(n>0&&n<=250)return n;
}
export function episodes(files:PanFile[],descending=false,collection='',original=false,hints?:FileHints){
  const groups=new Map<string,Map<number,boolean>>(),explicit=new Map<string,Set<number>>();
  const rows=files.filter(file=>!file.folder&&videoName(file.name)).map(file=>{
    const advice=original?undefined:hints?.get(file.id);
    const parsed=original?none:parse(file.name,file.path,collection);
    const part=parsed.part;
    let hint=advice?.movie||advice?.extra?undefined:parsed.hint;
    if(!part&&!hint&&advice?.series){
      const number=leading(file.name,file.path,collection);
      const dir=file.path.slice(0,file.path.lastIndexOf('/'));
      if(number)hint={dir,number,group:JSON.stringify([dir,null]),numeric:false,padded:true};
    }
    if(hint){
      const set=groups.get(hint.group)??new Map<number,boolean>();
      set.set(hint.number,hint.padded||!!set.get(hint.number));groups.set(hint.group,set);
    }else if(part&&!part.season){
      const dir=file.path.slice(0,file.path.lastIndexOf('/'));
      const set=explicit.get(dir)??new Set<number>();
      set.add(part.number);explicit.set(dir,set);
    }
    return {file,part,hint};
  });
  return rows.map(({file,part,hint})=>{
    if(hint){
      const n=hint.number,set=groups.get(hint.group)!,known=explicit.get(hint.dir);
      const pair=set.has(n-1)||set.has(n+1);
      const three=set.has(n-1)&&set.has(n+1)||set.has(n-2)&&set.has(n-1)||set.has(n+1)&&set.has(n+2);
      const paddedPair=pair&&(set.get(n)||set.get(n-1)||set.get(n+1));
      const mixed=hint.numeric&&hint.padded&&(known?.has(n-1)||known?.has(n+1));
      if(three||paddedPair||mixed)part=label(0,n);
    }
    return {file,part};
  })
    .sort((a,b)=>{
      if(!!a.part!==!!b.part)return a.part?-1:1;
      const diff=a.part&&b.part?(a.part.season-b.part.season||a.part.number-b.part.number):0;
      return (descending?-1:1)*(diff||names.compare(a.file.name,b.file.name)||names.compare(a.file.path,b.file.path));
    });
}

type EpisodeRow=ReturnType<typeof episodes>[number];
export function episodeGroups(files:PanFile[],desc=false,term='',collection='',original=false,hints?:FileHints){
  const folders=new Map<string,{key:string;title:string;rows:EpisodeRow[]}>();
  const tokens=term.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean);
  for(const row of episodes(files,desc,collection,original,hints)){
    const {file,part}=row;
    const dir=file.path.slice(0,file.path.lastIndexOf('/'));
    const season=part?.season||0;
    const key=JSON.stringify([dir,season]);
    const haystack=(file.path+' '+file.name+' '+(part?.label||'')+' '+(part?'第'+part.number+'集':'')).normalize('NFKC').toLowerCase();
    if(!tokens.every(token=>haystack.includes(token)))continue;
    if(!folders.has(key)){
      const suffix=season&&!seasonOf(dir.split('/').at(-1)||'')?'第 '+season+' 季':'';
      const title=[dir.slice(1).split('/').join(' / '),suffix].filter(Boolean).join(' · ')||'主目录';
      folders.set(key,{key,title,rows:[]});
    }
    folders.get(key)!.rows.push(row);
  }
  return [...folders.values()].sort((a,b)=>names.compare(a.title,b.title));
}
