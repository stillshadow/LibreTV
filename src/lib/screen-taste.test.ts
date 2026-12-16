import {existsSync} from 'node:fs';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {filmKey,tier,type Film} from './screen';
import {catalogueCards,categories} from './screen-discover';
import {validateEntry} from './screen-member';
import {active,includeCollections,type Source} from './screen-catalog';
import {filmGenres,movieType,nextBatch,orderedFilms,posterDeck,selectFilms,tastes,type Genre} from './screen-taste';
import {parsePicks} from './screen-recommend';
import {builtins,fetchFilms,parseFilms} from './screen-search';
import {openTicket} from './screen-network';
import {probeId,technical} from './screen-probes';

const cms:Source={name:'示例',id:'cms',url:'https://example.com/api',enabled:true,kind:'cms'};
const film=(title:string,genres:Genre[]):Film=>({title,id:title,year:'1990',source:'1',type:'电影',key:filmKey(title,'1990','电影'),genres});
beforeEach(()=>vi.stubEnv('PROXY_SECRET','fixture'));
afterEach(()=>vi.unstubAllEnvs());
describe('taste discovery',()=>{
  it('canonically stores up to three different interests in a separate member record',()=>{
    expect(validateEntry('tastes','爱情,科幻,动画')).toBe('科幻,爱情,动画');
    expect(validateEntry('tastes',null)).toBeNull();
    for(const invalid of ['动作,动作','科幻,爱情,冒险,悬疑','写一句话','',false,{genre:'动画'}])
      expect(validateEntry('tastes',invalid)).toBeUndefined();
    expect(tastes([])).toEqual([]);expect(tastes(null)).toBeNull();
  });
  it('accepts movie categories only and strips credentials, markup and playback routes from candidates',()=>{
    const input={class:[{type_id:1,type_name:'科幻片'},{type_id:2,type_name:'伦理片'},{type_id:3,type_name:'大陆剧'},
      {type_id:'1&x',type_name:'纪录片'}]};
    expect(categories(input)).toEqual([{id:'1',name:'科幻片'}]);
    expect(filmGenres('动画电影','1926','喜剧，冒险')).toEqual(['喜剧','动画','冒险','经典']);
    expect(movieType('悬疑剧集')).toBe(false);expect(movieType('剧情片','全24集')).toBe(false);
    const row={vod_id:37,vod_name:'<b>标题</b>',type_name:'电影',type_id:1,vod_year:'2021',
      vod_pic:'https://example.com/pic.jpg',vod_play_url:'https://example.com/private?token=secret',
      vod_content:'简介 <br> https://example.com/secret',vod_class:'悬疑'};
    const cards=catalogueCards({list:[row,{...row,vod_class:'福利片'},{...row,vod_pic:'http://127.0.0.1/x.jpg'},
      {...row,vod_remarks:'更新至04集'}]},cms,{id:'1',name:'科幻片'});
    expect(cards).toHaveLength(1);expect(cards[0]).toMatchObject({genres:['科幻','悬疑'],vod_name:'标题'});
    expect(JSON.stringify(cards)).not.toMatch(/secret|private|token|<br>/);
  });
  it('admits generic movies on the home page and never ships direct URLs or playback tickets there',()=>{
    const row={vod_id:44,vod_name:'示例',type_name:'电影',vod_pic:'https://example.com/c.png'};
    const cards=catalogueCards({list:[row,{...row,type_name:'电视剧'},{...row,vod_pic:''}]},cms);
    expect(cards).toHaveLength(1);expect(cards[0].genres).toEqual([]);
    const direct=builtins({...cms,kind:'film'},'session','',undefined,true);
    expect(direct).toHaveLength(1);expect(direct[0].lines).toBeUndefined();
    expect(JSON.stringify(direct)).not.toContain(cms.url);
  });
  it('fills missing categories only with verified title matches and real art from an enabled source',()=>{
    const base={type_name:'科幻片',vod_pic:'https://example.com/poster.jpg',vod_year:2001};
    const list=['指环王：护戒使者','魔戒预告','指环王 电影解说','另一个片名','指环王：双塔奇兵']
      .map((title,i)=>({...base,vod_id:i,vod_name:title,...(i===4?{vod_pic:''}:{})}));
    const rows=catalogueCards({list},cms,undefined,{genre:'奇幻',title:'指环王'});
    expect(rows).toHaveLength(1);
    expect(rows[0].genres).toEqual(['科幻','奇幻']);
    expect(catalogueCards({list},cms,undefined,{genre:'冒险',title:'夺宝奇兵'})).toEqual([]);
  });
  it('prefers intersections, rotates between genres and excludes unrelated movies and duplicate titles',()=>{
    const films=[film('a',['爱情']),film('b',['科幻']),film('c',['爱情','科幻']),film('a',['爱情']),film('d',['悬疑'])];
    const chosen=selectFilms(films,['科幻','爱情']);
    expect(chosen.map(f=>f.title)).toEqual(['c','b','a']);
    expect(orderedFilms(chosen,[{id:2,reason:'适合约会'}]).map(r=>r.film.title)).toEqual(['a','c','b']);
    expect(selectFilms(films,['喜剧'])).toHaveLength(0);
  });
  it('shuffles presentation without moving movie indices or detaching reasons',()=>{
    const films=Array.from({length:30},(_,i)=>film('movie'+i,['科幻']));
    const picks=films.slice(0,12).map((f,id)=>({id,reason:f.title}));
    const {deck}=posterDeck(films,picks,()=>0);
    expect(deck.slice(0,12).filter(row=>row.reason)).toHaveLength(8);
    expect(deck.filter(row=>row.reason).every(row=>row.reason===row.film.title)).toBe(true);
    expect(posterDeck(films,[],()=>0).deck[0].film).toBe(films[1]);
    expect(films[0].title).toBe('movie0');
    expect(new Set(deck.map(row=>row.film)).size).toBe(30);
  });
  it('finishes the pool before repeats and minimizes overlap on every screen size',()=>{
    for(const slots of [6,8,12])for(const n of [slots+1,2*slots,30]){
      let state={deck:Array.from({length:n},(_,i)=>i),offset:0};
      const seen:number[]=[];
      for(let page=0;page<8;page++){
        const batch=state.deck.slice(state.offset,state.offset+slots);
        expect(new Set([...seen.slice(-slots),...batch]).size).toBe(page?Math.min(2*slots,n):slots);
        seen.push(...batch);
        state=nextBatch(state,slots,()=>0.41);
      }
      expect(new Set(seen.slice(0,n)).size).toBe(n);
    }
  });
  it('uses model indexes only once, never renders arbitrary model links or hallucinates a movie',()=>{
    const response=(picks:unknown)=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({picks})}}]});
    const good={id:1,reason:'荒诞中有一点温柔。'};
    const bad=[{id:0,reason:'https://evil.invalid/'},{id:2,reason:'<b>广告</b>'},{id:-1,reason:'x'},{id:3,reason:'未知'}];
    expect(parsePicks(response([good,good,...bad]),3)).toEqual([good]);
    expect(()=>parsePicks(response(bad),3)).toThrow();
    expect(()=>parsePicks(response('wrong'),3)).toThrow();
  });
});
describe('expanded collections and sampling',()=>{
  const base:Source={id:'openfilms',kind:'collection',url:'',name:'电影',enabled:true};
  it('keeps a previous opt-out and individual switches when upgrading a catalog',()=>{
    const disabled=includeCollections([{...base,enabled:false}]);
    expect(active({revision:'x',rows:disabled})).toHaveLength(0);
    const sources=includeCollections([base]);sources[1].enabled=false;
    expect(includeCollections(sources)).toEqual(sources);
    for(const removed of sources){
      const remaining=sources.filter(row=>row.id!==removed.id);
      expect(includeCollections(JSON.parse(JSON.stringify(remaining)))).toEqual(remaining);
    }
    expect(includeCollections([])).toEqual([]);
  });
  it('ships complete local artwork, signed streams and searchable film metadata',async()=>{
    const signal=new AbortController().signal;
    const all=(await Promise.all(includeCollections([base]).map(source=>fetchFilms(source,'s',signal)))).flat();
    expect(all).toHaveLength(28);
    expect(new Set(all.map(f=>f.id)).size).toBe(all.length);
    for(const f of all){
      expect(f.poster).toMatch(/^\/stills\/[a-z0-9]+\.(jpg|webp)$/);
      expect(existsSync('public'+f.poster)).toBe(true);
      expect(f.genres?.length).toBeGreaterThan(0);
      expect(f.lines?.length).toBeGreaterThan(0);
      for(const line of f.lines||[]){
        expect(openTicket('s',line.episodes[0].ticket).url).toMatch(/^https:\/\//);
        expect(line.name).not.toMatch(/4K|8K|1080p|720p/i);
      }
    }
  });
  it('keeps a single sample per group past the first five titles, separate from complete episode data',()=>{
    const list=Array.from({length:20},(_,i)=>({vod_id:String(i),vod_name:'样片'+i,type_name:'动画',
      vod_play_url:'第01集$https://example.com/1.webm#第02集$https://example.com/2.webm$$$正片$https://example.com/3.mp4'}));
    const films=parseFilms({list},cms,'s');
    expect(films[0].lines?.[0].episodes).toHaveLength(2);
    expect(films.at(-1)?.lines).toBeUndefined();
    expect(films.at(-1)?.preview?.map(l=>l.episodes.length)).toEqual([1,1]);
    expect(parseFilms({list},cms,'s','','19')[0].lines?.[0].episodes).toHaveLength(2);
  });
  it('keeps only technical results keyed to the full stream URL and handles 4:3 1080p',()=>{
    const url='https://example.com/watch.mp4?secret=yes';
    expect(probeId(url)).not.toContain('secret');expect(probeId(url)).not.toEqual(probeId(url+'2'));
    expect(technical({measured:true,width:1920,height:1080,format:'H.264',codec:url,latency:10,speed:200}))
      .toEqual({measured:true,width:1920,height:1080,format:'H.264'});
    expect(tier({width:1400,height:1080})).toBe(1080);
    expect(tier({width:1280,height:720})).toBe(720);
    expect(tier({width:3840,height:1608})).toBe(2160);
  });
});
