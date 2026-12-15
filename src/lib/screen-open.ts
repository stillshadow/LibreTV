// Open movies and their credits are listed in public/open-films.txt. The name
// of a release is never used to assign its quality tier.
type Movie={
  id:string;title:string;alias:string;type:string;year:string;video:string;version:number;summary:string;
  tags?:string;artwork?:string;path?:string;alt?:string;extra?:[string,string][];
};
export const movies:Movie[]=[
  {id:'bunny',title:'大雄兔',alias:'Big Buck Bunny',tags:'大兔子 桃子 肥兔子',type:'动画',year:'2008',
   summary:'草地上的午睡被三只爱捉弄人的小动物打断。温和的大兔子准备好了一场反击。',
   artwork:'92/96/9296b1255fff3ef0e25da43f70616349_m.webp',video:'6402b77c-b61f-4a06-96ca-c8420a2becf4',version:1080,
   path:'c/c0/Big_Buck_Bunny_4K.webm',alt:'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
   extra:[['Sunflower · MP4','https://archive.org/download/big-buck-bunny-2008-4k-60fps/bbb_sunflower_2160p_60fps_normal.mp4'],['Sunflower · WebM','https://archive.org/download/big-buck-bunny-1440p-60-fps-vp-8/Big%20Buck%20Bunny%201440p%2060FPS%20VP8.webm']]},
  {id:'steel',title:'钢铁之泪',alias:'Tears of Steel',type:'科幻片',year:'2012',
   summary:'未来的阿姆斯特丹，一群科学家和战士尝试重现一次告别，寻找化解机器人危机的机会。',
   artwork:'3c/83/3c833d978e7de4b58eaa1a12be541664_m.webp',video:'8533ea43-4271-4a57-9694-e9d0b35e1aa1',version:800,
   path:'1/10/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm',alt:'https://test-streams.mux.dev/tos_ismc/main.m3u8'},
  {id:'dream',title:'大象之梦',alias:'Elephants Dream',type:'动画',year:'2006',
   summary:'两个人在不断变形的机械世界里穿行，对眼前的事物有着截然不同的理解。',
   artwork:'04/77/0477dfea1d88a94ba1a75f99f433b8f6_m.webp',video:'cccc3e60-0291-4ecc-aa56-39b2e2c7d0d5',version:720,
   path:'2/28/Elephants_Dream_(2006)_1080p24.webm'},
  {id:'sintel',title:'辛特尔',alias:'Sintel',tags:'寻龙记',type:'动画',year:'2010',
   summary:'为了找回曾经救下的小龙，少女辛特尔独自踏上漫长的旅途。',
   video:'0eb052d0-fd51-43e6-aa33-ecdbf77a5d40',version:818},
  {id:'spring',title:'春天',alias:'Spring',tags:'春之使者',type:'动画',year:'2019',
   summary:'牧羊女孩带着小狗走进薄雾，唤醒沉睡的自然精灵。',
   video:'3d95fb3d-c866-42c8-9db1-fe82f48ccb95',version:804},
  {id:'glass',title:'半杯水',alias:'Glass Half',tags:'玻璃杯',type:'动画',year:'2015',
   summary:'两位艺术爱好者站在同一幅画前，谁也说服不了谁。',
   video:'64222c8a-c4c7-4b3b-9850-7fb2078edcf6',version:1080},
  {id:'llamigos',title:'安第斯山的羊驼 3',alias:'Caminandes 3: Llamigos',tags:'羊驼历险记',type:'动画',year:'2016',
   summary:'为了一颗美味的浆果，一只羊驼遇上了难缠的小企鹅。',
   video:'23f3ef79-15dc-44c5-aa45-cf92e78a4509',version:1080},
  {id:'cosmos',title:'宇宙洗衣机',alias:'Cosmos Laundromat',tags:'宇宙洗衣店',type:'动画',year:'2015',
   summary:'孤岛上的绵羊收到一份奇怪的礼物，有机会体验另一种生命。',
   video:'f507dfdc-e73e-45a4-9778-d758cbe1ce96',version:804}
];
export function openFilmLines(movie:Movie){
  const rows:[string,string][]=[...(movie.extra||[])];
  const host='https://upload.wikimedia.org/wikipedia/commons/';
  if(movie.path&&movie.id!=='bunny')rows.push(['开放电影原版',host+movie.path]);
  rows.push(['Blender · MP4','https://video.blender.org/object-storage/web_videos/'+movie.video+'-'+movie.version+'.mp4']);
  if(movie.path&&movie.id==='bunny')rows.push(['开放电影原版',host+movie.path]);
  if(movie.alt)rows.push(['自适应 HLS',movie.alt]);
  if(movie.path&&movie.id==='dream'){
    const path=movie.path.replace('(','%28').replace(')','%29');
    rows.push(['WebM 兼容版',host+'transcoded/'+path+'/'+path.split('/').at(-1)+'.1080p.vp9.webm']);
  }
  return rows;
}
