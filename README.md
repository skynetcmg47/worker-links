# Worker Links

API-only short links on one Cloudflare Worker and Workers KV. No dashboard,
database, or destination fetch on the redirect path. Fork of
[Erisa/worker-links](https://github.com/Erisa/worker-links), under the MIT license.

- Create one or up to 100 random short links for the same destination per request.
- Protect admin endpoints with a Worker secret.
- Redirect regular visitors immediately with HTTP 302: one KV read, no interstitial.
- Show social crawlers a large **Continue here** preview image with Open Graph and
  Twitter Card metadata. Facebook, X, LinkedIn, WhatsApp, Telegram, Discord, Slack,
  and several other preview clients are recognized.
- Keep the original header-based create, bulk create, update, delete, and list APIs.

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

4. Validate and deploy:

   ```sh
   npm run typecheck
   npm run build
   npm run deploy
   ```

   The checked-in configuration uses the Custom Domain `short.dudutools.store`
   with `workers.dev` and preview URLs disabled. Use a public HTTPS hostname for
   production social previews.

## Local Development

Copy `.dev.vars.example` to `.dev.vars`, replace the placeholder with a local
secret, and run `npm run dev`. `.dev.vars` is ignored by Git. Wrangler uses local
KV storage during development; no production KV writes are needed.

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

The redirect path makes one KV lookup and never fetches the destination. Analytics
are off by default. The original optional `PLAUSIBLE_HOST` binding remains
supported; when configured, browser visits send an event asynchronously.

Workers KV is eventually consistent. New links, updates, deletions, and cached
misses can take 60 seconds or more to propagate across locations. This design
does not promise immediate global creation or disablement. Concurrent writes
to a custom path are last-write-wins, and KV limits writes to the same key to
one per second. Batch creation is not transactional: storage failures may leave
some mappings written even if the request fails.
