import {expect,it,vi,afterEach,beforeEach} from 'vitest';
import {rewritePlaylist,segment,playlist} from './pan-quality';

const base=new URL('https://pan.baidu.com/rest/2.0/xpan/file?access_token=secret');
const session={account:{id:'a'.repeat(64),name:'test',paths:['/lib'],membership:0},token:'example',expires:Date.now()+3600000};
const manifest=(url='https://media.baidupcs.com/clip.ts?credential=secret')=>[
  '#EXTM3U','#EXT-X-VERSION:3','#EXT-X-TARGETDURATION:10','#EXTINF:6.1,private description',url,'#EXT-X-ENDLIST'
].join('\n');
const req=new Request('https://example.test/api/pan/playlist');
beforeEach(()=>vi.stubEnv('PROXY_SECRET','test'));
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
it('requests an actual quality and hides all upstream addresses and credentials from the playlist',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(new Response(manifest())).mockResolvedValueOnce(new Response('media',{headers:{'Content-Type':'video/MP2T'}}));
  vi.stubGlobal('fetch',fetcher);
  const response=await playlist(req,session,'12','/lib/sample.mp4','720');
  expect(fetcher.mock.calls[0][0].searchParams.get('type')).toBe('M3U8_AUTO_720');
  const text=await response.text();
  expect(text).not.toMatch(/credential|secret|example|private description|baidupcs/);
  const path=text.split('\n').find(line=>line.startsWith('/api/'))!;
  const part=new URL(path,req.url).searchParams.get('part')!;
  await expect(segment(req,{...session,token:'different'},'12',part)).rejects.toThrow();
  await expect(segment(req,session,'13',part)).rejects.toThrow();
  await expect(segment(req,{...session,account:{...session.account,paths:[]}},'12',part)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(await (await segment(req,session,'12',part)).text()).toBe('media');
});
it('rejects unknown qualities, unsafe hosts, incomplete playlists, keys, redirects and HTML',async()=>{
  for(const line of ['http://pcs.baidu.com/segment','https://pan.baidu.com.invalid/test','https://user@pcs.baidu.com/video',
    '#EXT-X-KEY:METHOD=AES-128,URI="https://a.invalid/key"','data:audio/mp3','file:///disk']){
    expect(()=>rewritePlaylist(manifest(line),base,session,'12')).toThrow();
  }
  expect(()=>rewritePlaylist(manifest().replace('#EXT-X-ENDLIST',''),base,session,'12')).toThrow();
  const fetcher=vi.fn().mockResolvedValueOnce(new Response('',{status:302,headers:{location:'https://other.example'}}))
    .mockResolvedValueOnce(Response.json({errno:1}));
  vi.stubGlobal('fetch',fetcher);
  for(const mode of ['auto','1080','480'])await expect(playlist(req,session,'12','/lib/sample.mp4',mode)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
