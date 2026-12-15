import {
  Input,UrlSource,MP4,MATROSKA,Conversion,EncodedPacketSink,EncodedVideoPacketSource,Output,
  Mp4OutputFormat,NullTarget,AudioSample,type Source,type AudioCodec
} from 'mediabunny';

export type OriginalInfo={duration:number;offset:number;codec:string;audio:string;converted:boolean;
  width:number;height:number;bitrate:number;fps:number;mime:string};
export type OriginalPart={chunk:Uint8Array<ArrayBuffer>;at:number};
const loaded=new Map<string,Promise<void>>();
function register(name:string,load:()=>Promise<void>){
  const promise=loaded.get(name)??load();
  loaded.set(name,promise);
  return promise;
}
async function audioSupport(codec:AudioCodec,sampleRate:number){
  if(codec==='aac')return;
  const decoder=async()=>{
    if(codec==='truehd')(await import('@mediabunny/truehd')).registerTrueHdDecoder();
    if(codec==='dts')(await import('@mediabunny/dts')).registerDtsDecoder();
    if(codec==='ac3'||codec==='eac3')(await import('@mediabunny/ac3')).registerAc3Decoder();
  };
  await Promise.all([register(codec==='eac3'?'ac3':codec,decoder),register('aac-encoder',async()=>{
    const config={codec:'mp4a.40.2',sampleRate,numberOfChannels:2,bitrate:192000};
    if(typeof AudioEncoder!=='undefined'&&(await AudioEncoder.isConfigSupported(config).catch(()=>null))?.supported)return;
    (await import('@mediabunny/aac-encoder')).registerAacEncoder();
  })]);
}

// Remix inside each decoder block. A multi-second resampling buffer forces
// the demuxer to run far ahead of the video on high-bitrate interleaved MKVs.
// Keep the center (dialogue), fold surrounds into their matching sides and
// leave headroom. LFE is not part of the stereo downmix.
export function stereo(sample:AudioSample){
  const {numberOfChannels:n,numberOfFrames:count,sampleRate,timestamp}=sample;
  if(n===2)return sample;
  if(n<1||n>8||count>sampleRate*2)throw Error('audio layout');
  const pcm=new Float32Array(n*count),out=new Float32Array(2*count);
  sample.copyTo(pcm,{planeIndex:0,format:'f32'});
  for(let i=0,j=0;i<pcm.length;i+=n,j+=2){
    if(n===1){out[j]=out[j+1]=pcm[i];continue}
    const center=n===4?0:Math.SQRT1_2;
    let left=pcm[i]+center*pcm[i+2],right=pcm[i+1]+center*pcm[i+2],weight=1+center;
    if(n>=4){
      const surround=n===7?5:n>=6?4:n-2;
      const gain=n===8?0.5:Math.SQRT1_2;
      left+=gain*pcm[i+surround];right+=gain*pcm[i+surround+1];weight+=gain;
      if(n===7){left+=0.35*pcm[i+4];right+=0.35*pcm[i+4];weight+=0.35}
      if(n===8){left+=gain*pcm[i+6];right+=gain*pcm[i+7];weight+=gain}
    }
    out[j]=left/weight;out[j+1]=right/weight;
  }
  return new AudioSample({data:out,format:'f32',timestamp,sampleRate,numberOfChannels:2});
}

// Only the same-origin, already authorized Range endpoint may supply bytes.
// Never let a playlist, attachment or in-file reference turn into a URL fetch.
export function originalSource(url:string,origin:string){
  const u=new URL(url,origin);
  if(u.origin!==origin||u.pathname!=='/api/pan/media'||u.searchParams.has('download'))throw Error('source');
  return new UrlSource(u.href,{requestInit:{credentials:'same-origin',redirect:'error',cache:'no-store'},
    parallelism:2,maxCacheSize:24*1024**2,getRetryDelay:attempt=>attempt<2?0.2:null,
    fetchFn:async(resource,init)=>{
      const href=typeof resource==='string'?resource:resource instanceof URL?resource.href:resource.url;
      if(href!==u.href)throw Error('source');
      const res=await fetch(resource,init);
      const request=/^bytes=(\d+)-/.exec(new Headers(init?.headers).get('range')??'');
      const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range')??'');
      if(res.status!==206||!range||!request||range[1]!==request[1]||+range[2]<+range[1]||+range[2]>=+range[3]){
        await res.body?.cancel();throw Error('range');
      }
      return res;
    }});
}

// The worker produces real fragmented MP4. Video packets must be copied
// bit-for-bit. Audio is transcoded only when the primary track needs it.
export async function openOriginal(source:Source,from:number,bytes:number,part:(data:OriginalPart)=>void){
  const input=new Input({formats:[MATROSKA,MP4],source});
  try{
    const [video,audio,duration]=await Promise.all([
      input.getPrimaryVideoTrack(),input.getPrimaryAudioTrack(),input.getDurationFromMetadata()
    ]);
    if(!video||!duration||!Number.isFinite(duration)||duration<=0)throw Error('metadata');
    const start=from>0&&from<duration-0.05?from:0;
    const [vcodec,sourceCodec,acodec,width,height,bitrate,key]=await Promise.all([
      video.getCodec(),video.getCodecParameterString(),audio?.getCodec(),video.getCodedWidth(),video.getCodedHeight(),
      video.getAverageBitrate(),start?new EncodedPacketSink(video).getKeyPacket(start,{verifyKeyPackets:true}):null
    ]);
    // The MP4 writer places the HEVC configuration in an hvc1 sample entry.
    const codec=sourceCodec?.replace(/^hev1\./,'hvc1.');
    if(!codec||!vcodec||!['avc','hevc','vp9','av1'].includes(vcodec)||width>8192||height>8192)throw Error('video');
    if(audio&&!acodec)throw Error('audio');
    const offset=Math.max(0,key?.timestamp??0);
    if(start-offset>45)throw Error('no seek index');
    const converted=!!acodec&&acodec!=='aac';
    const rateHz=await audio?.getSampleRate()??48000;
    if(acodec)await audioSupport(acodec,rateHz);
    const audioCodec=converted?'mp4a.40.2':await audio?.getCodecParameterString();
    const mime='video/mp4; codecs="'+codec+(audioCodec?', '+audioCodec:'')+'"';
    let header:Uint8Array|undefined,time=-1;
    const flush=(data:Uint8Array)=>{
      if(!header||data.length+header.length>64*1024**2)throw Error('fragment');
      const chunk=new Uint8Array(header.length+data.length);
      chunk.set(header);chunk.set(data,header.length);header=undefined;
      part({chunk,at:time});
    };
    const output=new Output({target:new NullTarget(),format:new Mp4OutputFormat({
      fastStart:'fragmented',minimumFragmentDuration:0.45,
      onFtyp:data=>{header=data},onMoov:flush,
      onMoof:(data,_position,timestamp)=>{header=data;time=timestamp+offset},onMdat:flush
    })});
    const conversion=await Conversion.init({input,output,tracks:'primary',trim:{start:offset},
      copy:{mode:'preferred',shiftTolerance:0.12},tags:{},showWarnings:false,
      audio:converted?{codec:'aac',process:stereo,processedNumberOfChannels:2,processedSampleRate:rateHz,bitrate:192000}:undefined});
    if(!conversion.isValid||!conversion.utilizedTracks.includes(video)||(audio&&!conversion.utilizedTracks.includes(audio))||
      !output.tracks.some(t=>t.isVideoTrack()&&t.source instanceof EncodedVideoPacketSource)){
      throw Error('lossless copy unavailable');
    }
    const rate=bitrate&&Number.isFinite(bitrate)&&bitrate>0?bitrate:bytes>0?bytes*8/duration:width>=3000?40000000:8000000;
    const info:OriginalInfo={duration,offset,codec,audio:acodec||'',converted,width,height,
      bitrate:Math.ceil(Math.min(rate,1_000_000_000)),fps:30,mime};
    return {info,async fill(until:number){
      if(!Number.isFinite(until)||until<=offset)throw Error('time');
      if(until>=duration-0.01)await conversion.execute();
      else await conversion.execute({until:until-offset});
      return conversion.state==='done';
    },dispose:()=>input.dispose()};
  }catch(error){input.dispose();throw error}
}
