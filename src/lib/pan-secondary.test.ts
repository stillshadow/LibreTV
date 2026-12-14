import {afterEach,expect,it,vi} from 'vitest';
import {CLI_LIBRARY,LIBRARY_NAME} from './pan-model';
import {deleteLibraryVideo,listFiles,streamFile} from './pan-server';
vi.mock('@opennextjs/cloudflare',()=>({getCloudflareContext:vi.fn()}));

const primary='/'+LIBRARY_NAME;
const current={token:'fixture',expires:1,account:{id:'test',name:'test',membership:0,paths:[primary,CLI_LIBRARY]}};
const file={fs_id:'9007199254740993',path:CLI_LIBRARY+'/clip.mp4',size:3,isdir:0,dlink:'https://pcs.baidu.com/test'};
const metadata=()=>Response.json({errno:0,list:[file]});
afterEach(()=>vi.unstubAllGlobals());

it('filters cross-library rows and refuses reads after grant removal',async()=>{
  const request=vi.fn().mockResolvedValueOnce(Response.json({errno:0,list:[
    file,{...file,path:primary+'/clip.mp4'},{...file,path:CLI_LIBRARY+'/nested/clip.mp4'}
  ]}));
  vi.stubGlobal('fetch',request);
  const result=await listFiles(current,CLI_LIBRARY,1);
  expect(result.files.map(f=>f?.path)).toEqual([file.path]);
  const revoked={...current,account:{...current.account,paths:[primary]}};
  await expect(listFiles(revoked,CLI_LIBRARY,1)).rejects.toThrow('超出影视库范围');
  expect(request).toHaveBeenCalledTimes(1);
});
it('checks actual metadata before deleting and never mutates the secondary library',async()=>{
  const request=vi.fn().mockResolvedValueOnce(metadata());
  vi.stubGlobal('fetch',request);
  await expect(deleteLibraryVideo(current,file.fs_id,primary+'/clip.mp4')).rejects.toThrow('不属于影视库');
  expect(request).toHaveBeenCalledTimes(1);
  expect(String(request.mock.calls[0][0])).toContain('filemetas');
});
it('forwards partial video reads from the explicitly authorized secondary library',async()=>{
  const request=vi.fn().mockResolvedValueOnce(metadata()).mockResolvedValueOnce(
    new Response(new Uint8Array([1,2]),{status:206,headers:{'content-range':'bytes 0-1/3'}}));
  vi.stubGlobal('fetch',request);
  const res=await streamFile(new Request('https://example.org/',{headers:{range:'bytes=0-1'}}),current,file.fs_id,false);
  expect(request.mock.calls[1][1].headers.Range).toBe('bytes=0-1');
  expect(res.status).toBe(206);
  expect(res.headers.get('content-range')).toBe('bytes 0-1/3');
  expect((await res.arrayBuffer()).byteLength).toBe(2);
});

it('keeps a standalone CLI grant read only and accepts a nested primary alongside it',async()=>{
  const request=vi.fn();vi.stubGlobal('fetch',request);
  const only={...current,account:{...current.account,paths:[CLI_LIBRARY]}};
  await expect(deleteLibraryVideo(only,file.fs_id,file.path)).rejects.toThrow('只读');
  expect(request).not.toHaveBeenCalled();
  const nested='/home'+primary;
  const {readableLibraries}=await import('./pan-model');
  expect(readableLibraries([nested,CLI_LIBRARY])).toEqual([nested,CLI_LIBRARY]);
});
