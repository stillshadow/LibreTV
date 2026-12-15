// Local-only Worker test entry. Not referenced by wrangler.jsonc or the site.
// All external services are synthetic and no request is forwarded to a provider.
import app from '../.open-next/worker.js';
const root='/apps/bdpan/池边影的影视小站';
const video={fs_id:'9007199254740998',isdir:0,size:12,dlink:'https://pcs.baidu.com/video'};
let destination='';
const listing=(...list)=>Response.json({errno:0,list});
globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url||input.href),p=url.searchParams;
  if(url.href==='https://api.deepseek.com/chat/completions'){
    const payload=JSON.parse(init.body);
    if(payload.model!=='deepseek-flash'||payload.thinking?.type!=='disabled'||/dB12|pan\.baidu|900719|choice|permit|sk-/.test(init.body))
      throw Error('Unexpected prompt data');
    const data=JSON.parse(payload.messages[1].content);
    const reply=data.files?{main:0,extras:[1],movies:[0]}:{order:[0,1],light:1,aliases:['家庭样片']};
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(reply)}}]});
  }
  if(url.hostname==='apiok.us'&&p.get('apikey')==='fixture'){
    if(url.pathname.endsWith('/search'))return Response.json({code:0,result:{items:[
      {title:'家庭试播',platform:'baidu',shareUrl:'https://pan.baidu.com/s/1fixture',sharePwd:'dB12'},
      {title:'家庭试播 1080p',platform:'baidu',shareUrl:'https://pan.baidu.com/s/1fixture2',sharePwd:'dB12'}]}});
    if(url.pathname.endsWith('/validate'))return Response.json({code:0,result:{valid:true,status:'valid'}});
  }
  if(url.hostname==='pan.baidu.com'&&p.has('access_token')){
    const dir=p.get('dir');
    if(p.get('method')==='list'&&dir===root)return listing();
    if(p.get('method')==='filemetas'&&p.get('fsids')==='[9007199254740995]')
      return listing({fs_id:'9007199254740995',path:root,isdir:1});
    if(p.get('method')==='list'&&dir?.startsWith(root+'/访客点播/影阁-')){
      destination=dir+'/测试.mp4';
      return listing({...video,path:destination});
    }
    if(p.get('method')==='filemetas'&&p.get('fsids')==='['+video.fs_id+']'&&destination)
      return listing({...video,path:destination});
    if(p.get('method')==='streaming'&&p.get('path')===destination)
      return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXTINF:3,\nhttps://pcs.baidu.com/part\n#EXT-X-ENDLIST\n');
  }
  if(url.hostname==='pcs.baidu.com'&&url.pathname==='/part')return new Response(new Uint8Array(188),{headers:{'content-type':'video/mp2t'}});
  if(url.hostname==='pcs.baidu.com'&&url.pathname==='/video'&&p.has('access_token')){
    const headers=new Headers(init?.headers||input.headers);
    if(headers.get('Range')==='bytes=1-2')return new Response(new Uint8Array([5,7]),{
      status:206,headers:{'content-range':'bytes 1-2/12','content-type':'video/mp4'}});
  }
  throw Error('Unexpected external request during isolated test');
};
export default app;
