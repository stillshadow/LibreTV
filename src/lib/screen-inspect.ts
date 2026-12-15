import {lines,sample} from './screen-client';
import {tier,type Film,type Group,type Line,type Sample} from './screen';

export function resultAction(total:number,matched:number,limit:number,filtered:boolean,loading:boolean,checking:boolean){
  if(matched>limit)return 'more';
  if(loading)return 'loading';
  if(filtered&&checking)return 'checking';
  if(filtered&&total>limit)return 'scan';
  if(!matched)return filtered&&total?'clear':'empty';
  return 'done';
}

type Task={film:Film;slot:number};
const rank=(s?:Sample)=>tier(s)||tier(s?.declared)/10;
export class Inspector{
  private controller=new AbortController();
  private queue:Task[]=[];
  private working=0;
  private busy=false;
  private started=new WeakMap<Film,Set<number>>();
  private lookups=new WeakMap<Film,Promise<Line[]>>();
  private best=new Map<string,Sample>();
  constructor(private viewer:string,private fresh:boolean,private update:(key:string,info:Sample)=>void,
    private status:(working:boolean)=>void){}
  close(){this.controller.abort();this.queue=[]}
  plan(groups:Group[],filtered:boolean){
    const queue:Task[]=[];
    // Do one primary probe per title first. Only then spend slots on
    // alternative providers and secondary lines. New results can join a run.
    const passes=filtered?[[0,0],[1,0],[0,1],[2,0],[0,2],[1,1],[3,0],[0,3]]:[[0,0],[1,0],[0,1],[0,2]];
    for(const [version,slot] of passes)for(const group of groups){
      const film=group.versions[version];
      if(!film||this.started.get(film)?.has(slot)||tier(this.best.get(film.key))>=2160)continue;
      const known=film.lines||film.preview;
      if(known&&!known[slot])continue;
      queue.push({film,slot});
    }
    this.queue=queue;
    this.pump();
  }
  private pump(){
    if(this.controller.signal.aborted)return;
    while(this.queue.length&&this.working<6){
      const {film,slot}=this.queue.shift()!;
      if(tier(this.best.get(film.key))>=2160)continue;
      const slots=this.started.get(film)||new Set<number>();
      slots.add(slot);this.started.set(film,slots);
      this.working++;
      void this.probe(film,slot).finally(()=>{this.working--;this.pump()});
    }
    if(this.busy!==(this.working>0)){this.busy=!this.busy;this.status(this.busy)}
  }
  private async probe(film:Film,slot:number){
    const {signal}=this.controller;
    let info:Sample={failed:true};
    try{
      if(!this.lookups.has(film))this.lookups.set(film,film.preview?Promise.resolve(film.preview):lines(this.viewer,film,signal));
      const line=(await this.lookups.get(film)!)[slot];
      if(line)info=await sample(this.viewer,film,{line,episode:line.episodes[0]},signal,this.fresh);
    }catch{/* A failed source never prevents trying a second one. */}
    const old=this.best.get(film.key);
    if(!signal.aborted&&(!old||rank(info)>rank(old)||rank(info)===rank(old)&&old.failed&&!info.failed)){
      this.best.set(film.key,info);this.update(film.key,info);
    }
  }
}
