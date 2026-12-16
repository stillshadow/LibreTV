// Only used by the local Worker tests. A real network call is a test failure.
import app from '../.open-next/worker.js';
import {createCipheriv} from 'node:crypto';
const sample=new Uint8Array([0x1a,0x45,0xdf,0xa3,0x80,0xe0,0x88,0xb0,0x82,0x0f,0,0xba,0x82,0x06,0xb2]);
const playlist=text=>new Response('#EXTM3U\n'+text+'\n',{headers:{'Content-Type':'application/vnd.apple.mpegurl'}});
let testJwk,seed;
globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url||input.href);
  const h=new Headers(init?.headers||input.headers);
  if(url.href==='https://token.actions.githubusercontent.com/.well-known/jwks')return Response.json({keys:[testJwk]});
  if(url.href==='https://api.deepseek.com/chat/completions'){
    // Exercise workerd's real Request validation even though the response is stubbed.
    const request=new Request(input,init);
    if(request.redirect!=='manual')throw Error('Unsafe AI redirect mode');
    const body=await request.json();
    const data=JSON.parse(body.messages[1].content);
    if(h.get('authorization')!=='Bearer sk-'+'z'.repeat(32)||h.has('cookie')||body.model!=='deepseek-flash'||
      body.response_format?.type!=='json_object'||body.thinking?.type!=='disabled'||
      Object.keys(data).sort().join(',')!=='genres,movies'||!data.movies.every(
        m=>Object.keys(m).sort().join(',')==='genres,title,year')||
      JSON.stringify(body).includes('catalog-secret')||JSON.stringify(body).includes('example.com'))throw Error('Unexpected AI data');
    const id=data.movies.findIndex(m=>m.title==='家庭样片');
    if(id<0)return Response.json({error:'fixture only'},{status:429});
    const content=JSON.stringify({picks:[{id,reason:'一段适合全家一起看的动画。'}]});
    return Response.json({choices:[{finish_reason:'stop',message:{content}}]});
  }
  if(url.hostname!=='example.com'||h.has('Cookie')||h.has('authorization'))throw Error('Unexpected upstream');
  if(url.pathname==='/subscription')return Response.json({sources:[{name:'第二接口',url:'https://example.com/second'}]});
  if(url.pathname==='/vod'||url.pathname==='/second'){
    if(url.pathname==='/vod'&&url.searchParams.get('secret')!=='catalog-secret')return new Response(null,{status:403});
    if(url.searchParams.get('ac')==='list'&&!url.searchParams.has('wd'))
      return Response.json({class:[{type_id:11,type_name:'动画片'},{type_id:19,type_name:'科幻片'}]});
    if(url.searchParams.get('wd')==='加勒比海盗')
      return Response.json({list:[{vod_id:'921',vod_name:'加勒比海盗 测试',type_name:'动作片',vod_pic:'https://example.com/sea.png'}]});
    if(url.searchParams.get('t')==='19')
      return Response.json({list:[{vod_id:'321',vod_name:'银河奇旅',type_name:'科幻片',vod_pic:'https://example.com/space.png'}]});
    return Response.json({list:[{vod_id:'123',vod_name:'家庭样片',vod_year:'2026',type_name:'动画',
      vod_pic:'https://example.com/poster.png',
      vod_play_from:'网页$$$自适应$$$高清$$$重复',
      vod_play_url:'正片$https://example.com/share/page$$$第01集$https://example.com/main.m3u8?key=secret#第02集$https://example.com/encrypted.m3u8$$$第1集$https://example.com/movie.webm$$$第1集$https://example.com/movie.webm'}]});
  }
  if(url.pathname==='/encrypted.m3u8')return playlist('#EXT-X-MEDIA-SEQUENCE:258\n#EXT-X-KEY:METHOD=AES-128,URI="identity"\n#EXTINF:10,\nsegment.ts\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:10,\npart.ts\n#EXT-X-ENDLIST');
  if(url.pathname==='/identity')return new Response(new Uint8Array(16).fill(25));
  if(url.pathname==='/segment.ts'){
    const iv=new Uint8Array(16);iv[14]=1;iv[15]=2;
    const cipher=createCipheriv('aes-128-cbc',new Uint8Array(16).fill(25),iv);
    return new Response(Buffer.concat([cipher.update(sample),cipher.final()]));
  }
  if(url.pathname==='/main.m3u8')return playlist('#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x1714\nhd.m3u8');
  if(url.pathname==='/hd.m3u8')return playlist('#EXT-X-MAP:URI="init.webm"\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\npart.ts\n#EXT-X-ENDLIST');
  if(url.pathname==='/poster.png')return new Response(sample,{headers:{'Content-Type':'image/png'}});
  if(url.pathname.endsWith('.webm')||url.pathname==='/part.ts'){
    if(h.get('range')==='bytes=1-3')return new Response(sample.slice(1,4),{status:206,headers:{'Content-Range':'bytes 1-3/15','Content-Type':'video/webm'}});
    return new Response(sample,{headers:{'Content-Type':'video/webm'}});
  }
  throw Error('Unrecognised fixture');
};
export default {async fetch(req,env,ctx){
  // Model a pre-username database, including two people who used the same nickname.
  if(env.TEST_JWK){
    seed??=env.HISTORY_DB.batch([
      env.HISTORY_DB.prepare('CREATE TABLE IF NOT EXISTS yingge_members (id TEXT PRIMARY KEY,proof TEXT UNIQUE NOT NULL,name TEXT NOT NULL)'),
      ...['原昵称','重名','重名'].map((name,i)=>env.HISTORY_DB.prepare('INSERT OR IGNORE INTO yingge_members(id,proof,name) VALUES(?,?,?)')
        .bind(String(i+1).repeat(32),String(i+1).repeat(64),name))
    ]);
    await seed;
  }
  // Only admin paths need the production HTTPS origin for their signed payloads.
  if(new URL(req.url).pathname.startsWith('/api/owner')){
    testJwk=JSON.parse(env.TEST_JWK);
    req=new Request(req.url.replace(/^http:/,'https:'),req);
  }
  return app.fetch(req,env,ctx);
}};
