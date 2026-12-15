// Node 22.18+ with FFmpeg (libx265, TrueHD, DTS, AC-3 and AAC encoders).
// Generates local fixtures. Neither a real account nor a remote media URL is used.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {AudioSample,BufferSource,EncodedPacketSink,Input,MP4} from 'mediabunny';
import {openOriginal,originalSource,stereo} from '../src/lib/pan-remux-core.ts';

const ff=(...args)=>execFileSync(process.env.YINGGE_FFMPEG||'ffmpeg',['-v','error','-nostdin',...args],
  {windowsHide:true,maxBuffer:8*1024**2,timeout:90000});
const root=mkdtempSync(join(tmpdir(),'yingge-codecs-'));
const path=name=>join(root,name);
const frameHash=file=>ff('-i',file,'-map','0:v','-fps_mode','passthrough','-f','framemd5','-')
  .toString().split(/\r?\n/).filter(row=>/^0,/.test(row)).map(row=>row.split(',').at(-1).trim());
const uhd=process.argv.includes('--uhd');
let sample,reads=0,sent=0;
const local=createServer((req,res)=>{
  const start=Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
  if(req.url!=='/api/pan/media?id=1'||!Number.isSafeInteger(start)||start<0||start>=sample.length){
    res.writeHead(400);res.end();return;
  }
  reads++;
  res.writeHead(206,{'Content-Range':'bytes '+start+'-'+(sample.length-1)+'/'+sample.length,
    'Content-Length':sample.length-start,'Accept-Ranges':'bytes'});
  const file=sample;
  let pos=start;
  function write(){
    while(pos<file.length&&!res.destroyed){
      const chunk=file.subarray(pos,pos+128*1024);
      sent+=chunk.length;pos+=chunk.length;
      if(!res.write(chunk)){res.once('drain',write);return}
    }
    if(!res.destroyed)res.end();
  }
  write();
});
try{
  for(const n of [1,2,3,4,5,6,7,8]){
    const data=new Float32Array(n*3);data[n>4?2:0]=1;data[2*n-1]=1;data.fill(1,2*n);
    const sample=new AudioSample({data,format:'f32',timestamp:0,sampleRate:48000,numberOfChannels:n});
    const mixed=stereo(sample),out=new Float32Array(6);
    mixed.copyTo(out,{planeIndex:0,format:'f32'});
    assert.equal(mixed.numberOfChannels,2);assert.equal(mixed.numberOfFrames,3);
    assert(out[0]>0&&out[3]>0&&out[4]===1&&out[5]===1);
    if(n>4)assert.equal(out[0],out[1],'center dialogue in both channels');
    mixed.close();sample.close();
  }
  local.listen(0,'127.0.0.1');await once(local,'listening');
  const origin='http://127.0.0.1:'+local.address().port;
  assert.throws(()=>originalSource('https://outside.example/api/pan/media',origin));
  assert.throws(()=>originalSource('/api/pan/media?download=1',origin));
  assert.throws(()=>originalSource('/api/pan/segment',origin));
  const video=path('video.mkv');
  ff('-f','lavfi','-i','testsrc2=size='+(uhd?'3840x2160':'960x540')+':rate=24:duration=18','-pix_fmt','yuv420p10le',
    '-c:v','libx265','-preset','ultrafast',...(uhd?['-b:v','48M','-maxrate','60M','-bufsize','96M']:[]),
    '-x265-params','keyint=48:min-keyint=48:scenecut=0:pools=2:frame-threads=2:log-level=error',video);
  const original=frameHash(video);
  assert.equal(original.length,432);
  for(const codec of uhd?['truehd']:['aac','truehd','dca','ac3']){
    const file=path(codec+'.mkv');
    ff('-i',video,'-f','lavfi','-i','sine=frequency=440:duration=18:sample_rate=48000',
      '-map','0:v','-map','1:a','-c:v','copy',...(uhd?['-af','pan=5.1(side)|FL=c0|FR=c0|FC=c0|LFE=c0|SL=c0|SR=c0']:['-ac','2']),
      '-c:a',codec,'-strict','-2',file);
    sample=readFileSync(file);
    for(const from of [0,7.3]){
      const parts=[],before=reads;
      const start=sent;
      let first=0;
      const session=await openOriginal(originalSource('/api/pan/media?id=1',origin),from,sample.length,p=>{
        parts.push(p);if(parts.length===2)first=sent-start;
      });
      const {offset,mime,duration,converted}=session.info;
      try{
        assert.ok(reads>before);
        assert.match(mime,/hvc1.*mp4a/);assert.equal(converted,codec!=='aac');
        assert.equal(offset,from?6:0);
        assert.equal(await session.fill(offset+5),false);
        assert.ok(parts.length>1);
        const prefix=parts.reduce((n,p)=>n+p.chunk.length,0);
        for(let t=offset+10;t<duration;t+=5)await session.fill(t);
        assert.equal(await session.fill(duration),true);
        if(uhd){
          console.log('4K TrueHD 5.1 Range bytes, first fragment / total / file',first,sent-start,sample.length);
          assert(first<sample.length*0.65,'excessive read-ahead before first segment');
          assert(sent-start<sample.length*1.5,'excessive re-reads');
        }
        const bytes=Buffer.concat(parts.map(p=>p.chunk));
        assert.ok(prefix<bytes.length/2);
        const result=path(codec+'-'+from+'.mp4');
        writeFileSync(result,bytes);
        assert.deepEqual(frameHash(result),original.slice(offset*24));
        const input=new Input({formats:[MP4],source:new BufferSource(bytes)});
        const ends=[];
        try{
          for(const track of await input.getTracks()){
            const sink=new EncodedPacketSink(track);
            let start=Infinity,end=-Infinity;
            for await(const pkt of sink.packets()){
              start=Math.min(start,pkt.timestamp);end=Math.max(end,pkt.timestamp+pkt.duration);
            }
            assert.ok(Math.abs(start)<0.06);ends.push(end);
          }
        }finally{input.dispose()}
        assert.equal(ends.length,2);assert.ok(Math.abs(ends[0]-ends[1])<0.065);
        const pcm=ff('-i',result,'-map','0:a','-ac','1','-ar','48000','-f','s16le','-');
        assert.ok(pcm.some(b=>b>10)&&Math.abs(pcm.length/96000-(18-offset))<0.09);
        console.log(codec,'seek='+from,'video frames matched:',original.length-offset*24,'audio/video end delta (ms):',Math.round(Math.abs(ends[0]-ends[1])*1000));
      }finally{session.dispose()}
    }
  }
}finally{local.close();local.closeAllConnections();rmSync(root,{recursive:true,force:true})}
