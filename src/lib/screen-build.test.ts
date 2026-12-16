import {describe,it,expect} from 'vitest';
import {generateKeyPair,SignJWT} from 'jose';
import {verifyRelease} from './screen-build';

describe('private workspace build registration',()=>{
  it('binds a short-lived Actions identity to this repository, workflow, ref and exact package',async()=>{
    const keys=await generateKeyPair('RS256');
    const fingerprint='a'.repeat(64),ref='refs/heads/main',repository='stillshadow/stillshadowWORKSPACE';
    const sign=(changes:Record<string,unknown>={})=>new SignJWT({repository,ref,repository_id:'1486825613',
      sha:'b'.repeat(40),workflow_ref:repository+'/.github/workflows/release.yml@'+ref,
      event_name:'push',runner_environment:'github-hosted',repository_visibility:'private',...changes})
      .setProtectedHeader({alg:'RS256'}).setIssuer('https://token.actions.githubusercontent.com')
      .setAudience('https://tv.stillshadow.com/api/owner/build/'+fingerprint)
      .setIssuedAt().setNotBefore('0s').setExpirationTime('5m').sign(keys.privateKey);
    const get=async()=>keys.publicKey;
    expect(await verifyRelease(await sign(),fingerprint,get)).toBe('b'.repeat(40));
    expect(await verifyRelease(await sign(),'e'.repeat(64),get)).toBe(false);
    for(const bad of [{ref:'refs/heads/test'},{repository_id:'1'},{workflow_ref:'other'},
      {repository_visibility:'public'},{event_name:'pull_request'},{runner_environment:'self-hosted'}])
      expect(await verifyRelease(await sign(bad),fingerprint,get)).toBe(false);
    expect(await verifyRelease('invalid',fingerprint,get)).toBe(false);
  });
});
