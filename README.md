# Worker Links

API-only short links on one Cloudflare Worker and Workers KV, with D1 daily
click counters and a private CLI report. No dashboard or destination fetch on
the redirect path. Fork of
[Erisa/worker-links](https://github.com/Erisa/worker-links), under the MIT license.

- Create one or up to 100 random short links for the same destination per request.
- Protect admin endpoints with a Worker secret.
- Redirect regular visitors immediately with HTTP 302: one KV read, no interstitial.
- Show social crawlers a large **Continue here** preview image with Open Graph and
  Twitter Card metadata. Facebook, X, LinkedIn, WhatsApp, Telegram, Discord, Slack,
  and several other preview clients are recognized.
- Keep the original header-based create, bulk create, update, delete, and list APIs.
- View click totals, daily trends, and top links with `npm run stats`.

## Deploy

Requires Node.js 22+ and a Cloudflare account with Workers KV enabled.

Production uses `https://short.dudutools.store`, Worker `worker-links`, and the
existing KV namespace in `wrangler.toml`. The generated production admin secret
is stored as an encrypted Worker secret. A local copy is in the Git-ignored
`.env.worker-links.local`; never commit or publish that file.

1. Install dependencies and sign in:

   ```sh
   npm ci
   npx wrangler login
   ```

2. For a separate installation, create a KV namespace. Skip this step when
   redeploying the existing production service:

   ```sh
   npm run createkv
   ```

   Update `account_id`, the custom domain route, and the namespace `id` in
   `wrangler.toml` for the target account. The namespace binding must be named
   `KV`. Do not reuse another person's namespace ID.

3. For a new installation or secret rotation, set a long, random admin secret
   using Wrangler's interactive prompt. Existing deployments retain their secret:

   ```sh
   npm run addsecret
   ```

   This creates `WORKERLINKS_SECRET`. Never commit its value or put it in
   `wrangler.toml`.

4. Set up the analytics database using **Statistics Setup** below. Apply the
   remote migration before deploying the analytics-enabled Worker.

5. Validate and deploy:

   ```sh
   npm run typecheck
   npm run build
   npm run deploy
   ```

   The checked-in configuration uses the Custom Domain `short.dudutools.store`
   with `workers.dev` and preview URLs disabled. Use a public HTTPS hostname for
   production social previews.

## Quick Create Command

From the repo folder, run this command and paste the destination URL when prompted:

```sh
npm run link
```

Or pass the URL directly, with an optional count from 1 to 100:

```sh
npm run link -- "https://example.com/your-page"
npm run link -- "https://example.com/your-page" 5
```

The command creates production links at `https://short.dudutools.store` and prints
each short URL on its own line. It reads `WORKERLINKS_SECRET` from your environment
first, otherwise from the repo's Git-ignored `.env.worker-links.local`. No deploy
or Cloudflare login is needed. Keep the secret file private. New links can take
60 seconds or more to propagate.

Requires Node.js 22+; no additional dependencies. For usage, run
`npm run link -- --help`.

## Admin Statistics

From the repo folder, request the latest seven calendar days, including today:

```sh
npm run stats
npm run stats -- --days 30
npm run stats -- --days 30 --link /your-slug
npm run stats -- --help
```

Reports show total clicks for the selected period, zero-filled daily counts,
and the top ten link paths (counts descending, path ascending for ties). The
optional link filter applies to every total. `--days` accepts 1 through 365;
`--link` requires a normalized path such as `/offer`, `/folder/offer`, or `/`.
Days use **Asia/Bangkok** (UTC+07:00); today's count is partial.

The CLI uses the same production origin and secret lookup as `npm run link`:
`WORKERLINKS_SECRET` from the environment first, then `.env.worker-links.local`.
Statistics require the setup and deployment below; the CLI does not create a
database or deploy anything.

### Statistics Setup

Production uses the existing `worker-links-analytics` D1 database configured in
`wrangler.toml`. When redeploying production, skip database creation and keep
its configured ID; apply any pending remote migrations before deployment.

1. For a separate installation, create a D1 database once:

   ```sh
   npx wrangler d1 create worker-links-analytics
   ```

   Replace `database_id` under `[[d1_databases]]` in `wrangler.toml` with the
   returned UUID for your account. Keep binding `ANALYTICS_DB`. For an existing
   installation, reuse its database ID instead of creating another database.

2. Apply migrations locally for development, and remotely before deployment:

   ```sh
   npx wrangler d1 migrations apply ANALYTICS_DB --local
   npx wrangler d1 migrations apply ANALYTICS_DB --remote
   ```

   Local development uses isolated local KV and D1 storage; these commands do
   not copy existing production link mappings into local KV.

3. Generate bindings, validate, and deploy:

   ```sh
   npm run types
   npm run typecheck
   npm run build
   npm run deploy
   ```

Only successful ordinary `GET` redirects count. `HEAD`, recognized social
previews, missing/invalid links, assets, and admin endpoints do not count.
Repeated visits count separately; these are not unique visitors or guaranteed
human visits. Unknown bots may count as clicks.

Each counted redirect schedules an atomic D1 increment in the background.
Redirects do not wait for D1; write failures are logged as
`analytics_write_failed` without blocking visitors, so statistics are
best-effort and may lag or miss clicks. Missing analytics bindings disable
tracking and return 503 from the statistics API. Query failures log
`analytics_read_failed` and return a sanitized 503 response. Existing log
sampling still applies; monitor these event names after deployment.

Only Bangkok date, link path, and count are stored, with no IP, user agent,
referrer, destination, or query string. Daily rows are retained without automatic
expiry. Counts begin after deployment; KV has no historical click data to
backfill. Existing links need no migration. Updating or deleting links keeps
their counts, and reusing a path continues the same history.

## Local Development

Copy `.dev.vars.example` to `.dev.vars`, replace the placeholder with a local
secret, and run `npm run dev`. `.dev.vars` is ignored by Git. Wrangler uses local
KV storage during development; no production KV writes are needed. Apply the
local D1 migration from **Statistics Setup** before testing statistics.

Previous versions tracked `.dev.vars` in Git. If a real secret was committed,
rotate it: deleting the file does not remove it from Git history.

## API

Examples use `https://short.example` as the Worker hostname and `$SECRET` as the
admin secret. Use the hostname where links should be shared when calling create
endpoints: returned URLs and social metadata use the request's origin.

Send `Authorization: Bearer <secret>` on every admin request. The original
`Authorization: <secret>` format is also accepted. Missing or incorrect tokens
return 401. Admin requests return 503 if `WORKERLINKS_SECRET` is unset or empty;
existing public links still work.

### Generate Links

```sh
curl -X POST https://short.example/api/links \
  -H "Authorization: Bearer $SECRET" \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com/destination","count":3}'
```

HTTP 201:

```json
{
	"url": "https://example.com/destination",
	"links": [
		"https://short.example/Ab7xK2mN9pQ4",
		"https://short.example/Cd8yL3nP0rS5",
		"https://short.example/Ef9zM4pQ1tU6"
	]
}
```

`count` defaults to 1 and must be an integer from 1 to 100. Slugs use 12 random
URL-safe characters from `crypto.getRandomValues`; existing KV keys and other
slugs in the same batch are checked before writing. KV has no atomic
create-if-absent operation, so this is not a strict cross-request uniqueness lock.

JSON request bodies are limited to 256 KiB; larger bodies return HTTP 413.

Destinations must be absolute `http:` or `https:` URLs, without embedded
credentials, and must not point to the same origin as the Worker. The same
destination can have any number of independent links. No expiry or click limit
is applied.

### List Links

```sh
curl 'https://short.example/api/links?limit=100&prefix=/' \
  -H "Authorization: Bearer $SECRET"
```

Returns KV pagination fields and `links: [{ "key": "/slug" }]`. Follow `cursor`
until `list_complete` is true. `limit` must be between 1 and 1000; invalid values,
including 0, return 400. This endpoint lists paths, not destination URLs.

### Click Statistics

```sh
curl 'https://short.example/api/stats?days=7&link=%2Foffer' \
  -H "Authorization: Bearer $SECRET"
```

Omit `link` for all paths; omit `days` for seven days. Successful responses have
this shape (one-day example):

```json
{
	"timezone": "Asia/Bangkok",
	"start": "2026-12-23",
	"end": "2026-12-23",
	"days": 1,
	"link": "/offer",
	"totalClicks": 3,
	"daily": [{ "day": "2026-12-23", "clicks": 3 }],
	"topLinks": [{ "key": "/offer", "clicks": 3 }]
}
```

Dates are inclusive. `link` is `null` for unfiltered reports. No recorded clicks
returns zero totals, one zero entry per day, and an empty `topLinks` array.
Invalid parameters return 400; missing analytics configuration or database
failures return 503. Authentication and `Cache-Control: no-store` match the other
admin endpoints. Reports do not look up destinations or scan the KV inventory.

### Create Or Update A Custom Link

```sh
curl -X PUT https://short.example/my-offer \
  -H "Authorization: Bearer $SECRET" \
  -H 'URL: https://example.com/offer'
```

`PUT` creates or overwrites the mapping. Custom paths support letters, digits,
`-`, `_`, `.`, `~`, and nested segments. The `/api` and `/_assets` namespaces,
dot segments, encoded paths, and query/fragment characters are reserved or
rejected. A mapping at `/` is supported, but has no admin UI.

### Delete A Link

```sh
curl -X DELETE https://short.example/my-offer \
  -H "Authorization: Bearer $SECRET"
```

### Original API Compatibility

These endpoints also remain available with either authorization format:

- `POST /` with an empty body and a `URL` header generates one random link.
- `POST /` with a JSON map such as
  `{ "/offer-a": "https://example.com", "/offer-b": "https://example.com" }`
  creates or overwrites up to 100 custom mappings.
- Authenticated `GET /` lists links with the same pagination parameters.

KV mappings retain the original format: key `/slug`, value destination URL as a
plain string. Existing namespaces need no data migration. The old lowercase `kv`
binding is still accepted, but new deployments should use `KV`.

## Redirects And Social Previews

Ordinary `GET /slug` and `HEAD /slug` requests return HTTP 302 with `Location` set
to the destination. Incoming query parameters are appended to the destination's
existing parameters, preserving the original project's behavior. Do not include
secrets in shared link query strings.

Recognized social crawler user agents receive HTTP 200 HTML instead of a redirect.
The HTML contains Open Graph and Twitter Card metadata, the original short URL,
destination hostname, and a public 1200 x 630 PNG at:

```text
https://short.example/_assets/continue-here-v1.png
```

The PNG is bundled with the Worker as a static asset; no image service, AI API,
or runtime image generation is needed. Editable source lives in
`artwork/continue-here.svg`. If replacing the PNG, use a new versioned filename
and update `PREVIEW_IMAGE_PATH` in `src/preview.ts` to avoid stale image caches.

Both redirect and preview HTML responses use `Cache-Control: no-store` and
`Vary: User-Agent, Authorization` so a shared HTTP cache does not serve crawler
HTML to visitors, or redirects to crawlers. The versioned PNG is publicly cached.
Crawler detection affects presentation only; it never bypasses admin auth or
changes the destination.

Check the preview HTML after deploying:

```sh
curl -A 'facebookexternalhit/1.1' https://short.example/your-slug
curl -I https://short.example/your-slug
curl -I https://short.example/_assets/continue-here-v1.png
```

Facebook and other platforms cache previews independently. After a change, use
Facebook's Sharing Debugger to request a fresh scrape. Actual appearance depends
on the platform; unknown crawler user agents may follow the redirect and show
the destination's preview instead. Image and link URLs must be publicly reachable
over HTTPS, without Cloudflare Access or a browser challenge blocking crawlers.

## Storage And Consistency

The redirect path makes one KV lookup and never fetches the destination. When
`ANALYTICS_DB` is bound and migrated, successful ordinary GET redirects schedule
one D1 counter update without awaiting it. The composite primary key on
`(day, link_path)` also indexes date-range reports. The original optional
`PLAUSIBLE_HOST` binding remains supported independently; when configured,
browser visits send an event asynchronously.

Workers KV is eventually consistent. New links, updates, deletions, and cached
misses can take 60 seconds or more to propagate across locations. This design
does not promise immediate global creation or disablement. Concurrent writes
to a custom path are last-write-wins, and KV limits writes to the same key to
one per second. Batch creation is not transactional: storage failures may leave
some mappings written even if the request fails.
