// The public catalogue stores only deliberate publications. It has no API for
// accepting a cloud file id, an account, a share code or a signed media URL.
export interface Film { id:string; title:string; src:string; description:string; visible:boolean }
export interface Programme { revision:number; films:Film[] }
export const credits:Record<string,{name:string;year:number;duration:string;source:string;license:string;terms:string}>={
  gran:{name:'Caminandes 2 · Gran Dillama',year:2013,duration:'02:26',
    source:"https://commons.wikimedia.org/wiki/File:Caminandes_-_Gran_Dillama_-_Blender_Foundation%27s_new_Open_Movie.webm",
    license:'CC BY-SA 3.0',terms:'https://creativecommons.org/licenses/by-sa/3.0/'},
  llamigos:{name:'Caminandes 3 · Llamigos',year:2016,duration:'02:30',
    source:'https://commons.wikimedia.org/wiki/File:Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm',
    license:'CC BY 3.0',terms:'https://creativecommons.org/licenses/by/3.0/'},
};
export const initialProgramme:Programme={revision:0,films:[
  {id:'llamigos',title:'驼羊奇遇记 · 雪地伙伴',description:'雪原上只剩一颗红果子。驼羊与小企鹅之间的争夺，变成了一次意想不到的冒险。',src:'/api/screening/media?id=llamigos',visible:true},
  {id:'gran',title:'驼羊奇遇记 · 围栏那边',description:'一只饿肚子的驼羊看中了围栏另一侧的青草，偏偏这道围栏有点不寻常。',src:'/api/screening/media?id=gran',visible:true},
]};
export function publicVideo(value:unknown):string|null{
  if(typeof value!=='string'||value.length>700||/[\s\\?#\x00-\x1f]/.test(value))return null;
  try{
    const url=new URL(value);
    if(url.protocol!=='https:'||url.username||url.password||url.port||
      !/^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}$/.test(url.hostname)||
      /(?:^|\.)(?:local|localhost|internal|lan|home|test|invalid|example|baidu\.com|baidupcs\.com|stillshadow\.com)$/.test(url.hostname)||
      !/\.(mp4|webm)$/i.test(url.pathname)||url.href.length>700)return null;
    return url.href;
  }catch{return null}
}
export function validateProgramme(value:unknown):Programme|null{
  if(!value||typeof value!=='object')return null;
  const {revision,films}=value as Programme;
  if(!Number.isSafeInteger(revision)||revision<0||revision>=Number.MAX_SAFE_INTEGER||!Array.isArray(films)||films.length>50)return null;
  const result:Film[]=[],ids=new Set<string>(),sources=new Set<string>();
  for(const row of films){
    if(!row||typeof row.id!=='string'||typeof row.title!=='string'||!row.title.trim()||row.title.length>80||
       typeof row.description!=='string'||row.description.length>180||typeof row.visible!=='boolean'||ids.has(row.id))return null;
    const builtin=initialProgramme.films.find(item=>item.id===row.id);
    const src=builtin?(row.src===builtin.src?builtin.src:null):/^[0-9a-f-]{36}$/.test(row.id)?publicVideo(row.src):null;
    if(!src||sources.has(src))return null;
    ids.add(row.id);sources.add(src);
    result.push({id:row.id,title:row.title.trim(),description:row.description.trim(),src,visible:row.visible});
  }
  if(initialProgramme.films.some(film=>!ids.has(film.id)))return null;
  return {revision,films:result};
}
export function published(programme:Programme){
  return {revision:programme.revision,films:programme.films.filter(film=>film.visible)};
}
