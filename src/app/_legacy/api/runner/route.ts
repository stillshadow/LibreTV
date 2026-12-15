import { runner } from '@/lib/pan-transfer';
import { json } from '@/lib/pan-server';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:Request){
  const denied=()=>json({error:'尚未配对'},403);
  const token=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!token||req.headers.has('origin')||req.headers.has('cookie')||
    req.headers.get('content-type')!=='application/json'||Number(req.headers.get('content-length'))>64000)return denied();
  try{
    const raw=await req.text();
    if(raw.length>64000)return denied();
    const data=await runner(token,JSON.parse(raw));
    return data?json(data):denied();
  }catch{return json({error:'转存服务暂不可用'},503)}
}
