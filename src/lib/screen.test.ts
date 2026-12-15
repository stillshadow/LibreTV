import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {active,fromLegacy,adminSources,publicSources,type Source} from './screen-catalog';
import {extractLines,parseFilms} from './screen-search';
import {afterMdat,issue,mediaURL,openTicket,rewrite,variantInfo,webmSize} from './screen-network';
import {badge,cleanTitle,episodeKey,filmKey,groupFilms,optionsFor,score,tier,type Option} from './screen';
import {validateEntry} from './screen-member';
import {subKeyPrefix} from './source-key';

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
