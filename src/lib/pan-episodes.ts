import {videoName,type PanFile} from './pan-model';

const names=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
function numberOf(value:string){
  if(/^\d+$/.test(value))return Number(value);
  let sum=0,num=0;
  for(const char of value){
    const unit=char==='百'?100:char==='十'?10:0;
    if(unit){sum+=(num||1)*unit;num=0}
    else num='零一二三四五六七八九'.indexOf(char.replace('两','二').replace('〇','零'));
  }
  return sum+num;
}
export function episode(name:string){
  const text=name.normalize('NFKC').replace(/\.[a-z0-9]{2,4}$/i,'');
  const season=text.match(/(?:^|[^a-z])s(?:eason)?[ ._-]*(\d{1,3})(?!\d)/i)?.[1]||
    text.match(/第\s*([零〇一二两三四五六七八九十百\d]+)\s*季/)?.[1];
  const part=text.match(/(?:^|[^a-z])(?:ep?|episode)[ ._-]*(\d{1,4})(?!\d)/i)?.[1]||
    text.match(/第\s*([零〇一二两三四五六七八九十百\d]+)\s*[集话話期回]/)?.[1]||
    text.match(/(?:^|[\s._\-[【(])(\d{1,3})(?=$|[\s._\-\]】)])/i)?.[1];
  if(!part)return null;
  const n=numberOf(part),s=season?numberOf(season):0;
  return {season:s,number:n,label:(s?'S'+s+' · ':'')+'第 '+n+' 集'};
}
// Only auto-enter unambiguous folders. Multi-season and multi-quality
// folders need the viewer's choice. Never return a file ID for transfer.
export function previewFolder(items:PanFile[],depth:number,more:boolean){
  if(depth<0||depth>=2||more||items.some(file=>!file.folder&&videoName(file.name)))return '';
  const dirs=items.filter(file=>file.folder&&!/^(?:字幕|花絮|预告|海报|extras?|subs?|subtitles?)$/i.test(file.name));
  return dirs.length===1?dirs[0].path:'';
}
export function episodes(files:PanFile[],descending=false){
  return files.filter(file=>!file.folder&&videoName(file.name)).map(file=>({file,part:episode(file.name)}))
    .sort((a,b)=>{
      if(!!a.part!==!!b.part)return a.part?-1:1;
      const diff=a.part&&b.part?(a.part.season-b.part.season||a.part.number-b.part.number):0;
      return (descending?-1:1)*(diff||names.compare(a.file.name,b.file.name));
    });
}
