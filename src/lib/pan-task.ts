import crypto from 'node:crypto';
import {baiduShare,CLI_LIBRARY,validId,validPath,videoName} from './pan-model';
import {PanUpstreamError} from './pan-upstream';

export type Selection = { id:string; name:string; folder:boolean; size:number; path:string };
type Page = {dir:string;page:number};
export type Task = { browse?:boolean; batch?:Page[]; url:string; password:string; dir:string; page:number; select:string; dest:string };
type Body = Record<string,unknown>;
const hash=(text:string)=>crypto.createHash('sha256').update(text).digest('hex');
const fail=(message:string):never=>{throw new PanUpstreamError(message)};

export function task(body:Body,account:string):Task{
  const url=baiduShare(body.url),password=body.password??'',dir=body.dir??'',page=Number(body.page??1),select=body.select??'';
  if(!url||url.length>2048||typeof password!=='string'||!/^([a-zA-Z0-9]{4})?$/.test(password)
    ||typeof dir!=='string'||(dir&&!validPath(dir))||!Number.isInteger(page)||page<1||page>500||
    typeof select!=='string'||(select&&!validId(select)))return fail('分享链接、提取码或选集无效');
  const tag=hash(JSON.stringify([account,url,select])).slice(0,20);
  if(body.op==='browse'&&select)fail('查看资源不能转存');
  let batch:Page[]=[];
  if(body.batch!==undefined){
    if(body.op!=='browse'||!Array.isArray(body.batch)||body.batch.length>2)fail('目录批次无效');
    batch=(body.batch as Page[]).map(p=>{
      if(!p||(p.dir!==''&&!validPath(p.dir))||!Number.isInteger(p.page)||p.page<1||p.page>500)throw Error();
      return {dir:p.dir,page:p.page};
    });
  }
  return {...(body.op==='browse'?{browse:true}:{}),...(batch.length?{batch}:{}),url,password,dir,page,select,dest:CLI_LIBRARY+'/影阁-'+tag};
}
export function selection(item:unknown):Selection{
  const v=item as Selection;
  if(!v||!validId(v.id)||!validPath(v.path)||v.path==='/'||v.path.split('/').at(-1)!==v.name||
    typeof v.folder!=='boolean'||(!v.folder&&!videoName(v.name))||!Number.isSafeInteger(v.size)||v.size<0)throw Error();
  return {id:v.id,name:v.name,path:v.path,size:v.size,folder:v.folder};
}
export function listingResult(input:Task,body:Body){
    if(!Array.isArray(body.items)||body.items.length>100)return null;
    const items=(body.items as unknown[]).map(selection);
    const pages=[];
    if(body.pages!==undefined){
      if(!input.browse||!Array.isArray(body.pages)||body.pages.length>2)return null;
      for(const p of body.pages){
        const sibling=input.batch?.some(b=>b.page===p.page&&b.dir===p.dir);
        const child=p.page===1&&items.some(i=>i.folder&&i.path===p.dir&&i.path.slice(0,i.path.lastIndexOf('/'))===input.dir);
        if(!(sibling||child)||!Array.isArray(p.items)||p.items.length>50)return null;
        const files:Selection[]=p.items.map(selection);
        if(files.some(f=>f.path.slice(0,f.path.lastIndexOf('/'))!==p.dir))return null;
        pages.push({dir:p.dir,page:p.page,items:files,more:p.more===true});
      }
    }
    return {items,more:body.more===true,...(pages.length?{pages}:{})};
}
