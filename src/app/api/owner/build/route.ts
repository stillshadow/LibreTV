import {registerRelease} from '@/lib/screen-build';
import {json} from '@/lib/screen-member';
export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(req:Request){
  const auth=req.headers.get('authorization')||'';
  if(req.headers.has('cookie')||req.headers.has('origin')||new URL(req.url).origin!=='https://tv.stillshadow.com'||
     !auth.startsWith('Bearer ')||auth.length>12000)return json({ok:false},403);
  const fingerprint=req.headers.get('x-yingge-build')||'';
  try{
    if(await registerRelease(auth.slice(7),fingerprint))return json({ok:true});
    return json({ok:false},403);
  }catch{return json({ok:false},503)}
}
