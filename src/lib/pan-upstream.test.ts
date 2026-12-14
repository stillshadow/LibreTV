import {afterEach,describe,expect,it,vi} from 'vitest';
import {upstream,baiduCode,haisouCode,safeFailure} from './pan-upstream';
afterEach(()=>vi.unstubAllGlobals());
describe('safe cinema upstream diagnostics',()=>{
  it('does not reveal a failed fetch URL or key',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('https://apiok.us/?apikey=secret')));
    await expect(upstream(new URL('https://apiok.us/?apikey=secret'),'海搜')).rejects.toThrow('海搜网络请求失败');
    expect(safeFailure(new Error('secret'),'fallback')).toBe('fallback');
  });
  it('reports HTTP status and never follows a credential-bearing redirect',async()=>{
    const fetcher=vi.fn().mockResolvedValue(new Response(null,{status:302,headers:{location:'https://evil.test'}}));
    vi.stubGlobal('fetch',fetcher);
    await expect(upstream(new URL('https://apiok.us/?apikey=secret'),'海搜')).rejects.toThrow('HTTP 302');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1].redirect).toBe('manual');
  });
  it('reports known provider errors without using untrusted message text',()=>{
    expect(haisouCode(1004).message).toContain('code=1004');
    expect(()=>baiduCode({errno:-6,msg:'secret'},'百度账号信息')).toThrow('errno=-6');
    expect(()=>baiduCode({error:'invalid_client',error_description:'secret'},'百度授权换令牌')).toThrow('invalid_client');
    expect(()=>baiduCode({error:'secret'},'百度授权换令牌')).toThrow('百度授权换令牌被拒绝');
  });
});
