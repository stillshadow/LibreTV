import {describe,expect,it,vi} from 'vitest';
import {classifyValidation,filterValidShares} from './pan-validation';
import type {PanShare} from './pan-model';
const share=(id:string):PanShare=>({id,title:id,url:'https://pan.baidu.com/s/'+id,password:'abcd',size:0});
describe('海搜有效性过滤',()=>{
  it('distinguishes provider failures from invalid links',()=>{
    expect(classifyValidation({code:0,result:{valid:true,status:'valid'}})).toBe('valid');
    expect(classifyValidation({code:0,result:{valid:false,status:'expired'}})).toBe('invalid');
    expect(classifyValidation({code:1005,result:{valid:false,status:'expired'}})).toBe('balance');
    expect(classifyValidation({code:0,result:{valid:false,status:'timeout'}})).toBe('unknown');
  });
  it('deduplicates and filters while preserving result order',async()=>{
    const a=share('filter-a'),b=share('filter-b'),c=share('filter-c'),d=share('filter-d');
    const check=vi.fn(async(s:PanShare)=>s.id===b.id?'invalid' as const:s.id===c.id?'unknown' as const:'valid' as const);
    const result=await filterValidShares([a,b,a,c,d],'fake-key',check);
    expect(result.items).toEqual([a,d]);
    expect(result.validation).toEqual({checked:4,valid:2,invalid:1,unknown:1});
    expect(check).toHaveBeenCalledTimes(4);
    await filterValidShares([a,b],'fake-key',check);
    expect(check).toHaveBeenCalledTimes(4);
  });
  it('stops scheduling further checks on balance exhaustion',async()=>{
    const check=vi.fn(async()=> 'balance' as const);
    const result=await filterValidShares(Array.from({length:20},(_,i)=>share('balance-'+i)),'fake-key',check);
    expect(result.balanceInsufficient).toBe(true);
    expect(result.items).toEqual([]);
    expect(check).toHaveBeenCalledTimes(6);
  });
});
