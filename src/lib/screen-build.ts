import {createRemoteJWKSet,jwtVerify,type JWTVerifyGetKey} from 'jose';
import {database} from './private-access';
import {validFingerprint} from './screen-devices';

const issuer='https://token.actions.githubusercontent.com';
const github=createRemoteJWKSet(new URL(issuer+'/.well-known/jwks'));
const repo='stillshadow/stillshadowWORKSPACE';
const origin='https://tv.stillshadow.com';
const table='CREATE TABLE IF NOT EXISTS yingge_builds (fingerprint TEXT PRIMARY KEY,sha TEXT NOT NULL,created INTEGER NOT NULL)';
export async function verifyRelease(token:string,fingerprint:string,keys:JWTVerifyGetKey=github){
  if(!validFingerprint(fingerprint))return false;
  try{
    const {payload}=await jwtVerify(token,keys,{
      issuer,audience:origin+'/api/owner/build/'+fingerprint,algorithms:['RS256'],
      requiredClaims:['exp','iat','nbf'],maxTokenAge:'5 min',clockTolerance:10
    });
    const ref=payload.ref;
    if(payload.repository!==repo||payload.repository_id!=='1486825613'||payload.repository_visibility!=='private'||
      payload.runner_environment!=='github-hosted'||typeof ref!=='string'||
      !(ref==='refs/heads/main'||/^refs\/tags\/v\d+\.\d+\.\d+$/.test(ref))||
      payload.workflow_ref!==repo+'/.github/workflows/release.yml@'+ref||
      !['push','workflow_dispatch'].includes(String(payload.event_name))||
      typeof payload.sha!=='string'||!/^[a-f0-9]{40}$/.test(payload.sha))return false;
    return payload.sha;
  }catch{return false}
}
export async function registerRelease(token:string,fingerprint:string){
  if(process.env.YINGGE_OWNER_ORIGIN!==origin)return false;
  const sha=await verifyRelease(token,fingerprint);
  if(!sha)return false;
  const db=await database();
  await db.prepare(table).run();
  await db.prepare('INSERT OR IGNORE INTO yingge_builds(fingerprint,sha,created) VALUES(?,?,?)')
    .bind(fingerprint,sha,Date.now()).run();
  return true;
}
export async function approvedRelease(fingerprint:string){
  if(process.env.YINGGE_OWNER_ORIGIN!==origin)return false;
  try{
    const db=await database();
    return !!await db.prepare('SELECT 1 FROM yingge_builds WHERE fingerprint=?').bind(fingerprint).first();
  }catch{return false}
}
