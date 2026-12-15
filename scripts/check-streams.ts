/** Optional, networked checks against public test streams and open films only.
 * Never prints private URLs, tickets or the member's search/watch history. */
import {setTimeout as delay} from 'node:timers/promises';
import { measure } from '../src/lib/screen-network';
import { movies,extraMovies,openFilmLines,classicLines,classics,sky,skyLines } from '../src/lib/screen-open';
const urls=[
  ...[...movies,...extraMovies].flatMap(m=>openFilmLines(m).map(row=>row[1])),
  ...classics.flatMap(m=>classicLines(m).map(row=>row[1])),
  ...sky.flatMap(m=>skyLines(m.code).map(row=>row[1])),
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_16x9/bipbop_16x9_variant.m3u8'
];
const nextRead=new Map<string,number>();
const summary={playback:urls.length-1,measured:0,uhd:0,limited:0};
for(const [i,url] of urls.entries()){
  const host=new URL(url).hostname;
  let result;
  for(let attempt=0;attempt<3;attempt++){
    // Avoid exhausting a free shared archive's burst allowance.
    const wait=(nextRead.get(host)||0)-Date.now();
    if(wait>0)await delay(wait);
    result=await measure(url,AbortSignal.timeout(10000));
    nextRead.set(host,Date.now()+(result.problem==='limited'?60000:host==='upload.wikimedia.org'?3600:300));
    if(result.sampled||result.problem==='denied'||result.problem==='limited'&&attempt>=1)break;
  }
  if(i<summary.playback){
    if(result?.measured)summary.measured++;
    if(result?.measured&&(result.width||0)>=3840&&(result.height||0)>=1440)summary.uhd++;
    if(result?.problem==='limited')summary.limited++;
  }
  console.log(i+1,host,result);
}
console.log(JSON.stringify(summary));
