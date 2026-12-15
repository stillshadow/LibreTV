import {expect,it,vi} from 'vitest';
import {favoriteRef,wrap,unwrap} from './pan-seal';

it('keeps share identifiers, titles and codes private and binds each seal to the account and purpose',()=>{
  vi.stubEnv('PROXY_SECRET','fixture-key');
  try{
    const share={id:'1private-link',url:'https://pan.baidu.com/s/1private-link',password:'aB12',title:'第一季'};
    const ref=favoriteRef('alice',share.id);
    expect(ref).not.toContain(share.id);
    expect(favoriteRef('bob',share.id)).not.toBe(ref);
    const context=JSON.stringify(['alice','favorite',ref]),sealed=wrap(context,share);
    expect(sealed).not.toEqual(wrap(context,share));
    const bytes=Buffer.from(sealed,'base64url');
    for(const value of Object.values(share))expect(bytes.includes(Buffer.from(value))).toBe(false);
    expect(unwrap(context,sealed)).toEqual(share);
    expect(()=>unwrap(JSON.stringify(['bob','favorite',ref]),sealed)).toThrow();
    expect(()=>unwrap(JSON.stringify(['alice','origin',ref]),sealed)).toThrow();
    bytes[bytes.length-1]^=1;
    expect(()=>unwrap(context,bytes.toString('base64url'))).toThrow();
  }finally{vi.unstubAllEnvs()}
});
