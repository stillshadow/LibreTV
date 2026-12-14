import {describe,it,expect} from 'vitest';
import {libraryRoot,readableLibraries,readRoot,inLibrary,libraryChild,LIBRARY_NAME} from './pan-model';
describe('dedicated cinema directory',()=>{
  const root='/'+LIBRARY_NAME;
  it('keeps the original library when both it and the CLI directory are authorized',()=>{
    const cli='/apps/bdpan'+root;
    expect(libraryRoot([cli])).toBe(cli);
    expect(libraryRoot(['/apps/bdpan'])).toBeNull();
    for(const paths of [[cli,root],[root,cli],['/',cli]]){
      expect(libraryRoot(paths)).toBe(root);
      expect(inLibrary(libraryRoot(paths),cli+'/clip.mp4')).toBe(false);
    }
  });
  it('requires a specific CLI grant for secondary reads and rejects unrelated siblings',()=>{
    const cli='/apps/bdpan'+root;
    expect(readableLibraries([cli,root])).toEqual([root,cli]);
    expect(readableLibraries([cli,cli])).toEqual([cli]);
    expect(readableLibraries(['/'])).toEqual([root]);
    expect(readableLibraries([root,'/apps/bdpan','/other'+root])).toEqual([root]);
    expect(readRoot([root,cli],cli+'/movie.mp4')).toBe(cli);
    expect(readRoot([root,cli],root+'/movie.mp4')).toBe(root);
    for(const path of [cli+'-copy/x.mp4',cli+'/../x.mp4','/other'+root+'/x.mp4']){
      expect(readRoot([root,cli],path)).toBeNull();
    }
    expect(readRoot([root],cli+'/movie.mp4')).toBeNull();
  });
  it('never uses unrelated authorized directories',()=>{
    expect(libraryRoot(['/Projects','/Notes'])).toBeNull();
    expect(libraryRoot([])).toBeNull();
    expect(libraryRoot(['/'])).toBe(root);
    expect(libraryRoot([root,'/Projects'])).toBe(root);
    expect(libraryRoot(['/a'+root,'/b'+root])).toBeNull();
  });
  it('allows only proper descendants and blocks directory traversal',()=>{
    expect(inLibrary(root,root)).toBe(false);
    expect(inLibrary(root,root,true)).toBe(true);
    expect(inLibrary(root,root+'/film.mp4')).toBe(true);
    expect(inLibrary(root,root+'-backup/film.mp4')).toBe(false);
    expect(inLibrary(root,root+'/../Projects/film.mp4')).toBe(false);
    expect(inLibrary(root,'/Projects/film.mp4')).toBe(false);
    const video={id:'123',name:'film.mp4',path:root+'/film.mp4',size:1,folder:false};
    expect(libraryChild(root,root,video)).toBe(true);
    expect(libraryChild(root,root+'/other',video)).toBe(false);
  });
});
