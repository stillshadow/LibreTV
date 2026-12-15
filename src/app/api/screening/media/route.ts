import {getCloudflareContext} from '@opennextjs/cloudflare';
import {initialProgramme} from '@/lib/screening';
import {mediaRange,sliceStream} from '@/lib/screening-range';

export const dynamic='force-dynamic';
export const runtime='nodejs';
type Assets={fetch:(req:Request)=>Promise<Response>};

export async function GET(request:Request){
  const url=new URL(request.url),id=url.searchParams.get('id');
  const film=initialProgramme.films.find(row=>row.id===id);
  if(!film)return new Response(null,{status:404});
  const {env}=await getCloudflareContext({async:true});
  const assets=(env as unknown as {ASSETS:Assets}).ASSETS;
  const source=await assets.fetch(new Request(new URL('/screening/'+film.id+'.mp4',url.origin)));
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
  const body=head?null:whole?source.body:sliceStream(source.body,part.start,part.end);
  return new Response(body,{headers,status:range?206:200});
}
export const HEAD=GET;
