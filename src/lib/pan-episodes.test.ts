import {expect,it} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {EpisodeList} from '../components/pan-episodes';
import {episodes,episode,episodeGroups} from './pan-episodes';
const file=(name:string)=>({name,path:'/'+name,folder:false,id:name,size:1});
it('filters non-video items and sorts mixed Chinese, numeric and seasonal episodes without changing the share',()=>{
  const files=['剧 第十二集.mp4','剧 第2话.mkv','01.mp4','剧 S02E01.ts','剧 S01E10.avi','字幕.srt','说明.txt'].map(file);
  const rows=episodes([...files,{...file('目录.mp4'),folder:true}]);
  expect(rows.map(row=>row.part?.number)).toEqual([1,2,12,10,1]);
  expect(episodes(files,true).map(row=>row.file.id)).toEqual(rows.map(row=>row.file.id).reverse());
  expect(files[0].name).toContain('十二');
});
it('orders videos using their parent season unless the filename specifies one',()=>{
  const rows=episodes(['第二季/02.mp4','Season 1/10.mp4','第二季/S03E05.mp4','第二季/01.mp4'].map(path=>({...file(path.split('/')[1]),path:'/'+path})));
  expect(rows.map(row=>row.part?.label)).toEqual(['S1 · 第 10 集','S2 · 第 1 集','S2 · 第 2 集','S3 · 第 5 集']);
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
it('keeps TrueHD 7.1 in the original feature film name, without a label, season or episode search hit',()=>{
  const name='Fixture Adventure.2015.2160p.BluRay.Remux.HEVC.HDR10.Dolby TrueHD.7.1.Atmos.mkv';
  const film={...file(name),size:40*1024**3};
  expect(episode(name)).toBeNull();
  expect(episodeGroups([film],false,'第7集')).toEqual([]);
  expect(episodeGroups([film],false,'Adventure 7.1')[0].rows[0]).toEqual({file:film,part:null});
  const markup=renderToStaticMarkup(createElement(EpisodeList,{files:[film],play:()=>{},size:()=>''}));
  expect(markup).toContain(name);expect(markup).not.toMatch(/第 7 集|选集|下一集|按文件名显示/);
});
it.each([
  'Feature.7.1.Atmos.mkv','A.DTS-HD.MA.5.1.1080p.mkv','片名 [FLAC 2.0] 4K.mp4',
  'Title.DDP5.1.HEVC.mp4','ABC.2025-07-19.4k.mkv','Title.10.bit.60.fps.HDR.mkv',
  '片名.8.7分.mkv','Title.7.1GB.x264.mp4','中文片名 7 终章.2015.mkv',
  'Feature 7.mkv','片名 2.1080p.mp4','[7] 演唱会 4K.mkv','E3D电影.mp4','007.mp4',
  '1920x1080.mkv','Part 07.mp4','第七集团.mp4','[4K] Film.2025.HEVC.7.1.4.mkv'
])('does not manufacture episodes from release metadata or film titles in %s',name=>{
  expect(episode(name)).toBeNull();
  expect(episodes([file(name)])[0].part).toBeNull();
});
it('accepts explicit markers ahead of audio, release years and season hints',()=>{
  for(const name of ['节目 第七话.7.1.mkv','测试 EP07.2025.7.1.mkv','戏剧 第０７集.mp4','剧.Episode 7.DDP5.1.mkv'])
    expect(episode(name)?.number).toBe(7);
  expect(episode('Show.S02E03.TrueHD.7.1.Atmos.mkv')).toMatchObject({season:2,number:3});
  expect(episode('Show.1x07.1080p.mkv')).toMatchObject({season:1,number:7});
  expect(episode('S2E04.mkv','/第三季/S2E04.mkv')).toMatchObject({season:2,number:4});
  expect(episode('07.mp4','/第三季/07.mp4')).toMatchObject({season:3,number:7});
  expect(episode('第〇七集.mp4')).toMatchObject({number:7});
});
it('uses sibling evidence before applying a search, never mixing directories or editions',()=>{
  const numbered=['01','02','03'].map(n=>file('同一剧名 - '+n+'.1080p.mkv'));
  expect(episodeGroups(numbered,false,'第2集')[0].rows[0].part?.number).toBe(2);
  expect(episodes(numbered,false,'电影三部曲').every(r=>r.part===null)).toBe(true);
  expect(episodes(numbered.map((f,n)=>({...f,path:'/目录'+n+f.path}))).every(r=>r.part===null)).toBe(true);
  expect(episodes([file('01.mp4'),file('01.mkv')]).every(r=>r.part===null)).toBe(true);
  expect(episodes([file('07.mp4')],false,'节目第二季')[0].part?.season).toBe(2);
  expect(episodes([file('7.mp4')])[0].part).toBeNull();
  expect(episodes(['5.mp4','6.mp4','7.mp4'].map(file)).map(r=>r.part?.number)).toEqual([5,6,7]);
  expect(episodes(['剧名.09.HDR.mkv','剧名.10.HDR.mkv'].map(file)).map(r=>r.part?.number)).toEqual([9,10]);
  expect(episodes(['EP06.mp4','无关作品 07.mkv'].map(file)).map(r=>r.part?.number)).toEqual([6,undefined]);
  expect(episodeGroups([file('S01E07.mp4')],false,'','',true)[0].rows[0].part).toBeNull();
});
