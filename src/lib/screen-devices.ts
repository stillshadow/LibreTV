import crypto from 'node:crypto';
import {database} from './private-access';

type Device={name:string;fingerprint:string};
type Registry={revision:string;items:Device[]};
export const validFingerprint=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);

// Scope grants to the configured primary device. Changing the primary cannot
// silently carry its secondary devices over to a different owner.
export async function readDevices(primary:string):Promise<Registry>{
  const db=await database();
  const read=()=>db.prepare('SELECT revision,items FROM yingge_devices WHERE owner=?').bind(primary)
    .first<{revision:string;items:string}>();
  let row;
  try{row=await read()}catch(error){
    if(!/no such table: (?:main\.)?yingge_devices/i.test(String(error)))throw error;
    await db.prepare('CREATE TABLE IF NOT EXISTS yingge_devices(owner TEXT PRIMARY KEY,revision TEXT NOT NULL,items TEXT NOT NULL)').run();
    row=await read();
  }
  return row?{revision:row.revision,items:JSON.parse(row.items)}:{revision:'initial',items:[]};
}

export async function changeDevices(primary:string,current:Registry,input:Record<string,unknown>){
  const {op,name,fingerprint,confirmed}=input;
  if(confirmed!==true||!validFingerprint(fingerprint)||fingerprint===primary)return null;
  const items=current.items.filter(d=>d.fingerprint!==fingerprint);
  if(op==='add'){
    if(items.length!==current.items.length||typeof name!=='string'||!name.trim()||name.length>40||
      /[\x00-\x1f]/.test(name)||items.length>=32)return null;
    items.push({name:name.trim(),fingerprint});
  }else if(op!=='remove'||items.length===current.items.length)return null;
  const db=await database(),revision=crypto.randomBytes(16).toString('hex'),body=JSON.stringify(items);
  const result=current.revision==='initial'
    ?await db.prepare('INSERT OR IGNORE INTO yingge_devices(owner,revision,items) VALUES(?,?,?)').bind(primary,revision,body).run()
    :await db.prepare('UPDATE yingge_devices SET revision=?,items=? WHERE owner=? AND revision=?')
      .bind(revision,body,primary,current.revision).run();
  return result.meta.changes===1?{revision,items}:false;
}
