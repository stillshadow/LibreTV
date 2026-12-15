import {siteSession} from '@/lib/screen-member';
import {openTicket,mediaResponse} from '@/lib/screen-network';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:Request){
  if(req.headers.get('sec-fetch-site')==='cross-site')return new Response(null,{status:403});
  const session=await siteSession(req).catch(()=>'');
  if(!session)return new Response(null,{status:401});
  let ticket;
  try{ticket=openTicket(session,new URL(req.url).searchParams.get('t')||'')}
  catch{return new Response(null,{status:403})}
  try{return await mediaResponse(req,session,ticket)}
  catch{return new Response(null,{status:502})}
}
