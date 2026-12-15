import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {active,fromLegacy,adminSources,publicSources,type Source} from './screen-catalog';
import {extractLines,parseFilms} from './screen-search';
import {afterMdat,averageBitrate,issue,mediaURL,openTicket,rewrite,variantInfo,webmSize} from './screen-network';
import {badge,cleanTitle,episodeKey,filmKey,groupFilms,optionsFor,score,tier,type Option} from './screen';
import {validateEntry} from './screen-member';
import {subKeyPrefix} from './source-key';
import {hlsPrefix} from './screen-hls';
import {rankProviders} from './screen-audit';
import {distribute,defaults} from './screen';
import {movies,openFilmLines} from './screen-open';

beforeEach(()=>{vi.stubEnv('PROXY_SECRET','test-only');vi.stubEnv('DEFAULT_SOURCES','');vi.stubEnv('DEFAULT_SUBSCRIPTIONS','')});
afterEach(()=>vi.unstubAllEnvs());
const source:Source={name:'主源',id:'cms',url:'https://example.com/api?token=private',kind:'cms',enabled:true};
const url='https://example.com/media/movie.m3u8';
const line='第01集$https://example.com/media/1.m3u8#第03集$https://example.com/media/3.m3u8';
const label={title:'测试 第一季',type:'剧集',year:'2023',id:'23',source:'cms'};
const film={...label,key:filmKey(label.title,label.year,label.type)};
describe('multi-source matching',()=>{
  it('keeps alternate playable groups, even after a web redirect and a duplicate',()=>{
    const raw=['正片$https://example.com/share/1',line,line,'EP03$https://example.com/third.mp4?hello=$value'].join('$$$');
    const lines=extractLines(raw,'网页$$$普通$$$重复$$$高清',source,'s');
    expect(lines.map(l=>l.name)).toEqual(['普通','高清']);
    expect(optionsFor(lines,'ep3')).toHaveLength(2);
    expect(optionsFor(lines,'ep2')).toHaveLength(0);
    expect(optionsFor(lines,'ep1')).toHaveLength(1);
    expect(openTicket('s',lines[1].episodes[0].ticket).url).toContain('hello=$value');
    expect(JSON.stringify(lines)).not.toContain('example.com');
  });
  it('keeps editions and seasons separate while merging duplicate sources',()=>{
    const versions=[film,{...film,source:'b'},film,...['测试 第二季','测试 第一季 国语版','测试 第一季 剧场版'].map(title=>
      ({...film,title,key:filmKey(title,film.year,film.type)}))];
    const found=groupFilms(versions);
    expect(found).toHaveLength(4);
    expect(found[0].versions).toHaveLength(2);
    expect(filmKey(film.title,'2024',film.type)).not.toBe(film.key);
    expect(cleanTitle('测试【4K】')).toBe('测试');
    expect(cleanTitle('电影 2')).not.toBe(cleanTitle('电影'));
    expect(episodeKey('第 ００９ 话')).toBe('ep9');
    expect(episodeKey('预告 01')).not.toBe('ep1');
  });
  it('keeps API credentials, poster links and stream URLs server-side',()=>{
    const data={list:[{vod_id:23,vod_name:film.title,vod_year:2023,type_name:film.type,vod_pic:'/cover.jpg',vod_play_url:line}]};
    const results=parseFilms(data,source,'s');
    expect(results[0]).toMatchObject(film);
    expect(JSON.stringify(results)).not.toMatch(/example\.com|private|\.m3u8/);
    expect(parseFilms(data,source,'s','','24')).toEqual([]);
  });
  it('carries over source opt-outs, respects the disabled parent, never reuses private viewing state',()=>{
    const sub='https://example.com/feed';
    const key=subKeyPrefix(sub)+'_1';
    const rows=fromLegacy({subscriptions:[{url:sub,enabled:false}],selectedKeys:[key,'allowed'],customAPIs:[
      {key,url:'https://example.com/child',name:'子源'},
      {key:'hidden',url:'https://example.com/hidden',name:'禁用'},
      {key:'adult',url:'https://example.com/a',name:'成人',isAdult:true},
      {key:'allowed',name:'保留',url:source.url}
    ]});
    const c={revision:'1',rows};
    expect(active(c).map(s=>s.name)).toEqual(['保留','Blender 开放电影']);
    expect(JSON.stringify([publicSources(c),adminSources(c)])).not.toMatch(/private|example.com|成人/);
  });
});
describe('stream evidence and rendering',()=>{
  it('prefers recent verified sources without hiding any configured provider or persisting personal searches',()=>{
    const list=['plain','slow','old','hd','ultra'].map(id=>({id,name:id,kind:'cms' as const}));
    const now=Date.now();
    const empty={checked:3,measured:0,hd:0,qhd:0,uhd:0,at:now};
    const order=rankProviders(list,[
      {...empty,id:'old',measured:3,hd:3,qhd:3,uhd:3,at:now-8*86400000},
      {...empty,id:'slow'},{...empty,id:'hd',measured:2,hd:2},
      {...empty,id:'ultra',measured:3,hd:3,qhd:1,uhd:1}
    ],now);
    expect(order.map(s=>s.id)).toEqual(['ultra','hd','plain','old','slow']);
    const incoming=['slow','hd','hd','hd','hd','ultra'].map(source=>({...film,source}));
    expect(distribute(incoming,order).map(f=>f.source)).toEqual(['ultra','hd','hd','hd','slow','hd']);
  });
  it('uses the key and sequence for the sampled segment only, respecting a later rotation',()=>{
    const info=hlsPrefix(['#EXT-X-MEDIA-SEQUENCE:4294967297','#EXT-X-KEY:METHOD=AES-128,URI="identity"','a.ts',
      '#EXT-X-KEY:METHOD=NONE','b.ts']);
    expect(info.cipher?.uri).toEqual('identity');
    expect(info.cipher?.iv.toString('hex')).toEqual('00000000000000000000000100000001');
    expect(hlsPrefix(['#EXT-X-KEY:METHOD=AES-128,URI="k",IV=0x1','a.ts']).cipher?.iv[15]).toBe(1);
    expect(hlsPrefix(['#EXT-X-KEY:METHOD=SAMPLE-AES,URI="k"','a.ts']).unsupported).toBe(true);
    expect(hlsPrefix(['#EXT-X-KEY:METHOD=AES-128,KEYFORMAT="other",URI="k"','a.ts']).unsupported).toBe(true);
  });
  it('limits fMP4 initialization slices and rejects malformed offsets',()=>{
    expect(hlsPrefix(['#EXT-X-MAP:URI="a.mp4",BYTERANGE="32@15"','a.ts'])).toMatchObject({path:'a.mp4',range:'bytes=15-46'});
    expect(hlsPrefix(['#EXT-X-BYTERANGE:400000@32','a.ts']).range).toBe('bytes=32-196639');
    expect(()=>hlsPrefix(['#EXT-X-BYTERANGE:0@5','a.ts'])).toThrow();
    expect(()=>hlsPrefix(['#EXTM3U','#EXT-X-ENDLIST'])).toThrow();
  });
  it('maps the open films to playable alternatives without preassigning a resolution',()=>{
    expect(new Set(movies.map(m=>m.id)).size).toBe(movies.length);
    for(const movie of movies){
      const streams=openFilmLines(movie);
      expect(streams.some(row=>row[1].endsWith('.mp4'))).toBe(true);
      expect(streams.every(row=>!!mediaURL(row[1]))).toBe(true);
      expect(streams.some(row=>/4K|1080P|720P|2K/i.test(row[0]))).toBe(false);
    }
  });
  it('does not infer dimensions from bandwidth or names, preserves cinema crop',()=>{
    expect(variantInfo('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=20000000\n4k.m3u8',url)[0].declared).toBeUndefined();
    expect(tier({width:3840,height:1714})).toBe(2160);
    expect(tier({width:800,height:1920})).toBe(1080);
    expect(badge({width:2560,height:1440})).toBe('2K');
    expect(badge({width:3840,height:720})).not.toBe('4K');
    expect(badge({})).toBe('待检测');
    const top=variantInfo('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=1920x1080\nlow\n#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x1600\nhi',url)[0];
    expect(top.url).toBe('https://example.com/media/hi');
  });
  it('balances dimensions, actual measured speed, bitrate and playback failures',()=>{
    const [item]=optionsFor(extractLines(line,'main',source,'s'),'ep1');
    const hd:Option={...item,sample:{width:1920,height:1080,measured:true,latency:100,bitrate:8000000}};
    const slow:Option={...item,sample:{width:3840,height:2160,measured:true,latency:2300,bitrate:24000000,speed:5000000}};
    expect(score(slow,'quality')).toBeGreaterThan(score(hd,'quality'));
    expect(score(slow,'smooth')).toBeLessThan(score(hd,'smooth'));
    expect(score(slow,'auto')).toBeLessThan(score(hd,'auto'));
    expect(score({...slow,bad:true},'quality')).toBeLessThan(score(hd,'quality'));
    expect(score({...item,sample:{declared:{width:3840,height:2160}}},'auto')).toBeLessThan(score(hd,'auto'));
    expect(defaults.preference).toBe('quality');
    const listed={...item,sample:{declared:{width:3840,height:2160},bitrate:18000000,sampled:true}};
    expect(score(listed,'quality')).toBeLessThan(score(hd,'quality'));
  });
  it('rewrites variants, alternate audio, map and key URIs and binds all descendants to the same login and expiry',()=>{
    const until=Date.now()+60000;
    const text=rewrite('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="audio"\n#EXT-X-STREAM-INF:BANDWIDTH=3\nvideo\n#EXT-X-MAP:URI="init"\n#EXT-X-KEY:METHOD=AES-128,URI="key"\npart.ts',url,'one',until);
    const tickets=[...text.matchAll(/\/api\/media\?t=([a-zA-Z0-9_-]+)/g)].map(m=>m[1]);
    expect(tickets.map(t=>openTicket('one',t).kind)).toEqual(['manifest','manifest','part','part','part']);
    expect(tickets.every(t=>openTicket('one',t).until===until)).toBe(true);
    expect(()=>openTicket('two',tickets[0])).toThrow();
    expect(()=>openTicket('one',issue('one',url,'stream',Date.now()-1))).toThrow();
    expect(()=>openTicket('one',tickets[0].slice(1))).toThrow();
    expect(()=>rewrite('#EXTM3U\nhttp://127.0.0.1/test.ts',url,'one',until)).toThrow();
    for(const raw of ['file:///C:/test','https://user:p@example.com/','ftp://example.org','http://[::1]/','http://169.254.169.254/','data:video/mp4,abc'])expect(mediaURL(raw)).toBe('');
  });
  it('ignores malformed EBML and supports large MP4 media boxes',()=>{
    expect(webmSize(new Uint8Array([26,69,223,163,0]))).toBeUndefined();
    const b=Buffer.alloc(40);
    b.writeUInt32BE(24,0);b.write('ftyp',4);b.writeUInt32BE(1,24);b.write('mdat',28);b.writeBigUInt64BE(6000000000n,32);
    expect(afterMdat(b)).toBe(6000000024);
    b.writeBigUInt64BE(0n,32);
    expect(afterMdat(b)).toBeUndefined();
  });
  it('reads the actual WebM codec and dimensions even if CodecID follows the video entry',()=>{
    const details={};
    const buffer=Buffer.from([0x1a,0x45,0xdf,0xa3,0x80,
      0x15,0x49,0xa9,0x66,0x87,0x44,0x89,0x84,0x44,0x7a,0,0,
      0xae,0x91,0xe0,0x88,0xb0,0x82,10,0,0xba,0x82,5,160,0x86,0x85,...Buffer.from('V_VP9')]);
    expect(webmSize(buffer,details)).toEqual({width:2560,height:1440});
    expect(details).toEqual({format:'VP9',duration:1});
  });
  it('estimates the file average only with a known full byte count and duration',()=>{
    const part=new Response(null,{status:206,headers:{'content-length':'150000','content-range':'bytes 0-149999/1000000000'}});
    expect(averageBitrate(part,1000)).toBe(8000000);
    expect(averageBitrate(part)).toBeUndefined();
    expect(averageBitrate(new Response(null,{status:206,headers:{'content-length':'150000'}}),10)).toBeUndefined();
    expect(averageBitrate(new Response(null,{headers:{'content-length':'12500000'}}),100)).toBe(1000000);
  });
  it('normalizes viewing records and refuses cross-title or invalid progress',()=>{
    const key='play:'+film.key;
    const value={...film,episode:'ep1',label:'第1集',line:'id',time:31,duration:200};
    expect(validateEntry(key,{...value,cookie:'x',url})).toEqual(value);
    expect(validateEntry('play:other',value)).toBeUndefined();
    expect(validateEntry('play:'+film.key,{...value,time:-1})).toBeUndefined();
    expect(validateEntry('settings',{preference:'quality',intro:0,outro:0,next:true})).toBeDefined();
    expect(validateEntry('settings',{preference:'fake',intro:0,outro:0,next:true})).toBeUndefined();
  });
});
