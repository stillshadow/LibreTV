import { fetchWithSafeRedirects } from './fetch-utils';
import { isValidProxyUrl } from './ssrf';
import { wrap, unwrap } from './pan-seal';
import { decryptAes128CbcPrefix, parseMp4VideoResolution, parseTsVideoResolution,type MediaDetails } from './codec-parse';
import { hlsPrefix } from './screen-hls';
import { type Picture, type Sample } from './screen';

export const mediaURL=(value:string,base?:string)=>{
  try{
    if(!value||value.length>4096||/[\x00-\x1f]/.test(value))return '';
    const u=new URL(value,base);
    if(!isValidProxyUrl(u.href)||u.username||u.password||u.href.length>4096||u.hostname.endsWith('.local')||
       u.hostname===new URL(process.env.YINGGE_OWNER_ORIGIN||'https://tv.stillshadow.com').hostname)return '';
    u.hash='';return u.href;
  }catch{return ''}
};
type Purpose='stream'|'poster'|'part'|'manifest';
type Permit={url:string;kind:Purpose;until:number};
export function issue(session:string,url:string,kind:Purpose='stream',until=Date.now()+12*3600000){
  const safe=mediaURL(url);
  if(!safe)throw Error('无效媒体地址');
  return wrap('screen-media:'+session,{url:safe,kind,until});
}
export function openTicket(session:string,ticket:string){
  if(!ticket||ticket.length>9000)throw Error('无效凭证');
  const data=unwrap<Permit>('screen-media:'+session,ticket);
  if(!data||!(data.until>Date.now())||!mediaURL(data.url))throw Error('播放凭证已过期');
  return data;
}
export async function readBytes(response:Response,max:number,truncate=false){
  if(!response.ok||!response.body)throw Error('上游未响应');
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];
  let length=0;
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if(length+value.length>max&&!truncate)throw Error('内容过大');
      const chunk=value.subarray(0,max-length);
      chunks.push(chunk);length+=chunk.length;
      if(length===max&&truncate)break;
    }
  }finally{void reader.cancel().catch(()=>{})}
  const out=new Uint8Array(length);
  let offset=0;for(const chunk of chunks){out.set(chunk,offset);offset+=chunk.length}
  return out;
}
export const textBody=async(res:Response,cap=2*1024*1024)=>new TextDecoder().decode(await readBytes(res,cap));
export function upstream(url:string,signal:AbortSignal,range?:string){
  const safe=mediaURL(url);
  if(!safe)throw Error('无效地址');
  return fetchWithSafeRedirects(safe,{
    signal,cache:'no-store',headers:{'Accept':'*/*','User-Agent':'YingGe/'+(process.env.APP_VERSION||'dev')+' (+https://tv.stillshadow.com/)',
      ...(range?{Range:range}:{})}
  },{headerTimeoutMs:9000});
}
export function isManifest(url:string,res:Response){
  return /\.m3u8?(?:$|\?)/i.test(url)||/mpegurl/i.test(res.headers.get('content-type')||'');
}
function playlist(text:string){
  if(!/^#EXTM3U(?:\s|$)/.test(text.trimStart()))throw Error('非播放列表');
  const lines=text.split(/\r?\n/);
  if(lines.length>36000)throw Error('播放列表过大');
  return lines;
}
export function variantInfo(text:string,base:string){
  const variants:{url:string;bitrate?:number;codec?:string;declared?:Picture}[]=[];
  let pending='';
  for(const raw of playlist(text)){
    const line=raw.trim();
    if(line.startsWith('#EXT-X-STREAM-INF:'))pending=line;
    if(!pending||!line||line.startsWith('#'))continue;
    const size=pending.match(/RESOLUTION=(\d+)x(\d+)/i),url=mediaURL(line,base);
    const width=Number(size?.[1]),height=Number(size?.[2]);
    const declared=width>=64&&height>=64&&width<=16384&&height<=16384?{width,height}:undefined;
    const bitrate=Number(pending.match(/AVERAGE-BANDWIDTH=(\d+)/)?.[1]||pending.match(/BANDWIDTH=(\d+)/)?.[1])||undefined;
    const codec=pending.match(/CODECS="([^"]+)"/)?.[1]?.slice(0,100);
    if(url)variants.push({url,declared,bitrate,codec});
    pending='';
  }
  const pixels=(p?:Picture)=>p?p.width*p.height:0;
  return variants.sort((a,b)=>pixels(b.declared)-pixels(a.declared)||(b.bitrate||0)-(a.bitrate||0));
}

// Minimal EBML reader for the video TrackEntry. Dimensions are read from the
// PixelWidth / PixelHeight fields, never inferred from the file name or bitrate.
export function webmSize(b:Uint8Array,details?:MediaDetails):Picture|undefined {
  if(b[0]!==26||b[1]!==69||b[2]!==223||b[3]!==163)return;
  let offset=0;
  const read=(id=false)=>{
    const byte=b[offset++];if(!byte)throw Error();
    const n=Math.clz32(byte)-23;
    let value=id?byte:byte&(255>>n);
    for(let i=1;i<n;i++)value=value*256+b[offset++];
    return value;
  };
  try{
    const scan=(limit:number,depth:number,parent=0):Picture|undefined=>{
      let width=0,height=0,scale=1000000,ticks=0;
      let format:MediaDetails['format'],picture:Picture|undefined;
      while(offset<limit&&depth<=6){
        const id=read(true),size=read(),end=Math.min(limit,offset+size);
        if([0x18538067,0x1549a966,0x1654ae6b,0xae,0xe0].includes(id)){
          const result=scan(end,depth+1,id);
          if(result){
            if(parent===0xae)picture=result;
            else return result;
          }
        }else if(details&&parent===0x1549a966&&id===0x2ad7b1&&size<=6){
          scale=0;
          while(offset<end)scale=scale*256+b[offset++];
        }else if(details&&parent===0x1549a966&&id===0x4489&&(size===4||size===8)&&end-offset===size){
          const view=new DataView(b.buffer,b.byteOffset+offset,size);
          ticks=size===4?view.getFloat32(0):view.getFloat64(0);
        }else if(details&&parent===0xae&&id===0x86&&size<=32){
          const codec=new TextDecoder().decode(b.subarray(offset,end));
          format=({V_VP8:'VP8',V_VP9:'VP9',V_AV1:'AV1','V_MPEG4/ISO/AVC':'H.264','V_MPEGH/ISO/HEVC':'HEVC'} as Record<string,MediaDetails['format']>)[codec];
        }else if(parent===0xe0&&(id===0xb0||id===0xba)&&size<=4&&size===end-offset){
          let value=0;while(offset<end)value=value*256+b[offset++];
          if(id===0xb0)width=value;else height=value;
          if(width&&height&&width<=16384&&height<=16384)return {width,height};
        }
        offset=end;
      }
      if(details&&ticks&&scale){
        const duration=ticks*scale/1e9;
        if(duration>0&&duration<=604800)details.duration=duration;
      }
      if(picture&&details&&format)details.format=format;
      return picture;
    };
    return scan(b.length,0);
  }catch{return}
}
export function inspectBytes(b:Uint8Array,details?:MediaDetails){
  try{return webmSize(b,details)||parseMp4VideoResolution(b,details)||parseTsVideoResolution(b,details)}catch{return}
}
export function averageBitrate(res:Response,seconds?:number){
  if(!seconds||!Number.isFinite(seconds)||seconds<=0||res.headers.get('content-encoding'))return;
  const total=res.status===206?res.headers.get('content-range')?.match(/^bytes \d+-\d+\/(\d+)$/i)?.[1]:
      res.status===200?res.headers.get('content-length'):null;
  if(!total||!Number.isSafeInteger(Number(total)))return;
  const rate=Math.round(Number(total)*8/seconds);
  if(rate>=1000&&rate<=2e9)return rate;
}
// On non-faststart MP4s the media payload precedes moov. Skip mdat with a
// second bounded Range request instead of downloading the entire feature.
export function afterMdat(bytes:Uint8Array){
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<16||data.getUint32(4)!==0x66747970)return;
  for(let i=0;i+8<=data.byteLength;){
    let n=data.getUint32(i);
    const header=n===1?16:8;
    if(i+header>data.byteLength)return;
    if(header===16)n=Number(data.getBigUint64(i+8));
    if(n<header||!Number.isSafeInteger(i+n))return;
    if(data.getUint32(i+4)===0x6d646174&&i+n>=bytes.length)return i+n;
    i+=n;
  }
}
export async function measure(url:string,signal:AbortSignal):Promise<Sample>{
  const start=Date.now();
  const result:Sample={};
  const problem=(reason:NonNullable<Sample['problem']>)=>({...result,latency:Date.now()-start,failed:true,problem:reason});
  try{
    let next=url,part:ReturnType<typeof hlsPrefix>|undefined;
    for(let hop=0;hop<5;hop++){
      const isFile=/\.(?:mov|mp4|webm|m4v|mkv)(?:\?|$)/i.test(next);
      const range=part?part.range:isFile?'bytes=0-196607':undefined;
      let response=await upstream(next,signal,range);
      if(response.res.status===416&&isFile&&!part){
        void response.res.body?.cancel();
        response=await upstream(next,signal);
      }
      const {res,finalUrl}=response;
      if(!res.ok){
        void res.body?.cancel();
        return problem(res.status===403||res.status===401?'denied':res.status===429?'limited':
          res.status===404||res.status===410?'missing':res.status===416?'range':'server');
      }
      if(/text\/html|application\/json/i.test(res.headers.get('content-type')||'')){
        void res.body?.cancel();
        return problem('format');
      }
      if(!part&&(result.hls||isManifest(finalUrl,res)||isManifest(next,res))){
        result.hls=true;
        const text=await textBody(res);
        if(!text.trimStart().startsWith('#EXTM3U'))return problem('format');
        const variant=variantInfo(text,finalUrl)[0];
        if(variant){
          Object.assign(result,{declared:variant.declared,bitrate:variant.bitrate,codec:variant.codec});
          next=variant.url;continue;
        }
        part=hlsPrefix(playlist(text));
        if(part.unsupported)return {...result,latency:Date.now()-start,problem:'unsupported'};
        if(part.cipher)part.cipher.uri=mediaURL(part.cipher.uri,finalUrl);
        next=mediaURL(part.path,finalUrl);if(!next)return problem('format');
        continue;
      }
      const arrival=Date.now();
      if(part?.range&&!part.range.startsWith('bytes=0-')&&res.status!==206){
        void res.body?.cancel();return problem('range');
      }
      let bytes=await readBytes(res,196608,true);
      const elapsed=Date.now()-arrival;
      if(!bytes.length)return problem('format');
      result.latency=arrival-start;
      result.sampled=true;
      if(bytes.length>=65536&&elapsed>=15)result.speed=Math.floor(bytes.length*8000/elapsed);
      if(part?.cipher){
        const {uri,iv}=part.cipher;
        if(!uri)return problem('unsupported');
        const key=await readBytes((await upstream(uri,signal)).res,16);
        if(key.length!==16)return problem('format');
        try{bytes=new Uint8Array(decryptAes128CbcPrefix(bytes,key,iv))}finally{key.fill(0)}
        result.latency=Date.now()-start;
      }
      const details:MediaDetails={};
      let size=inspectBytes(bytes,details);
      const moov=!part&&!size&&res.status===206?afterMdat(bytes):undefined;
      if(moov){
        const suffix=await upstream(finalUrl,signal,'bytes='+moov+'-'+(moov+262143));
        if(suffix.res.status===206)size=inspectBytes(await readBytes(suffix.res,262144,true),details);
        else void suffix.res.body?.cancel();
      }
      if(size&&size.width>=64&&size.height>=64&&size.width<=16384&&size.height<=16384){
        Object.assign(result,size,{measured:true});
        if(details.format)result.format=details.format;
        if(!part&&!result.hls){
          const average=averageBitrate(res,details.duration);
          if(average)result.bitrate=average;
        }
      }
      else result.problem='unsupported';
      return result;
    }
  }catch{
    // A timed-out or protected sample is inconclusive. Do not permanently
    // discard the line; the actual player's decoded dimensions take precedence.
    return problem(signal.aborted?'timeout':'network');
  }
  return problem('format');
}

export function rewrite(text:string,base:string,session:string,until:number){
  let variant=false;
  function link(raw:string,master:boolean){
    const u=mediaURL(raw,base);
    if(!u)throw Error('无效分片');
    return '/api/media?t='+issue(session,u,master||/\.m3u8(?:\?|$)/i.test(u)?'manifest':'part',until);
  }
  return playlist(text).map(row=>{
    const line=row.trim();
    if(!line)return '';
    if(line.startsWith('#')){
      if(line.startsWith('#EXT-X-STREAM-INF:'))variant=true;
      const nested=/^#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF|RENDITION-REPORT):/.test(line);
      if(/^#EXT-X-(?:CONTENT-STEERING|SESSION-DATA|DEFINE):/.test(line))return '';
      return line.replace(/\bURI="([^"]+)"/g,(_,uri)=>'URI="'+link(uri,nested)+'"');
    }
    const out=link(line,variant);variant=false;return out;
  }).join('\n');
}
export async function mediaResponse(req:Request,session:string,permit:Permit){
  const {url,kind,until}=permit;
  const range=req.headers.get('range');
  if(range&&!/^bytes=(?:\d{1,16}-\d{0,16}|-\d{1,16})$/.test(range))return new Response(null,{status:416});
  const headers=new Headers({'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store',
    'Content-Security-Policy':"default-src 'none'; sandbox",'Cross-Origin-Resource-Policy':'same-origin'});
  const {res,finalUrl}=await upstream(url,req.signal,range||undefined);
  const type=(res.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  if(!res.ok)return new Response(null,{status:res.status===416?416:502});
  if(kind==='poster'){
    if(!/^image\/(?:jpeg|png|webp|avif|gif)$/.test(type))return new Response(null,{status:415});
    headers.set('Content-Type',type);headers.set('Cache-Control','private, max-age=900');
    return new Response((await readBytes(res,6*1024*1024)).buffer,{headers});
  }
  if(kind==='manifest'||kind==='stream'&&(isManifest(url,res)||isManifest(finalUrl,res))){
    headers.set('Content-Type','application/vnd.apple.mpegurl');
    return new Response(rewrite(await textBody(res,4*1024*1024),finalUrl,session,until),{headers});
  }
  if(/html|javascript|svg|xml|json/i.test(type))return new Response(null,{status:415});
  const fallback=/\.webm\b/i.test(finalUrl)?'video/webm':kind==='stream'?'video/mp4':'application/octet-stream';
  headers.set('Content-Type',/^(?:video|audio)\/[a-z0-9.+-]+$|^text\/vtt$/.test(type)?type:fallback);
  for(const k of ['content-range','content-length','accept-ranges']){
    const v=res.headers.get(k);if(v)headers.set(k,v);
  }
  return new Response(res.body,{status:res.status,headers});
}
