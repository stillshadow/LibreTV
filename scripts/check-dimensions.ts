import {spawnSync} from 'node:child_process';
import {deepStrictEqual} from 'node:assert';
import {inspectBytes} from '../src/lib/screen-network';
import type {MediaDetails} from '../src/lib/codec-parse';
const bin=process.env.YINGGE_FFMPEG||'ffmpeg';
for(const [codec,w,h,format] of [
  ['libx265',3840,2160,'mpegts'],['libx265',3840,1714,'mpegts'],['libx265',2560,1440,'mpegts'],
  ['libx264',1920,1080,'mpegts'],['libx265',3840,2160,'mp4'],['libvpx-vp9',2560,1440,'webm']
] as const){
  const result=spawnSync(bin,[
    '-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=teal:s='+w+'x'+h+':r=1',
    '-frames:v','2','-threads','2','-c:v',codec,...(codec==='libvpx-vp9'?['-deadline','realtime','-cpu-used','8']:['-preset','ultrafast']),
    ...(codec==='libx265'?['-x265-params','pools=2:log-level=error','-pix_fmt','yuv420p10le']:[]),
    ...(format==='mp4'?['-movflags','frag_keyframe+empty_moov']:[]),'-f',format,'pipe:1'
  ],{windowsHide:true,timeout:35000,maxBuffer:4*1024*1024});
  if(result.status!==0)throw result.error||Error(String(result.stderr));
  const details:MediaDetails={};
  const measured=inspectBytes(result.stdout.subarray(0,196608),details);
  deepStrictEqual(measured,{width:w,height:h});
  deepStrictEqual(details.format,codec==='libx265'?'HEVC':codec==='libx264'?'H.264':'VP9');
  console.log('PASS',codec,format,w,h,details.format);
}
