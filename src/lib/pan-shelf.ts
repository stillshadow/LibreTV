import { database } from './private-access';
import { favoriteRef, wrap, unwrap } from './pan-seal';
import type { PanHistory, PanShare, PanSource } from './pan-model';

const context=(account:string,kind:'favorite'|'origin',ref:string)=>JSON.stringify([account,kind,ref]);

async function shelf(){
  const db=await database();
  // Add a companion table without rewriting previously saved viewing history.
  await db.prepare('CREATE TABLE IF NOT EXISTS yingge_resources (account TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, sealed TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(account,kind,ref))').run();
  return db;
}
async function records(){
  const db=await shelf();
  await db.prepare('CREATE TABLE IF NOT EXISTS yingge_history (account TEXT NOT NULL, file_id TEXT NOT NULL, name TEXT NOT NULL, position REAL NOT NULL, duration REAL NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(account,file_id))').run();
  return db;
}

export async function favorites(account:string){
  const db=await shelf();
  const {results}=await db.prepare("SELECT ref,sealed FROM yingge_resources WHERE account=? AND kind='favorite' ORDER BY updated DESC,ref").bind(account).all<{ref:string;sealed:string}>();
  return results.map(row=>unwrap<PanShare>(context(account,'favorite',row.ref),row.sealed));
}

export async function setFavorite(account:string,share:PanShare,saved:boolean){
  const db=await shelf(),ref=favoriteRef(account,share.id);
  if(!saved){
    await db.prepare("DELETE FROM yingge_resources WHERE account=? AND kind='favorite' AND ref=?").bind(account,ref).run();
    return;
  }
  const sealed=wrap(context(account,'favorite',ref),share);
  await db.prepare("INSERT INTO yingge_resources(account,kind,ref,sealed,updated) VALUES(?,'favorite',?,?,?) ON CONFLICT(account,kind,ref) DO UPDATE SET sealed=excluded.sealed,updated=excluded.updated")
    .bind(account,ref,sealed,Date.now()).run();
}

export async function history(account:string) {
  const db=await records();
  const {results}=await db.prepare("SELECT h.file_id AS id,h.name,h.position,h.duration,h.updated,r.sealed FROM yingge_history h LEFT JOIN yingge_resources r ON r.account=h.account AND r.kind='origin' AND r.ref=h.file_id WHERE h.account=? ORDER BY h.updated DESC LIMIT 200")
    .bind(account).all<PanHistory & {sealed:string|null}>();
  return results.map(({sealed,...row})=>{
    if(sealed){
      try{return {...row,source:unwrap<PanSource>(context(account,'origin',row.id),sealed)}}
      catch{/* A damaged link should not prevent playback of a saved video. */}
    }
    return row;
  });
}

export async function saveHistory(account:string,value:Omit<PanHistory,'updated'>) {
  const db=await records(),now=Date.now();
  const progress=db.prepare('INSERT INTO yingge_history(account,file_id,name,position,duration,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(account,file_id) DO UPDATE SET name=excluded.name,position=excluded.position,duration=excluded.duration,updated=excluded.updated')
    .bind(account,value.id,value.name,value.position,value.duration,now);
  if(!value.source){await progress.run();return}
  const sealed=wrap(context(account,'origin',value.id),value.source);
  await db.batch([progress,db.prepare("INSERT OR IGNORE INTO yingge_resources(account,kind,ref,sealed,updated) VALUES(?,'origin',?,?,?)").bind(account,value.id,sealed,now)]);
}

export async function removeHistory(account:string,id:string) {
  const db=await records();
  await db.batch([
    db.prepare('DELETE FROM yingge_history WHERE account=? AND file_id=?').bind(account,id),
    db.prepare("DELETE FROM yingge_resources WHERE account=? AND kind='origin' AND ref=?").bind(account,id)
  ]);
}
