/** Optional, networked checks against public test streams and open films only.
 * Never prints private URLs, tickets or the member's search/watch history. */
import { measure } from '../src/lib/screen-network';
import { movies,openFilmLines } from '../src/lib/screen-open';
const urls=[
  ...movies.flatMap(m=>openFilmLines(m).map(row=>row[1])),
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_16x9/bipbop_16x9_variant.m3u8'
];
for(const [i,url] of urls.entries()){
  let result;
  for(let attempt=0;attempt<3;attempt++){
    result=await measure(url,AbortSignal.timeout(10000));
    if(result.sampled||result.problem==='limited'||result.problem==='denied')break;
  }
  console.log(i+1, new URL(url).hostname, result);
}
