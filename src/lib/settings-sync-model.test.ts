import { describe, expect, it } from 'vitest';
import { mergeSettings, parseSettings, type CloudSettings } from './settings-sync-model';
const empty=():CloudSettings=>({customAPIs:[],subscriptions:[],liveSubscriptions:[],selectedKeys:[],
  liveSelectedUrls:[],envKeysSeen:[],liveEnvKeysSeen:[],envSubsSeen:[],liveFavorites:[],skipMarks:{},autoSkipSegments:true});
const a={key:'custom_0',name:'A',url:'https://a.example/api'};
const b={key:'custom_0',name:'B',url:'https://b.example/api'};
describe('cloud settings merge',()=>{
  it('migrates both legacy sources with colliding IDs and preserves selection',()=>{
    const merged=mergeSettings(null,{...empty(),customAPIs:[b],selectedKeys:[b.key]},
      {...empty(),customAPIs:[a],selectedKeys:[]});
    expect(merged.customAPIs.map(s=>s.url)).toEqual([a.url,b.url]);
    expect(merged.selectedKeys).toEqual([merged.customAPIs[1].key]);
  });
  it('propagates deletions without deleting unrelated remote changes',()=>{
    const base={...empty(),customAPIs:[a],selectedKeys:[a.key]};
    const other={...b,key:'custom_other'};
    const result=mergeSettings(base,empty(),{...base,customAPIs:[a,other],selectedKeys:[a.key,other.key]});
    expect(result.customAPIs).toEqual([other]);expect(result.selectedKeys).toEqual([other.key]);
  });
  it('does not re-enable a known cloud source during first migration',()=>{
    expect(mergeSettings(null,{...empty(),envKeysSeen:['env'],selectedKeys:['env']},{...empty(),envKeysSeen:['env']}).selectedKeys).toEqual([]);
  });
  it('retains remote deletions from unchanged local data',()=>{
    const base={...empty(),customAPIs:[a]};
    expect(mergeSettings(base,base,empty()).customAPIs).toEqual([]);
  });
  it('validates a portable snapshot',()=>{
    expect(parseSettings(empty())).toEqual(empty());
    expect(parseSettings({...empty(),customAPIs:[{key:'bad'}]})).toBeNull();
  });
});
