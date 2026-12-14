import {describe,it,expect} from 'vitest';
import {baiduMedia,baiduShare,parseBaidu,fileFrom,progressFrom,shareFrom} from './pan-model';
describe('影阁网盘数据边界',()=>{
 it('preserves numeric and quoted transfer IDs across nested pages',()=>{
  const page=parseBaidu('{"list":[{"fsid":18446744073709551615,"size":42},{"fsid":"9007199254740993"}],"page":1}');
  expect(fileFrom({fsid:"18446744073709551615",path:"/test.mp4"})?.id).toBe("18446744073709551615");
  expect(page).toEqual({list:[{fsid:'18446744073709551615',size:42},{fsid:'9007199254740993'}],page:1});
 });
 it('retains exact file and account IDs',()=>{
  const row=parseBaidu('{"uk":12345678901234567890,"fs_id":9876543210987654321,"path":"/video.mp4","isdir":0}');
  expect(row.uk).toBe('12345678901234567890');
  expect(fileFrom(row)?.id).toBe('9876543210987654321');
 });
 it('only accepts official share and media origins',()=>{
  expect(baiduShare('https://pan.baidu.com/s/abc')).toBeTruthy();
  expect(baiduShare('https://pan.baidu.com.evil.test/s/abc')).toBeNull();
  expect(shareFrom({platform:'quark',shareUrl:'https://pan.baidu.com/s/abc',title:'bad'})).toBeNull();
  expect(()=>baiduMedia('https://pcs.baidu.com.evil.test/v')).toThrow();
  expect(()=>baiduMedia('http://127.0.0.1/')).toThrow();
 });
 it('rejects invalid history progress',()=>{
  expect(progressFrom({id:'123',name:'x.mp4',position:25,duration:20})?.position).toBe(20);
  expect(progressFrom({id:'123',name:'x.html',position:2,duration:10})).toBeNull();
 });
});
