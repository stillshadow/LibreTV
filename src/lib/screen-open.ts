// Open movies and their credits are listed in public/open-films.txt. The name
// of a release is never used to assign its quality tier.
type Movie={
  id:string;title:string;alias:string;type:string;year:string;video:string;version:number;summary:string;
  tags?:string;path?:string;alt?:string;extra?:[string,string][];
};
export const extraMovies:Movie[]=[
  {id:'charge',title:'电荷',alias:'CHARGE',type:'动画',tags:'动画 科幻 动作 惊悚',year:'2022',
   summary:'在一座废弃工厂里，父亲想偷走一块电池，却惊动了守在黑暗中的机器人。',path:'7/7a/Charge_-_Blender_Open_Movie-full_movie.webm',
   video:'020223f7-9721-4288-afab-71594f8d2411',version:1608},
  {id:'singularity',title:'奇点',alias:'Singularity',type:'动画',tags:'动画 科幻 奇幻',year:'2026',
   summary:'在手绘质感的未来世界，一段穿行于沙尘与机械之间的追逐逐渐失去重力。',path:'f/f2/SINGULARITY_-_Blender_Open_Movie-full_movie.webm',
   video:'f91fd74e-a81f-48ec-b92b-c9504ac46e31',version:1080},
  {id:'dweebs',title:'小狗的日常',alias:'The Daily Dweebs',type:'动画',tags:'动画 喜剧',year:'2017',
   summary:'一只小狗和一颗网球，在公园里上演一场意外连连的追逐。',path:'b/b2/The_Daily_Dweebs_-_Blender_Open_Movie-full_movie.webm',
   video:'7b2eff2a-35f2-4403-9d88-d0dd6e4b5ba1',version:1080},
  {id:'wing',title:'飞起来！',alias:'WING IT!',type:'动画',tags:'动画 科幻 喜剧 冒险',year:'2023',
   summary:'工程师面对一只渴望飞天的猫，一场发射计划逐渐失控。',path:'3/38/WING_IT%21_-_Blender_Open_Movie-full_movie.webm',
   video:'9178581e-4d24-4a67-adf2-a30eadfaf32f',version:1080},
  {id:'sprite',title:'精灵惊魂',alias:'Sprite Fright',type:'动画',tags:'动画 惊悚 喜剧',year:'2021',
   summary:'几个少年闯入森林露营，看上去友好的小精灵其实另有打算。',path:'7/76/Sprite_Fright_-_Blender_Open_Movie-full_movie.webm',
   video:'a69d68a5-a0e0-4a80-9d66-49f093c97aaf',version:804},
  {id:'coffee',title:'咖啡快跑',alias:'Coffee Run',type:'动画',tags:'动画 爱情 剧情',year:'2020',
   summary:'一杯咖啡唤醒旧日回忆，女孩沿着自己的情感轨迹一路奔跑。',path:'3/3f/Coffee_Run_-_Blender_Open_Movie-full_movie.webm',
   video:'ff8fe61b-026f-4f07-b66b-2a790d6f6ab1',version:804},
  {id:'hero',title:'英雄',alias:'HERO',type:'动画',tags:'动画 动作 冒险',year:'2018',
   summary:'一名剑客在手绘的小镇遭遇围攻，二维笔触勾勒出立体的追逐空间。',path:'a/a9/HERO_-_Blender_Open_Movie-full_movie.webm',
   video:'6c79205c-bd3a-42b5-a8a2-ce7a2a166154',version:536},
  {id:'llama2',title:'安第斯山的羊驼 2',alias:'Caminandes 2: Gran Dillama',type:'动画',tags:'动画 喜剧 冒险',year:'2013',
   summary:'围栏的另一头有一片新鲜绿草，羊驼决定想出办法越过去。',path:'8/8b/Caminandes%2C_Gran_Dillama_-_Blender_Foundation.webm',
   video:'fb70d459-48d2-4db5-adba-813c84f9200a',version:1080}
];
export const movies:Movie[]=[
  {id:'bunny',title:'大雄兔',alias:'Big Buck Bunny',tags:'大兔子 桃子 肥兔子 喜剧 冒险',type:'动画',year:'2008',
   summary:'草地上的午睡被三只爱捉弄人的小动物打断。温和的大兔子准备好了一场反击。',
   video:'6402b77c-b61f-4a06-96ca-c8420a2becf4',version:1080,
   path:'c/c0/Big_Buck_Bunny_4K.webm',alt:'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
   extra:[['Sunflower · MP4','https://archive.org/download/big-buck-bunny-2008-4k-60fps/bbb_sunflower_2160p_60fps_normal.mp4'],['Sunflower · WebM','https://archive.org/download/big-buck-bunny-1440p-60-fps-vp-8/Big%20Buck%20Bunny%201440p%2060FPS%20VP8.webm']]},
  {id:'steel',title:'钢铁之泪',alias:'Tears of Steel',tags:'动作 爱情',type:'科幻片',year:'2012',
   summary:'未来的阿姆斯特丹，一群科学家和战士尝试重现一次告别，寻找化解机器人危机的机会。',
   video:'8533ea43-4271-4a57-9694-e9d0b35e1aa1',version:800,
   path:'1/10/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm',alt:'https://test-streams.mux.dev/tos_ismc/main.m3u8'},
  {id:'dream',title:'大象之梦',alias:'Elephants Dream',tags:'科幻 悬疑',type:'动画',year:'2006',
   summary:'两个人在不断变形的机械世界里穿行，对眼前的事物有着截然不同的理解。',
   video:'cccc3e60-0291-4ecc-aa56-39b2e2c7d0d5',version:720,
   path:'2/28/Elephants_Dream_(2006)_1080p24.webm'},
  {id:'sintel',title:'辛特尔',alias:'Sintel',tags:'寻龙记 冒险 奇幻 动作',path:'f/f1/Sintel_movie_4K.webm',type:'动画',year:'2010',
   summary:'为了找回曾经救下的小龙，少女辛特尔独自踏上漫长的旅途。',
   video:'0eb052d0-fd51-43e6-aa33-ecdbf77a5d40',version:818},
  {id:'spring',title:'春天',alias:'Spring',tags:'春之使者 奇幻 冒险',path:'a/a5/Spring_-_Blender_Open_Movie.webm',type:'动画',year:'2019',
   summary:'牧羊女孩带着小狗走进薄雾，唤醒沉睡的自然精灵。',
   video:'3d95fb3d-c866-42c8-9db1-fe82f48ccb95',version:804},
  {id:'glass',title:'半杯水',alias:'Glass Half',tags:'玻璃杯 喜剧',path:'0/02/Glass_Half_-_Blender_Open_Movie-full_movie.webm',type:'动画',year:'2015',
   summary:'两位艺术爱好者站在同一幅画前，谁也说服不了谁。',
   video:'64222c8a-c4c7-4b3b-9850-7fb2078edcf6',version:1080},
  {id:'llamigos',title:'安第斯山的羊驼 3',alias:'Caminandes 3: Llamigos',tags:'羊驼历险记 喜剧 冒险',type:'动画',year:'2016',
   summary:'为了一颗美味的浆果，一只羊驼遇上了难缠的小企鹅。',
   video:'23f3ef79-15dc-44c5-aa45-cf92e78a4509',version:1080},
  {id:'cosmos',title:'宇宙洗衣机',alias:'Cosmos Laundromat',tags:'宇宙洗衣店 奇幻 剧情',path:'3/36/Cosmos_Laundromat_-_First_Cycle_-_Official_Blender_Foundation_release.webm',type:'动画',year:'2015',
   summary:'孤岛上的绵羊收到一份奇怪的礼物，有机会体验另一种生命。',
   video:'f507dfdc-e73e-45a4-9778-d758cbe1ce96',version:804}
];
type Classic=Omit<Movie,'video'|'version'> & {path:string;credit:string;poster?:string;alternate?:boolean};
export const classics:Classic[]=[
  {id:'smalltown',title:'小城之春',alias:'Spring in a Small Town',year:'1948',type:'爱情片',tags:'剧情',
   summary:'江南小城的残墙之内，玉纹在病弱丈夫与意外重逢的旧爱之间守住沉默。',credit:'文华影业 · 费穆',
   path:'0/0c/《小城之春》1948年.webm'},
  {id:'angel',poster:'angelposter.webp',title:'马路天使',alias:'Street Angel',year:'1937',type:'剧情片',tags:'喜剧 爱情',
   summary:'上海弄堂里，卖唱的小红和吹鼓手小陈隔窗相望，一场变故打破了邻里的欢声笑语。',credit:'明星影片公司 · 袁牧之',
   path:'7/7a/Street_Angel_%281937%29.webm'},
  {id:'sparrows',poster:'sparrowsposter.jpg',title:'乌鸦与麻雀',alias:'Crows and Sparrows',year:'1949',type:'剧情片',tags:'喜剧',
   summary:'一栋上海弄堂里的房子面临易主，住户们从各自盘算到共同想办法。',credit:'昆仑影业 · 郑君里',
   path:'1/19/1080P高清修复《乌鸦与麻雀》1949年_中国经典老电影.webm'},
  {id:'front',title:'无形的战线',alias:'The Invisible Front',year:'1949',type:'悬疑片',tags:'剧情',
   summary:'城市里的破坏活动接连发生，一场循线索追踪的较量悄然展开。',credit:'东北电影制片厂 · 伊明',
   path:'c/ca/《无形的战线》1949.webm'},
  {id:'stay',title:'留下他打老蒋吧',alias:'Leave Him to Fight Chiang',year:'1948',type:'剧情片',tags:'喜剧',
   summary:'动荡岁月里的乡村故事，善意与误解让一次救助变得一波三折。',credit:'东北电影制片厂',
   path:'c/c0/《留下他打老蒋吧》1948年.webm',alternate:true},
  {id:'nosferatu',title:'诺斯费拉图',alias:'Nosferatu',year:'1922',type:'惊悚片',tags:'悬疑 奇幻',
   summary:'一笔远方的房产交易，将年轻的经纪人带进了伯爵阴森的古堡。',credit:'F. W. Murnau · Prana Film',
   path:'7/78/Nosferatu_%281922%29.webm',alternate:true},
  {id:'general',poster:'generalposter.jpg',title:'将军号',alias:'The General',year:'1926',type:'喜剧片',tags:'冒险 动作 爱情',
   summary:'心爱的机车和恋人同时失踪，一名火车司机踏上笑料不断的追逐之旅。',credit:'Buster Keaton / Clyde Bruckman',
   path:'e/ee/The_General_%281926%29.webm',alternate:true},
  {id:'sherlock',poster:'sherlockposter.jpg',title:'福尔摩斯二世',alias:'Sherlock Jr.',year:'1924',type:'喜剧片',tags:'悬疑 奇幻 爱情',
   summary:'放映员梦见自己走进银幕，在飞快切换的场景中化身名侦探。',credit:'Buster Keaton',
   path:'9/95/Sherlock_Jr._%281924%29.webm',alternate:true},
  {id:'safety',poster:'safetyposter.jpg',title:'安全至下',alias:'Safety Last!',year:'1923',type:'喜剧片',tags:'冒险 动作 爱情',
   summary:'百货店员为吸引顾客策划徒手登楼，一连串意外让他亲自挂上了高楼外的大钟。',credit:'Fred C. Newmeyer / Sam Taylor',
   path:'e/ef/Safety_Last%21_%281923%29_by_Fred_C._Newmeyer.webm'}
];
export const sky=[
  {id:'sky0',title:'宇宙的前排座位',alias:'Front-row view of the Universe',year:'2019',code:'uhd-cm-alma-pan2',
   summary:'1 分 48 秒 · 智利高原上，繁星沿着射电望远镜的轮廓流转。',credit:'ESO/C. Malin (christophmalin.com)'},
  {id:'sky1',title:'飞越阿塔卡马',alias:'Drone flight over ALMA',year:'2016',code:'alma-droneaerial2015a',
   summary:'4 分 28 秒 · 航拍视角穿过阿塔卡马沙漠中的望远镜阵列。',credit:'ESO/ Liam Young'},
  {id:'sky2',title:'天文馆的诞生',alias:'A Supernova in progress!',year:'2018',code:'es-drone-2017a',
   summary:'4 分 10 秒 · 从空中观察欧洲南方天文台超新星天文馆的建造过程。',credit:'S. Lowery/ESO'}
];
export function classicLines(movie:Classic){
  const path=movie.path,host='https://upload.wikimedia.org/wikipedia/commons/';
  const rows:[string,string][]=[['原版 · WebM',host+path]];
  if(movie.alternate)rows.push(['兼容版 · WebM',host+'transcoded/'+path+'/'+path.split('/').at(-1)+'.1080p.vp9.webm']);
  return rows;
}
export function skyLines(code:string):[string,string][]{
  const cdn='https://cdn.eso.org/videos/';
  return [['原版 · MP4',cdn+'ultra_hd/'+code+'.mp4'],['轻量版 · MP4',cdn+'hd_1080p25_screen/'+code+'.mp4']];
}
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
