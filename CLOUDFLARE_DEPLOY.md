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
