import type { SourceConfig } from './types';
import type { SourceSubscription, LiveSubscription } from './store';
import type { SkipMark } from './skip-marks';
import { subKeyPrefix, keyBelongsToSubscription } from './source-key';

export interface CloudSettings {
  customAPIs: SourceConfig[];
  subscriptions: SourceSubscription[];
  liveSubscriptions: LiveSubscription[];
  selectedKeys: string[];
  liveSelectedUrls: string[];
  envKeysSeen: string[];
  liveEnvKeysSeen: string[];
  envSubsSeen: string[];
  liveFavorites: string[];
  skipMarks: Record<string, SkipMark>;
  autoSkipSegments: boolean;
}
export function snapshot(s: CloudSettings): CloudSettings {
  const {customAPIs, subscriptions, liveSubscriptions, selectedKeys, liveSelectedUrls,
    envKeysSeen, liveEnvKeysSeen, envSubsSeen, liveFavorites, skipMarks, autoSkipSegments} = s;
  return {customAPIs, subscriptions, liveSubscriptions, selectedKeys, liveSelectedUrls,
    envKeysSeen, liveEnvKeysSeen, envSubsSeen, liveFavorites, skipMarks, autoSkipSegments};
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.length <= 8192;
const list = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 10000 && v.every(str);
const url = (v: unknown) => str(v) && /^https?:\/\//i.test(v);
const optional = (v: unknown, check: (v: unknown) => boolean) => v === undefined || check(v);
const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const bool = (v: unknown) => typeof v === 'boolean';
export function parseSettings(v: unknown): CloudSettings | null {
  if (!object(v) || !Array.isArray(v.customAPIs) || !Array.isArray(v.subscriptions) ||
      !Array.isArray(v.liveSubscriptions) || !object(v.skipMarks) || !bool(v.autoSkipSegments)) return null;
  if (v.customAPIs.length > 10000 || v.subscriptions.length > 10000 || v.liveSubscriptions.length > 10000) return null;
  if (!v.customAPIs.every(x => object(x) && str(x.key) && str(x.name) && url(x.url) &&
      optional(x.detail, str) && optional(x.isAdult, bool))) return null;
  if (!v.subscriptions.every(x => object(x) && url(x.url) && optional(x.name, str) &&
      optional(x.enabled, bool) && optional(x.refreshDays, number) && optional(x.lastSync, number) &&
      optional(x.lastStatus, v => v === 'ok' || v === 'error') && optional(x.lastError, str) &&
      optional(x.failStreak, number) && optional(x.lastCounts, v => object(v) && number(v.vod) && number(v.live)))) return null;
  if (!v.liveSubscriptions.every(x => object(x) && url(x.url) && optional(x.name, str) &&
      optional(x.epg, str) && optional(x.lastSync, number) && list(x.fromSubscriptions))) return null;
  for (const key of ['selectedKeys','liveSelectedUrls','envKeysSeen','liveEnvKeysSeen','envSubsSeen','liveFavorites']) {
    if (!list(v[key])) return null;
  }
  if (!Object.entries(v.skipMarks).every(([k,m]) => str(k) && object(m) && bool(m.enabled) &&
      number(m.updatedAt) && Array.isArray(m.segments) && m.segments.every(s => object(s) &&
        ['opening','middle','ending'].includes(String(s.type)) && number(s.start) && number(s.end)))) return null;
  return snapshot(v as unknown as CloudSettings);
}
export const sameSettings = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function mergeEntries<T>(base: T[] | null, local: T[], remote: T[], key: (v:T)=>string): T[] {
  const result = new Map(remote.map(v => [key(v),v]));
  const old = new Map((base ?? []).map(v => [key(v),v]));
  const current = new Map(local.map(v => [key(v),v]));
  for (const [k,v] of current) {
    if (base ? !sameSettings(old.get(k),v) : !result.has(k)) result.set(k,v);
  }
  if (base) for (const k of old.keys()) if (!current.has(k)) result.delete(k);
  return [...result.values()];
}
function mergeSet(base: string[] | null, local: string[], remote: string[]): string[] {
  return mergeEntries(base,local,remote,v=>v);
}
function initialSelection(local: string[], remote: string[], known: Set<string>) {
  return [...new Set([...remote,...local.filter(k=>!known.has(k))])];
}
/** 首次迁移合并已有来源；之后只提交相对于上次云端快照的增删改。 */
export function mergeSettings(base: CloudSettings | null, local: CloudSettings, remote: CloudSettings, knownLiveEnvUrls: string[] = []): CloudSettings {
  const known = new Set([...remote.envKeysSeen,...remote.customAPIs.map(s=>s.key)]);
  const liveKnown = new Set([...remote.liveSelectedUrls,...remote.liveSubscriptions.map(s=>s.url),...knownLiveEnvUrls]);
  // 旧版本的 custom_0 等编号在不同设备可能撞名。只在首次迁移时为冲突源分配稳定新键。
  if (!base) {
    const taken = new Map(remote.customAPIs.map(s=>[s.key,s.url]));
    const reserved = new Set([...taken.keys(),...local.customAPIs.map(s=>s.key)]);
    const renamed = new Map<string,string>();
    const sharedPrefixes = remote.subscriptions.map(s=>subKeyPrefix(s.url));
    const sharedSource = (key:string)=>sharedPrefixes.some(p=>keyBelongsToSubscription(key,p));
    const customAPIs = local.customAPIs.filter(s=>!sharedSource(s.key)).map(s=>{
      if (!taken.has(s.key) || taken.get(s.key)===s.url) return s;
      let i=0; let key=s.key+'_migrated_'+i;
      while(reserved.has(key)&&taken.get(key)!==s.url){key=s.key+'_migrated_'+(++i)}
      if(taken.get(key)===s.url)known.add(key);
      reserved.add(key);renamed.set(s.key,key);return {...s,key};
    });
    local={...local,customAPIs,selectedKeys:local.selectedKeys.filter(k=>!sharedSource(k)).map(k=>renamed.get(k)??k)};
  }
  const marks = mergeEntries(base ? Object.entries(base.skipMarks) : null,
    Object.entries(local.skipMarks),Object.entries(remote.skipMarks),v=>v[0]);
  return {
    customAPIs: mergeEntries(base?.customAPIs??null,local.customAPIs,remote.customAPIs,v=>v.key),
    subscriptions: mergeEntries(base?.subscriptions??null,local.subscriptions,remote.subscriptions,v=>v.url),
    liveSubscriptions: mergeEntries(base?.liveSubscriptions??null,local.liveSubscriptions,remote.liveSubscriptions,v=>v.url),
    selectedKeys: base ? mergeSet(base.selectedKeys,local.selectedKeys,remote.selectedKeys) : initialSelection(local.selectedKeys,remote.selectedKeys,known),
    liveSelectedUrls: base ? mergeSet(base.liveSelectedUrls,local.liveSelectedUrls,remote.liveSelectedUrls) : initialSelection(local.liveSelectedUrls,remote.liveSelectedUrls,liveKnown),
    envKeysSeen: mergeSet(base?.envKeysSeen??null,local.envKeysSeen,remote.envKeysSeen),
    liveEnvKeysSeen: mergeSet(base?.liveEnvKeysSeen??null,local.liveEnvKeysSeen,remote.liveEnvKeysSeen),
    envSubsSeen: mergeSet(base?.envSubsSeen??null,local.envSubsSeen,remote.envSubsSeen),
    liveFavorites: mergeSet(base?.liveFavorites??null,local.liveFavorites,remote.liveFavorites),
    skipMarks: Object.fromEntries(marks),
    autoSkipSegments: base && local.autoSkipSegments!==base.autoSkipSegments ? local.autoSkipSegments : remote.autoSkipSegments,
  };
}
