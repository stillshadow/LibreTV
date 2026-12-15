import {expect,it} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {EpisodeList} from '../components/pan-episodes';
import {episodes,episode,previewFolder} from './pan-episodes';
const file=(name:string)=>({name,path:'/'+name,folder:false,id:name,size:1});
it('filters non-video items and sorts mixed Chinese, numeric and seasonal episodes without changing the share',()=>{
  const files=['剧 第十二集.mp4','剧 第2话.mkv','01.mp4','剧 S02E01.ts','剧 S01E10.avi','字幕.srt','说明.txt'].map(file);
  const rows=episodes([...files,{...file('目录.mp4'),folder:true}]);
  expect(rows.map(row=>row.part?.number)).toEqual([1,2,12,10,1]);
  expect(episodes(files,true).map(row=>row.file.id)).toEqual(rows.map(row=>row.file.id).reverse());
  expect(files[0].name).toContain('十二');
});
it('only follows a single video folder and respects pagination and depth limits',()=>{
  const folder={...file('剧集'),folder:true,path:'/剧集'};
  expect(previewFolder([folder,{...folder,name:'字幕'}],0,false)).toBe('/剧集');
  expect(previewFolder([folder,file('part.mp4')],1,false)).toBe('');
  expect(previewFolder([folder,folder],0,false)).toBe('');
  expect(previewFolder([folder],2,false)).toBe('');
  expect(previewFolder([folder],0,true)).toBe('');
  expect(previewFolder([folder],-1,false)).toBe('');
});
it('renders only video rows in order with the playing episode highlighted and previous/next controls',()=>{
  const markup=renderToStaticMarkup(createElement(EpisodeList,{files:['E10.mp4','E2.mkv','info.txt'].map(file),current:'E2.mkv',play:()=>{},size:()=>''}));
  expect(markup).not.toContain('info.txt');
  expect(markup.indexOf('E2.mkv')).toBeLessThan(markup.indexOf('E10.mp4'));
  expect(markup).toContain('aria-current="true"');
  expect(markup).toContain('下一集');
});
it('handles alternate episode labels, natural ordering and resolution markers',()=>{
  expect(episode('第二季 第一百零二集.mp4')).toMatchObject({season:2,number:102});
  expect(episode('Show.EP03.1080p.mkv')?.number).toBe(3);
  expect(episode('Movie.2026.1080p.mkv')).toBeNull();
  expect(episodes([file('影片10.mp4'),file('影片2.mp4')])[0].file.name).toBe('影片2.mp4');
});
