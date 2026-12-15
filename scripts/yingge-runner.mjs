// Standalone Node 22+ helper. No network listener, no direct credential access.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomBytes} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {homedir} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';

const home=process.platform==='win32'?join(process.env.LOCALAPPDATA,'YinggeRunner'):join(homedir(),'.yingge-runner');
const cli=process.platform==='win32'?join(home,'bdpan.exe'):'bdpan';
const root='/apps/bdpan/池边影的影视小站';
const id=v=>typeof v==='string'&&/^[1-9]\d{0,20}$/.test(v);
const pathOK=p=>typeof p==='string'&&p.length<=2048&&p.startsWith('/')&&p.slice(1).split('/').every(s=>s&&s!=='.'&&s!=='..'&&!/[\\\x00-\x1f]/.test(s));
const video=name=>/\.(mp4|m4v|webm|ogv|mov|mkv|avi|flv|ts|wmv|mpg|mpeg)$/i.test(name);
const check=ok=>{if(!ok)throw Error('invalid')};
const exec=promisify(execFile);
async function call(...args){
  const {stdout}=await exec(cli,[...args,'--json','--no-check-update','--auth-flow','cli','--skill-name','baidu-drive','--skill-version','v1.7.8'],
    {windowsHide:true,maxBuffer:2*1024*1024,timeout:90000,encoding:'utf8'});
  const data=JSON.parse(stdout,(key,v,c)=>['fsid','fs_id','task_id'].includes(key)&&typeof v==='number'?c.source:v);
  check(data&&(!('code' in data)||data.code===0)&&!data.error&&!data.errno);
  return data;
}
export async function folderId(run=call){
  // ls on a populated directory returns its children. Match the exact
  // directory in its parent, never a child or a same-named sibling.
  const listing=await run('ls',root.slice(0,root.lastIndexOf('/')+1),'--limit','1000');
  check(Array.isArray(listing));
  const matches=listing.filter(item=>item?.path===root);
  const row=matches[0];
  check(matches.length===1&&Number(row.isdir)===1);
  const value=row.fs_id??row.fsid;
  check(id(value)&&(!row.fsid||row.fsid===value));
  return value;
}
export async function execute({task,folder},run=call){
  const {url,password,dir,page,select,dest}=task;
  const link=new URL(url);
  check(link.origin==='https://pan.baidu.com'&&!link.username&&!link.password&&/^\/(s\/[A-Za-z0-9_-]+|share\/init)$/.test(link.pathname));
  check(/^([a-zA-Z0-9]{4})?$/.test(password)&&(!dir||pathOK(dir))&&Number.isInteger(page)&&page>=1&&page<=500&&(!select||id(select)));
  check(dest.startsWith(root+'/影阁-')&&/^[a-f0-9]{20}$/.test(dest.slice(root.length+4))&&pathOK(dest));
  check(id(folder)&&await folderId(run)===folder);
  const pwd=password?['-p',password]:[];
  const result=await run('transfer','list',link.href,...pwd,...(dir?['--source-dir',dir]:[]),'--page',String(page),'--page-size','50');
  check(Array.isArray(result.items)&&result.page===page&&result.items.length===result.count&&typeof result.has_more==='boolean');
  const items=result.items.map(row=>{
    check(id(row.fs_id)&&typeof row.is_dir==='boolean'&&Number.isSafeInteger(row.size)&&row.size>=0);
    check(pathOK(row.path)&&row.path.split('/').at(-1)===row.name&&row.path.slice(0,row.path.lastIndexOf('/'))===dir);
    return {id:row.fs_id,name:row.name,size:row.size,path:row.path,folder:row.is_dir};
  }).filter(item=>item.folder||video(item.name));
  check(new Set(items.map(item=>item.id)).size===items.length);
  if(task.browse===true||!select&&(dir||page!==1||result.has_more||items.length!==1||items[0].folder))
    return {phase:'choose',items,more:result.has_more};
  const item=select?items.find(entry=>entry.id===select):items[0];
  check(item&&!item.folder&&await folderId(run)===folder);
  const saved=await run('transfer','select',link.href,...pwd,'--fsid',item.id,'-d',dest);
  check(saved&&typeof saved==='object'&&!saved.error&&(!saved.status||['submitted','completed','success'].includes(saved.status)));
  return {phase:'submitted',item};
}
async function main(){
  await mkdir(home,{recursive:true,mode:0o700});
  const control=join(home,'runner.state');
  if(process.argv.includes('--stop')){
    await writeFile(control,'stopped');
    return;
  }
  const folder=await folderId();
  const tokenPath=join(home,'device-'+folder+'.key');
  let token;
  try{token=await readFile(tokenPath,'utf8')}catch(e){
    if(e.code!=='ENOENT')throw e;
    token=randomBytes(32).toString('hex');
    await writeFile(tokenPath,token,{flag:'wx',mode:0o600});
  }
  check(/^[a-f0-9]{64}$/.test(token));
  const pairing=Buffer.from(folder+'.'+createHash('sha256').update(token).digest('hex')).toString('base64url');
  if(process.argv.includes('--pair')){
    console.log('请只在影阁 → 找资源 → 配对转存工具中粘贴下方配对码。');
    console.log(pairing);
    return;
  }
  const instance=randomBytes(16).toString('hex');
  await writeFile(control,instance);
  const running=async()=>await readFile(control,'utf8')===instance;
  const post=async body=>{
    const response=await fetch('https://tv.stillshadow.com/api/runner',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body)});
    if(response.status===403)return null;
    check(response.ok);
    return response.json();
  };
  let last='';
  const status=s=>{if(s!==last)console.log(s);last=s};
  let warmUntil=0;
  while(await running()){
    try{
      const job=await post({op:'claim',browse:true});
      if(!job){status('等待影阁配对');await sleep(10000);continue}
      status('转存工具在线');
      if(job.job){
        warmUntil=Date.now()+60000;
        status('正在处理分享');
        const result=await execute(job).catch(()=>({phase:'failed'}));
        const reply={op:'finish',job:job.job,...result};
        // Only retry the report. Never repeat the transfer.
        for(let n=0;n<3;n++){
          try{await post(reply);break}catch{await sleep(2000)}
        }
      }
      await sleep(Date.now()<warmUntil?950:3500);
    }catch{status('暂时无法连接影阁，稍后重试');await sleep(15000)}
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(()=>{console.error('未能确认转存目录，请检查百度登录、目录和网络。');process.exitCode=1});
}
