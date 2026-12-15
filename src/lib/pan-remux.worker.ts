import {openOriginal,originalSource,type OriginalPart,type OriginalInfo} from './pan-remux-core';

export type RequestMessage={type:'start';url:string;from:number;bytes:number}|{type:'fill';until:number};
export type OutputMessage={type:'info';info:OriginalInfo}|({type:'part'}&OriginalPart)|
  {type:'filled';done:boolean}|{type:'failed'};
const worker=globalThis as unknown as {
  location:{origin:string};
  onmessage:(event:MessageEvent<RequestMessage>)=>void;
  postMessage:(message:OutputMessage,transfer?:Transferable[])=>void;
};
let stream:Awaited<ReturnType<typeof openOriginal>>|undefined,busy=false,closed=false;
worker.onmessage=async({data})=>{
  if(busy||closed)return;
  busy=true;
  try{
    if(data.type==='start'&&!stream){
      const source=originalSource(data.url,worker.location.origin);
      stream=await openOriginal(source,data.from,data.bytes,part=>{
        worker.postMessage({type:'part',...part},[part.chunk.buffer]);
      });
      worker.postMessage({type:'info',info:stream.info});
    }else if(data.type==='fill'&&stream){
      const done=await stream.fill(data.until);
      if(done){closed=true;stream.dispose()}
      worker.postMessage({type:'filled',done});
    }else throw Error('unexpected state');
  }catch{
    closed=true;stream?.dispose();worker.postMessage({type:'failed'});
  }finally{busy=false}
};
