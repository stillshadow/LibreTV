import {afterEach,expect,it,vi} from 'vitest';
import {firstQuality,formatHint,frameMonitor,needsRemux,nextQuality,pollInterval,playbackStats,type Quality} from './pan-playback';
import {startOriginal,prepareOriginal} from './pan-original';
import type {OriginalInfo} from './pan-remux-core';
import type {OutputMessage,RequestMessage} from './pan-remux.worker';

const large=42*1024**3,film='Movie.2024.2160p.HEVC.HDR10.TrueHD.7.1.mkv';
it('diagnoses only the continuous buffer in front of the playhead, not later cached ranges',()=>{
  const video={currentTime:6.5,duration:120,buffered:{length:2,start:(i:number)=>[5,100][i],end:(i:number)=>[8,119][i]},
    getVideoPlaybackQuality:()=>({totalVideoFrames:100,droppedVideoFrames:6,creationTime:0,corruptedVideoFrames:0})};
  expect(playbackStats(video,150000000)).toEqual({ahead:'1.5',dropped:'6.0%',rate:'10.0'});
  expect(playbackStats({...video,currentTime:60})).toMatchObject({ahead:'0.0',rate:''});
});
it('keeps original when possible and considers device and connection separately from size',()=>{
  expect(firstQuality(film,large,{},true)).toBe('original');
  expect(firstQuality(film,large,{},false)).toBe('1080');
  expect(firstQuality('small.mp4',8000,{})).toBe('original');
  expect(firstQuality(film,large,{saveData:true},true)).toBe('480');
  expect(firstQuality(film,large,{downlink:1.4},true)).toBe('480');
  expect(firstQuality(film,large,{effectiveType:'3g'},true)).toBe('720');
  expect(firstQuality('old.flv',4000,{},true)).toBe('1080');
  expect(formatHint(film)).toMatch(/^hvc1\.2/);
  expect(needsRemux(film)).toBe(true);
  expect(needsRemux('film.AAC.mp4')).toBe(false);
  expect(needsRemux('film.DTS-HD.mp4')).toBe(true);
});
it('bounds format retries and polls sooner when a transfer is about to complete',()=>{
  for(const initial of ['original','1080','720','480'] as const){
    const tried=new Set<Quality>();
    let now:Quality|undefined=initial;
    while(now){
      expect(tried.has(now)).toBe(false);
      tried.add(now);now=nextQuality(now,'error',tried);
    }
    expect(tried.size).toBeLessThanOrEqual(4);
    expect(tried.has('original')).toBe(true);
  }
  expect(nextQuality('original','stall',new Set(['original']))).toBe('1080');
  expect(nextQuality('720','stall',new Set())).toBe('480');
  expect(nextQuality('480','stall',new Set())).toBeUndefined();
  expect(pollInterval(0)).toBeLessThan(300);
  expect(pollInterval(10,'submitted')).toBeLessThan(pollInterval(10,'running'));
  expect(pollInterval(150,'submitted')).toBeLessThanOrEqual(1500);
});
it('requires sustained dropped frames and ignores pauses and counter resets',()=>{
  const monitor=frameMonitor();
  const feed=(n:number,d:number)=>monitor(n*40,{totalVideoFrames:n,droppedVideoFrames:d});
  expect(feed(0,0)).toBe(false);
  expect(feed(40,20)).toBe(false);
  expect(feed(100,24)).toBe(false);
  expect(feed(200,26)).toBe(false);
  expect(feed(300,55)).toBe(false);
  expect(feed(400,78)).toBe(true);
  monitor(0);
  expect(feed(500,100)).toBe(false);
  expect(feed(6,4)).toBe(false);
});

const info:OriginalInfo={duration:120,offset:0,mime:'video/mp4; codecs="hvc1.2.4.L90.90, mp4a.40.2"',codec:'hvc1',
  audio:'truehd',width:3840,height:2160,bitrate:44000000,fps:24,converted:true};
class Reader{
  static latest:Reader;
  sent:RequestMessage[]=[];
  onmessage?:(e:{data:OutputMessage})=>void;
  terminate=vi.fn();
  postMessage(data:RequestMessage){this.sent.push(data)}
  respond(data:OutputMessage){this.onmessage?.({data})}
  constructor(){Reader.latest=this}
}
class Track extends EventTarget{
  updating=false;timestampOffset=0;
  start=0;end=0;
  get buffered(){return {length:this.end?1:0,start:()=>this.start,end:()=>this.end}}
  appendBuffer=vi.fn(()=>{expect(this.updating).toBe(false);this.updating=true});
  remove=vi.fn((_start:number,end:number)=>{this.updating=true;this.start=end});
  ack(end:number){this.end=end;this.updating=false;this.dispatchEvent(new Event('updateend'))}
}
class Source extends EventTarget{
  static latest:Source;
  static isTypeSupported=()=>true;
  readyState='closed';duration=0;
  track=new Track();
  constructor(){super();Source.latest=this}
  addSourceBuffer(){return this.track}
  open(){this.readyState='open';this.dispatchEvent(new Event('sourceopen'))}
  endOfStream(){this.readyState='ended'}
}
function setup(from=0,managed=false){
  vi.useFakeTimers();vi.stubGlobal('Worker',Reader);vi.stubGlobal('MediaSource',managed?undefined:Source);
  if(managed)vi.stubGlobal('ManagedMediaSource',Source);
  vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:test');
  const revoke=vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});
  const video=Object.assign(new EventTarget(),{currentTime:from,src:'',disableRemotePlayback:false});
  const failed=vi.fn(),seek=vi.fn(),onInfo=vi.fn();
  prepareOriginal();
  const reader=Reader.latest;
  expect(reader.sent).toEqual([]);
  const stop=startOriginal(video as HTMLVideoElement,'/api/pan/media?id=1',from,large,{info:onInfo,failed,seek});
  expect(reader).toBe(Reader.latest);
  const source=Source.latest,track=source.track;
  expect(reader.sent[0]).toMatchObject({type:'start',from,bytes:large});
  return {stop,revoke,reader,source,track,video,failed,seek,onInfo};
}
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals()});
it('observes managed streaming and only disables remote playback while the managed source is attached',()=>{
  const {reader,source,track,video,stop}=setup(0,true);
  expect(video.disableRemotePlayback).toBe(true);
  const managed=Object.assign(source,{streaming:true});
  source.open();reader.respond({type:'info',info});
  reader.respond({type:'part',chunk:new Uint8Array(6),at:0});
  managed.streaming=false;
  reader.respond({type:'filled',done:false});track.ack(2);
  expect(reader.sent).toHaveLength(2);
  managed.streaming=true;source.dispatchEvent(new Event('startstreaming'));
  expect(reader.sent).toHaveLength(3);
  stop();expect(video.disableRemotePlayback).toBe(false);
  source.dispatchEvent(new Event('startstreaming'));expect(reader.sent).toHaveLength(3);
});
it('serializes MP4 appends, stops at the ahead limit and discards old bytes on progress',()=>{
  const {reader,source,track,stop,video,failed,seek,revoke}=setup();
  reader.respond({type:'info',info});expect(reader.sent.length).toBe(1);
  source.open();expect(reader.sent[1].type).toBe('fill');
  for(const at of [-1,0,2])reader.respond({type:'part',chunk:new Uint8Array(8),at});
  reader.respond({type:'filled',done:false});
  expect(track.appendBuffer).toHaveBeenCalledTimes(1);expect(reader.sent).toHaveLength(2);
  track.ack(0);track.ack(3);track.ack(10);
  expect(track.appendBuffer).toHaveBeenCalledTimes(3);
  expect(reader.sent).toHaveLength(2);
  video.currentTime=4;video.dispatchEvent(new Event('seeking'));
  expect(seek).not.toHaveBeenCalled();expect(reader.sent).toHaveLength(3);
  video.currentTime=23;video.dispatchEvent(new Event('timeupdate'));
  expect(track.remove).toHaveBeenCalledWith(0,11);
  stop();stop();reader.respond({type:'failed'});
  expect(reader.terminate).toHaveBeenCalledTimes(1);expect(revoke).toHaveBeenCalledTimes(1);expect(failed).not.toHaveBeenCalled();
});
it('uses the actual keyframe timestamp and only restarts for seeks outside the buffered window',()=>{
  const {reader,source,track,video,seek,failed}=setup(37.3);
  source.open();reader.respond({type:'info',info:{...info,offset:36}});
  expect(track.timestampOffset).toBe(36);expect(source.duration).toBe(120);
  video.dispatchEvent(new Event('seeking'));expect(seek).not.toHaveBeenCalled();
  track.start=36;track.ack(44);
  video.currentTime=41;video.dispatchEvent(new Event('seeking'));
  expect(seek).not.toHaveBeenCalled();
  video.currentTime=100;video.dispatchEvent(new Event('seeking'));
  expect(seek).toHaveBeenCalledWith(100);expect(reader.terminate).toHaveBeenCalledTimes(1);
  expect(failed).not.toHaveBeenCalled();
});
it('ends only after the final append, and releases on unsupported codec',()=>{
  const first=setup();
  first.source.open();first.reader.respond({type:'info',info});
  first.reader.respond({type:'part',chunk:new Uint8Array(10),at:0});first.reader.respond({type:'filled',done:true});
  expect(first.source.readyState).toBe('open');first.track.ack(120);
  expect(first.source.readyState).toBe('ended');first.stop();
  const second=setup();vi.spyOn(Source,'isTypeSupported').mockReturnValue(false);
  second.source.open();second.reader.respond({type:'info',info});
  expect(second.failed).toHaveBeenCalledTimes(1);expect(second.reader.terminate).toHaveBeenCalledTimes(1);
});
