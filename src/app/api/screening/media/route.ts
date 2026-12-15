import {getCloudflareContext} from '@opennextjs/cloudflare';
import {initialProgramme} from '@/lib/screening';
import {mediaRange,sliceStream} from '@/lib/screening-range';

export const dynamic='force-dynamic';
export const runtime='nodejs';
type Assets={fetch:(req:Request)=>Promise<Response>};

// Let the edge serve byte offsets natively. Walking a 20 MiB response in JS
// for every seek can exhaust the request's CPU budget before the first frame.
// This cache is only for the two immutable, built-in films.
async function rangedAsset(source:Response,url:URL,id:string,size:number,start:number,end:number){
  const cache=(globalThis as typeof globalThis & {caches?:{default?:Cache}}).caches?.default;
  if(!cache||!source.body||start<262144)return;
  const version=source.headers.get('etag')||process.env.APP_VERSION||'1';
  const key=new URL('/.screening-cache/'+id+'-'+size+'.mp4',url.origin);
  key.searchParams.set('v',version);
  const partial=new Request(key,{headers:{Range:'bytes='+start+'-'+end}});
  const match=async()=>{
    const hit=await cache.match(partial);
    if(hit?.status===206&&hit.body&&hit.headers.get('content-range')==='bytes '+start+'-'+end+'/'+size&&
      hit.headers.get('content-type')?.startsWith('video/mp4'))return hit;
    await hit?.body?.cancel();
  };
  try{
    const hit=await match();
    if(hit){await source.body.cancel().catch(()=>{});return hit}
    await cache.put(new Request(key),new Response(source.body,{headers:{
      'Content-Type':'video/mp4','Content-Length':String(size),'Cache-Control':'public, max-age=86400, no-transform'
    }}));
    return await match();
  }catch{/* A disabled or evicted edge cache must not break the origin route. */}
}

export async function GET(request:Request){
  const url=new URL(request.url),id=url.searchParams.get('id');
  const film=initialProgramme.films.find(row=>row.id===id);
  if(!film)return new Response(null,{status:404});
  const {env}=await getCloudflareContext({async:true});
  const assets=(env as unknown as {ASSETS:Assets}).ASSETS;
  const read=()=>assets.fetch(new Request(new URL('/screening/'+film.id+'.mp4',url.origin)));
  const source=await read();
  const size=Number(source.headers.get('content-length')??JSON.parse(process.env.SCREENING_BYTES||'{}')[film.id]);
  if(!source.ok||!source.body||!Number.isSafeInteger(size)||size<1||!source.headers.get('content-type')?.startsWith('video/mp4')){
    await source.body?.cancel();return new Response(null,{status:502});
  }
  const headers=new Headers({'Content-Type':'video/mp4','X-Content-Type-Options':'nosniff',
    'Accept-Ranges':'bytes','Cache-Control':'public, max-age=86400, no-transform'});
  const range=request.headers.get('range');
  const part=range===null?{start:0,end:size-1}:mediaRange(range,size);
  if(!part){
    await source.body.cancel();headers.set('Content-Range','bytes */'+size);
    return new Response(null,{headers,status:416});
  }
  headers.set('Content-Length',String(part.end-part.start+1));
  if(range)headers.set('Content-Range','bytes '+part.start+'-'+part.end+'/'+size);
  const head=request.method==='HEAD';
  if(head)await source.body.cancel();
  // Chromium opens most streams with bytes=0-. Pass the immutable body
  // straight through in that case instead of copying every chunk into JS.
  const whole=part.start===0&&part.end===size-1;
  if(head||whole)return new Response(head?null:source.body,{headers,status:range?206:200});
  const cached=await rangedAsset(source,url,film.id,size,part.start,part.end);
  if(cached)return new Response(cached.body,{headers,status:206});
  const fresh=source.bodyUsed||source.body.locked?await read():source;
  if(!fresh.ok||!fresh.body||!fresh.headers.get('content-type')?.startsWith('video/mp4')){
    await fresh.body?.cancel();return new Response(null,{status:502});
  }
  return new Response(sliceStream(fresh.body,part.start,part.end),{headers,status:206});
}
export const HEAD=GET;
