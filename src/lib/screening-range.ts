// Single byte range support for the two same-origin, immutable film assets.
// Only one source chunk is held while seeking. Never buffer a whole movie.
export function mediaRange(value:string,size:number){
  const match=/^bytes=(\d*)-(\d*)$/.exec(value);
  if(!match||(!match[1]&&!match[2]))return null;
  const a=Number(match[1]),b=Number(match[2]);
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b))return null;
  const start=match[1]?a:Math.max(0,size-b);
  const end=match[1]&&match[2]?Math.min(b,size-1):size-1;
  return start<=end&&start<size?{start,end}:null;
}
export function sliceStream(input:ReadableStream<Uint8Array>,start:number,end:number){
  const reader=input.getReader();
  let cursor=0,cancelled=false;
  return new ReadableStream<Uint8Array>({
    async pull(controller){
      while(cursor<=end){
        const {done,value}=await reader.read();
        if(cancelled)return;
        if(done){controller.error(Error('视频数据不完整'));return}
        const offset=cursor;
        cursor+=value.length;
        if(cursor<=start)continue;
        controller.enqueue(value.subarray(Math.max(0,start-offset),Math.min(value.length,end-offset+1)));
        if(cursor>end){
          controller.close();
          await reader.cancel().catch(()=>{});
        }
        return;
      }
    },
    cancel(reason){cancelled=true;return reader.cancel(reason)}
  });
}
