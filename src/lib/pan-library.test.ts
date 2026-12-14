import {describe,it,expect} from 'vitest';
import {libraryRoot,inLibrary,libraryChild,LIBRARY_NAME} from './pan-model';
describe('dedicated cinema directory',()=>{
  const root='/'+LIBRARY_NAME;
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
