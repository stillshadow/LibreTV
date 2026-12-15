/** Optional, networked checks against public test streams and open films only.
 * Never prints private URLs, tickets or the member's search/watch history. */
import { measure } from '../src/lib/screen-network';
const urls=[
  'https://upload.wikimedia.org/wikipedia/commons/c/c0/Big_Buck_Bunny_4K.webm',
  'https://upload.wikimedia.org/wikipedia/commons/1/10/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm',
  'https://upload.wikimedia.org/wikipedia/commons/2/28/Elephants_Dream_%282006%29_1080p24.webm',
  'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
  'https://test-streams.mux.dev/tos_ismc/main.m3u8',
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_16x9/bipbop_16x9_variant.m3u8'
];
for(const [i,url] of urls.entries()){
  let result;
  for(let attempt=0;attempt<3;attempt++){
    result=await measure(url,AbortSignal.timeout(10000));
    if(result.sampled)break;
  }
  console.log(i+1, new URL(url).hostname, result);
}
