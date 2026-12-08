export function subKeyPrefix(url: string): string {
  let h = 5381;
  for (let i = 0; i < url.length; i++) h = ((h << 5) + h + url.charCodeAt(i)) >>> 0;
  return `sub_${h.toString(36)}`;
}

/**
 * 判断源 key 是否属于指定订阅。
 * 不能直接 startsWith(prefix)：两个不同订阅的 hash36 可能恰好互为前缀
 * （如 sub_1a 与 sub_1a2b），此时会误删/误替换另一个订阅的源。
 * key 的完整形态是 `${prefix}_${i}`，因此要求前缀后紧跟分隔符。
 */
export function keyBelongsToSubscription(key: string, prefix: string): boolean {
  return key === prefix || key.startsWith(`${prefix}_`);
}
