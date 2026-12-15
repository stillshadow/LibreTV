// Owner-only Windows upgrade for an existing verified 2.25.0 installation.
// Nothing is downloaded, no device key is opened, and --check is read-only.
import {createHash,randomBytes} from 'node:crypto';
import {constants} from 'node:fs';
import {copyFile,lstat,readFile,rename,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';

const previous='ab632d5b2e1f91bed29fc27506599613a577b01439b42062dda7d4bd1afd07ed';
const digest=bytes=>createHash('sha256').update(bytes.toString('utf8').replaceAll('\r\n','\n')).digest('hex');

async function regular(file){
  const stat=await lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)throw Error('请先检查原安装文件。');
}
export async function upgrade(home,apply=false){
  const dir=await lstat(home);
  if(!dir.isDirectory()||dir.isSymbolicLink())throw Error('请先检查原安装目录。');
  const destination=join(home,'yingge-runner.mjs');
  await regular(destination);
  await regular(join(home,'bdpan.exe'));
  const current=await readFile(destination);
  const source=await readFile(new URL('./yingge-runner.mjs',import.meta.url));
  if(digest(current)===digest(source))return 'current';
  if(digest(current)!==previous)throw Error('原工具版本不同或已改动，未覆盖。');
  if(!apply)return 'compatible';
  const stage=destination+'.'+randomBytes(12).toString('hex');
  await copyFile(destination,stage+'.bak',constants.COPYFILE_EXCL);
  await writeFile(stage,source,{flag:'wx'});
  if(!(await readFile(stage)).equals(source)||!(await readFile(stage+'.bak')).equals(current)||
    !(await readFile(destination)).equals(current))throw Error('升级文件发生变化，请重新核对。');
  await rename(stage,destination);
  return 'updated';
}

async function main(){
  if(process.platform!=='win32'||!process.env.LOCALAPPDATA)throw Error('仅适用于已安装主机工具的 Windows 电脑。');
  const home=join(process.env.LOCALAPPDATA,'YinggeRunner');
  const apply=process.argv[2]==='--apply';
  const status=await upgrade(home,apply);
  if(!apply){console.log(status==='current'?'已是当前版本。':'可保留现有配对升级。');return}
  // The new runner takes over the existing cooperative state file only after
  // account and folder checks succeed. Do not kill a process in an active job.
  const child=spawn(process.execPath,[join(home,'yingge-runner.mjs')],{
    cwd:home,detached:true,windowsHide:true,stdio:'ignore'
  });
  await new Promise((accept,reject)=>{child.once('spawn',accept);child.once('error',reject)});
  child.unref();
  console.log('已启动家庭主机，请在池边影的影视小站管理中刷新确认在线状态。');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(error=>{
    console.error(error.code?'请检查原安装目录、Node.js 和网盘工具。':error.message);
    process.exitCode=1;
  });
}
