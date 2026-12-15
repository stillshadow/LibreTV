// Only used by the local Worker tests. A real network call is a test failure.
import app from '../.open-next/worker.js';
import {createCipheriv} from 'node:crypto';
const sample=new Uint8Array([0x1a,0x45,0xdf,0xa3,0x80,0xe0,0x88,0xb0,0x82,0x0f,0,0xba,0x82,0x06,0xb2]);
const playlist=text=>new Response('#EXTM3U\n'+text+'\n',{headers:{'Content-Type':'application/vnd.apple.mpegurl'}});
globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url||input.href);
  const h=new Headers(init?.headers||input.headers);
  if(url.hostname!=='example.com'||h.has('Cookie')||h.has('authorization'))throw Error('Unexpected upstream');
  if(url.pathname==='/subscription')return Response.json({sources:[{name:'第二接口',url:'https://example.com/second'}]});
  if(url.pathname==='/vod'||url.pathname==='/second'){
    if(url.pathname==='/vod'&&url.searchParams.get('secret')!=='catalog-secret')return new Response(null,{status:403});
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
export default app;
