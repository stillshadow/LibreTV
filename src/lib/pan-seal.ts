import crypto from 'node:crypto';

// Keep the existing runner key for active jobs. Saved resources use a separate
// authenticated context that binds the account, record type and reference.
function key(){
  if(!process.env.PROXY_SECRET)throw Error();
  return crypto.createHash('sha256').update('yingge-transfer:'+process.env.PROXY_SECRET).digest();
}
export function wrap(context:string,body:unknown){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key(),iv);
  cipher.setAAD(Buffer.from(context));
  const data=Buffer.concat([cipher.update(JSON.stringify(body),'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');
}
export function unwrap<T>(context:string,text:string):T{
  const data=Buffer.from(text,'base64url'),cipher=crypto.createDecipheriv('aes-256-gcm',key(),data.subarray(0,12));
  cipher.setAAD(Buffer.from(context));cipher.setAuthTag(data.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString());
}

export function favoriteRef(account:string,id:string){
  return crypto.createHmac('sha256',key()).update(JSON.stringify(['favorite',account,id])).digest('hex');
}
