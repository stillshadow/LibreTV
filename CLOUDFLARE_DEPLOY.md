# Cloudflare Workers deployment

This fork is configured for `https://tv.stillshadow.com` using OpenNext for Cloudflare.

## Workers Builds settings

- Worker name: `libretv-stillshadow`
- Production branch: `main`
- Build command: leave empty
- Deploy command: `npm run deploy`

## Runtime secrets

Configure these in **Workers & Pages → libretv-stillshadow → Settings → Variables and Secrets**:

- `PASSWORD`: required LibreTV login password
- `PROXY_SECRET`: required random session-signing secret
- `DEFAULT_SOURCES`: the non-adult source JSON array

`COOKIE_SECURE=true`, request timeouts, retry count, and debug mode are already defined as
non-secret values in `wrangler.jsonc`.

Do not commit secret values or source URLs to GitHub.

The `wrangler.jsonc` custom-domain route creates the DNS record and TLS certificate for
`tv.stillshadow.com` when the Worker is first deployed.

## Cross-device viewing history

The Worker is bound to D1 as `HISTORY_DB` (database `libretv-history`).
All devices authenticated with the existing site password share the same viewing
history and per-episode progress. No new secret is needed. The authenticated
sync endpoint creates its table on first use; alternatively apply the idempotent
migration in advance:

```sh
npx wrangler d1 migrations apply libretv-history --remote
```

The IndexedDB v4 upgrade queues existing local history and progress for migration.
Legacy rows cannot overwrite a normal cloud write or resurrect a cloud deletion.
The client saves locally first, sends pending changes about every 15 seconds when
visible, pulls at login/focus/opening history, and attempts immediate sync on
pause, completion or deletion. Failed requests leave the queue intact. Conflicts
use device timestamps (keep device clocks accurate); delete wins at equal time.
Single-item deletion removes the history entry but retains episode progress,
matching the original UI; clearing all history also clears all progress.
The local list remains limited to 100 recent titles. Cloud tombstones are retained.
Non-Cloudflare installations without a binding continue to work locally.

## 影阁放映厅

- `/` 允许访客直接观看上架影片。内置短片来自 Blender Foundation，署名、来源和许可在 [影片说明](public/screening/CREDITS.txt)。播放位置仅保存在当前浏览器。
- `/?view=manage` 使用已有站点密码和会话控制公开片单。持有该密码或有效会话的人可以管理片单，请勿把密码发给访客。可添加已获公开播放授权的永久 HTTPS MP4/WebM 直链、置顶或下架。下架只移出列表，不能撤回原始 URL。源站需要支持浏览器直接播放和 Range 请求。
- 片单独立保存在 D1 的 `yingge_screening` 表，首次访问时建表。每次保存比较版本号，冲突后重新读取。只在用户选择外部影片后由浏览器直连，不由服务端代理。
- `/?view=library` 保留站点登录、个人百度网盘授权、手动转存和按账号隔离的观看历史。只有明确授权的影视目录可以读取，转存影视库始终只读。网盘令牌、搜索、分享码、目录和私人视频不会进入放映厅。旧版入口为 `/?legacy=1`。
