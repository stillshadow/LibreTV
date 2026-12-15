import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {bindPlayback} from './screening-playback';

class FixtureVideo extends EventTarget{
  currentTime=0;duration=150;ended=false;seeking=false;readyState=1;error=null;src='';
  play=vi.fn(async()=>{});
  pause=vi.fn();
  load=vi.fn();
  removeAttribute=vi.fn();
  send(name:string){this.dispatchEvent(new Event(name))}
}
// In-memory bytes avoid Node's native asynchronous Blob reader racing fake timers.
const fakeFilm=()=>new Response('nonempty',{headers:{'Content-Type':'video/mp4'}});
function fixture(backup?:string){
  const video=new FixtureVideo(),report=vi.fn();
  const close=bindPlayback(video as unknown as HTMLVideoElement,{id:'gran',src:'/api/film',backup,report});
  return {video,report,close};
}
beforeEach(()=>{
  vi.useFakeTimers();
  vi.stubGlobal('window',new EventTarget());
  vi.stubGlobal('localStorage',{getItem:()=> '56',setItem:vi.fn()});
  vi.stubGlobal('fetch',vi.fn(async()=>fakeFilm()));
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks()});
describe('public playback resilience',()=>{
  it('recovers a stalled seek only once, retaining time and releasing the object URL on unmount',async()=>{
    const revoke=vi.spyOn(URL,'revokeObjectURL');
    const {video,report,close}=fixture('/screening/gran.mp4');
    video.send('loadedmetadata');expect(video.currentTime).toBe(56);
    video.send('play');video.send('playing');video.currentTime=103;video.seeking=true;
    video.send('seeking');video.send('waiting');
    await vi.advanceTimersByTimeAsync(11999);expect(fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);expect(fetch).toHaveBeenCalledTimes(1);
    expect(video.src).toMatch(/^blob:/);
    video.currentTime=0;video.send('loadedmetadata');
    expect(video.currentTime).toBe(103);expect(video.play).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenLastCalledWith('ready');
    video.send('error');expect(report).toHaveBeenLastCalledWith('failed');expect(fetch).toHaveBeenCalledTimes(1);
    close();expect(revoke).toHaveBeenCalledWith(video.src);
  });
  it('does not load a fallback on user pause or for an external film',async()=>{
    const a=fixture('/screening/gran.mp4'),b=fixture();
    a.video.send('play');a.video.send('waiting');a.video.send('pause');
    b.video.send('error');
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetch).not.toHaveBeenCalled();expect(b.report).toHaveBeenCalledWith('failed');
    a.close();b.close();
  });
  it('resumes even when the original metadata never arrived and resets progress on completion',async()=>{
    const {video,close}=fixture('/screening/gran.mp4');
    video.readyState=0;
    video.send('error');
    await vi.advanceTimersByTimeAsync(10);
    expect(video.src).toMatch(/^blob:/);
    expect(fetch).toHaveBeenCalledWith('/screening/gran.mp4',expect.objectContaining({
      credentials:'omit',mode:'same-origin',redirect:'error'
    }));
    video.readyState=3;video.send('loadedmetadata');expect(video.currentTime).toBe(56);
    expect(video.play).not.toHaveBeenCalled();
    video.send('playing');video.currentTime=70;video.send('timeupdate');
    expect(localStorage.setItem).toHaveBeenLastCalledWith('screening:gran','70');
    video.ended=true;video.send('ended');close();
    expect(localStorage.setItem).toHaveBeenLastCalledWith('screening:gran','0');
  });
  it('rejects partial, oversized or non-video responses without attempting to decode them',async()=>{
    for(const headers of [
      {'content-type':'video/mp4','content-length':'50000000'},
      {'content-type':'video/mp4','content-length':'150'},
      {'content-type':'text/html','content-length':'2'}
    ]){
      vi.mocked(fetch).mockResolvedValueOnce(new Response('xx',{headers}));
      const {video,report,close}=fixture('/screening/gran.mp4');
      video.send('error');await vi.advanceTimersByTimeAsync(10);
      expect(video.src).toBe('/api/film');
      expect(report).toHaveBeenLastCalledWith('failed');close();
    }
  });
  it('offers a retry if a broken local copy never yields metadata',async()=>{
    const {video,report,close}=fixture('/screening/gran.mp4');
    video.send('error');await vi.advanceTimersByTimeAsync(12010);
    expect(report).toHaveBeenLastCalledWith('failed');close();
  });
  it('cancels the backup if the main stream starts playing, is paused or is replaced',async()=>{
    for(const reason of ['playing','pause','close']){
      let aborted=false;
      vi.mocked(fetch).mockImplementationOnce((_url,options)=>new Promise((_,reject)=>{
        options?.signal?.addEventListener('abort',()=>{aborted=true;reject(new Error('cancelled'))});
      }));
      const {video,close,report}=fixture('/screening/gran.mp4');
      video.send('play');video.send('waiting');await vi.advanceTimersByTimeAsync(12010);
      if(reason==='close')close();else video.send(reason);
      await vi.advanceTimersByTimeAsync(1);
      expect(aborted).toBe(true);
      expect(report).not.toHaveBeenCalledWith('failed');
      if(reason!=='close')close();
    }
  });
});
