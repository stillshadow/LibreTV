/** Only fields that apply to the first HLS initialization or media segment.
 * A later key rotation must never change the interpretation of this prefix. */
export function hlsPrefix(rows:string[]){
  let sequence=BigInt(0),key='',byteRange='',first='',init='';
  for(const raw of rows){
    const row=raw.trim();
    if(!row)continue;
    if(row.startsWith('#EXT-X-MEDIA-SEQUENCE:')){
      const n=row.split(':')[1].trim();
      if(/^\d{1,20}$/.test(n))sequence=BigInt(n);
    }else if(row.startsWith('#EXT-X-KEY:'))key=row;
    else if(row.startsWith('#EXT-X-BYTERANGE:'))byteRange=row.split(':')[1].trim();
    else if(row.startsWith('#EXT-X-MAP:')){
      init=row.match(/\bURI="([^"]+)"/)?.[1]||'';
      byteRange=row.match(/\bBYTERANGE="([^"]+)"/)?.[1]||'';
      if(init)break;
    }else if(!row.startsWith('#')){first=row;break}
  }
  const path=init||first;
  if(!path)throw Error('列表没有视频');
  let range:string|undefined;
  if(byteRange){
    const match=byteRange.match(/^(\d{1,16})(?:@(\d{1,16}))?$/);
    const start=Number(match?.[2]||0),length=Math.min(Number(match?.[1]),196608);
    if(!match||!length||!Number.isSafeInteger(start+length))throw Error('无效的分片范围');
    range='bytes='+start+'-'+(start+length-1);
  }
  const method=key.match(/\bMETHOD=([^,\s]+)/i)?.[1];
  if(!method||method==='NONE')return {path,range};
  const format=key.match(/\bKEYFORMAT="([^"]+)"/i)?.[1];
  const uri=key.match(/\bURI="([^"]+)"/)?.[1];
  const hex=key.match(/\bIV=0x([a-f0-9]{1,32})(?:,|$)/i)?.[1];
  // Only regular, identity-key HLS as supplied to the player. Leave other
  // schemes to the device. Never request a license or return key material.
  if(method!=='AES-128'||!uri||format&&format!=='identity'||!hex&&(!!init||/\bIV=/i.test(key))){
    return {path,range,unsupported:true};
  }
  const iv=Buffer.from((hex||sequence.toString(16)).padStart(32,'0'),'hex');
  return {path,range,cipher:{uri,iv}};
}
