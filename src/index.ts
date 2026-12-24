import { Context as HonoContext, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { timingSafeEqual } from 'hono/utils/buffer'
import { readStats, recordClick } from './analytics'
import { isSocialCrawler, PREVIEW_IMAGE_PATH, renderPreview } from './preview'

type Bindings = CloudflareBindings & {
	WORKERLINKS_SECRET?: string
	PLAUSIBLE_HOST?: string
	kv?: KVNamespace
}

type Variables = {
	key: string
	shortUrl: string
}

type Env = { Bindings: Bindings; Variables: Variables }
type Context = HonoContext<Env>
const app = new Hono<Env>()
const MAX_BATCH_SIZE = 100
const limitAdminBody = bodyLimit({
	maxSize: 256 * 1024,
	onError: (context) =>
		context.json({ message: 'Body must not exceed 256 KiB.' }, 413),
})
const SLUG_ALPHABET =
	'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'

app.on(['GET', 'HEAD'], PREVIEW_IMAGE_PATH, async (context) => {
	const asset = await context.env.ASSETS.fetch(context.req.raw)
	const headers = new Headers(asset.headers)
	headers.set(
		'Cache-Control',
		asset.ok ? 'public, max-age=31536000, immutable' : 'no-store',
	)
	return new Response(asset.body, { status: asset.status, headers })
})

app.use('*', async (context, next) => {
	const requestUrl = new URL(context.req.url)
	const path = requestUrl.pathname
	const key = path === '/' ? path : path.replace(/\/+$/, '')
	context.set('key', key)
	context.set('shortUrl', requestUrl.origin + key)
	context.header('Cache-Control', 'no-store')
	context.header('Vary', 'User-Agent, Authorization')
	context.header('X-Content-Type-Options', 'nosniff')

	if (!context.env.KV && context.env.kv) {
		context.env.KV = context.env.kv
	}

	const adminRequest =
		path === '/api' ||
		path.startsWith('/api/') ||
		!['GET', 'HEAD'].includes(context.req.method) ||
		(path === '/' && context.req.header('Authorization') !== undefined)

	if (adminRequest) {
		const secret = context.env.WORKERLINKS_SECRET
		if (!secret) {
			return context.json(
				{ message: 'WORKERLINKS_SECRET is not configured.' },
				503,
			)
		}
		const token = context.req.header('Authorization')?.replace(/^Bearer /i, '')
		if (!token || !(await timingSafeEqual(token, secret))) {
			return context.json({ message: 'Unauthorized' }, 401)
		}
	}

	await next()
})

app.post('/api/links', limitAdminBody, async (context) => {
	const input: unknown = await context.req.json().catch(() => undefined)
	if (!isRecord(input)) {
		return context.json({ message: 'Body must be a JSON object.' }, 400)
	}
	const destination = parseDestination(
		input.url,
		new URL(context.req.url).origin,
	)
	const count = input.count === undefined ? 1 : input.count
	if (!destination) {
		return invalidDestination(context)
	}
	if (
		!Number.isInteger(count) ||
		typeof count !== 'number' ||
		count < 1 ||
		count > MAX_BATCH_SIZE
	) {
		return context.json(
			{ message: 'count must be an integer from 1 to 100.' },
			400,
		)
	}

	const reserved = new Set<string>()
	const keys = await Promise.all(
		Array.from({ length: count }, () => generateKey(context, reserved)),
	)
	await Promise.all(keys.map((key) => context.env.KV.put(key, destination)))
	return context.json(
		{
			url: destination,
			links: keys.map((key) => new URL(context.req.url).origin + key),
		},
		201,
	)
})

app.get('/api/links', listLinks)
app.get('/api/stats', async (context) => {
	const daysInput = context.req.query('days') ?? '7'
	const days = Number(daysInput)
	if (
		!/^\d+$/.test(daysInput) ||
		!Number.isInteger(days) ||
		days < 1 ||
		days > 365
	) {
		return context.json(
			{ message: 'days must be an integer from 1 to 365.' },
			400,
		)
	}
	const link = context.req.query('link')
	if (link !== undefined && !isWritableKey(link)) {
		return context.json(
			{ message: 'link must be a normalized link path.' },
			400,
		)
	}
	if (!context.env.ANALYTICS_DB) {
		return context.json(
			{ message: 'Analytics database is not configured.' },
			503,
		)
	}
	try {
		return context.json(await readStats(context.env.ANALYTICS_DB, days, link))
	} catch {
		console.error(JSON.stringify({ event: 'analytics_read_failed' }))
		return context.json(
			{ message: 'Statistics are temporarily unavailable.' },
			503,
		)
	}
})
app.all('/api/*', (context) =>
	context.json({ message: 'API route not found.' }, 404),
)
app.all('/api', (context) =>
	context.json({ message: 'API route not found.' }, 404),
)
app.all('/_assets/*', (context) => context.notFound())
app.all('/_assets', (context) => context.notFound())

app.get('/', (context) =>
	context.req.header('Authorization')
		? listLinks(context)
		: handleGetHead(context),
)
app.get('*', handleGetHead)

async function handleGetHead(context: Context) {
	const stored = await context.env.KV.get(context.get('key'))
	if (stored === null) {
		return context.json({ message: 'Link not found.' }, 404)
	}
	const destination = parseDestination(stored, new URL(context.req.url).origin)
	if (!destination) {
		return context.json({ message: 'Stored destination is invalid.' }, 502)
	}
	const target = new URL(destination)
	new URL(context.req.url).searchParams.forEach((value, name) => {
		target.searchParams.append(name, value)
	})

	if (isSocialCrawler(context.req.header('User-Agent') ?? '')) {
		context.header(
			'Content-Security-Policy',
			"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
		)
		return context.html(
			renderPreview(context.get('shortUrl'), target.toString()),
		)
	}
	if (context.req.method === 'GET' && context.env.ANALYTICS_DB) {
		context.executionCtx.waitUntil(
			recordClick(context.env.ANALYTICS_DB, context.get('key')),
		)
	}
	if (context.env.PLAUSIBLE_HOST) {
		context.executionCtx.waitUntil(sendToPlausible(context))
	}
	return context.redirect(target.toString(), 302)
}

app.put('*', createLink)

app.delete('*', async (context) => {
	const key = context.get('key')
	if (!isWritableKey(key)) {
		return context.json({ message: 'Invalid or reserved link path.' }, 400)
	}
	const destination = await context.env.KV.get(key)
	if (destination === null) {
		return context.json({ message: 'Link not found.' }, 404)
	}
	await context.env.KV.delete(key)
	return context.json({
		message: 'Short URL deleted successfully.',
		key: key.slice(1),
		shorturl: context.get('shortUrl'),
		longurl: destination,
	})
})

app.post('/', limitAdminBody, async (context) => {
	const body = await context.req.text()
	if (!body) {
		context.set('key', await generateKey(context, new Set()))
		context.set(
			'shortUrl',
			new URL(context.req.url).origin + context.get('key'),
		)
		return createLink(context)
	}
	let input: unknown
	try {
		input = JSON.parse(body)
	} catch {
		return context.json({ message: 'Body must be valid JSON.' }, 400)
	}
	if (!isRecord(input)) {
		return context.json(
			{ message: 'Body must map link paths to destination URLs.' },
			400,
		)
	}
	const entries = Object.entries(input)
	if (entries.length < 1 || entries.length > MAX_BATCH_SIZE) {
		return context.json({ message: 'Provide between 1 and 100 links.' }, 400)
	}
	const validated: Array<[string, string]> = []
	for (const [key, value] of entries) {
		const destination = parseDestination(value, new URL(context.req.url).origin)
		if (!isWritableKey(key) || !destination) {
			return context.json(
				{ message: 'Invalid link path or destination URL.' },
				400,
			)
		}
		validated.push([key, destination])
	}
	await Promise.all(
		validated.map(([key, destination]) => context.env.KV.put(key, destination)),
	)
	return context.json({
		message: 'URLs created successfully.',
		entries: validated.map(([key, destination]) => ({
			key: key.slice(1),
			shorturl: new URL(context.req.url).origin + key,
			longurl: destination,
		})),
	})
})

app.all('*', (context) => {
	context.header('Allow', 'GET, HEAD, POST, PUT, DELETE')
	return context.json({ message: 'Method not allowed.' }, 405)
})

async function createLink(context: Context) {
	const key = context.get('key')
	if (!isWritableKey(key)) {
		return context.json({ message: 'Invalid or reserved link path.' }, 400)
	}
	const destination = parseDestination(
		context.req.header('URL'),
		new URL(context.req.url).origin,
	)
	if (!destination) {
		return invalidDestination(context)
	}
	await context.env.KV.put(key, destination)
	return context.json({
		message: 'URL created successfully.',
		key: key.slice(1),
		shorturl: context.get('shortUrl'),
		longurl: destination,
	})
}

async function listLinks(context: Context) {
	const limit = Number(context.req.query('limit') ?? '1000')
	if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
		return context.json(
			{ message: 'limit must be an integer from 1 to 1000.' },
			400,
		)
	}
	const prefix = context.req.query('prefix') ?? '/'
	const { keys, ...page } = await context.env.KV.list({
		limit,
		prefix: prefix.startsWith('/') ? prefix : '/' + prefix,
		cursor: context.req.query('cursor'),
	})
	return context.json({
		...page,
		links: keys.map((entry) => ({ key: entry.name })),
	})
}

async function generateKey(context: Context, reserved: Set<string>) {
	for (let attempt = 0; attempt < 5; attempt++) {
		const bytes = crypto.getRandomValues(new Uint8Array(12))
		const key =
			'/' + Array.from(bytes, (byte) => SLUG_ALPHABET[byte & 63]).join('')
		if (reserved.has(key)) continue
		reserved.add(key)
		if ((await context.env.KV.get(key)) === null) return key
	}
	throw new Error('Could not allocate an unused link path.')
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isWritableKey(key: string) {
	if (key === '/') return true
	return (
		/^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/.test(key) &&
		!key.split('/').some((segment) => segment === '.' || segment === '..') &&
		!/^\/(?:api|_assets)(?:\/|$)/.test(key)
	)
}

function parseDestination(value: unknown, origin: string) {
	if (typeof value !== 'string') return undefined
	try {
		const destination = new URL(value)
		if (
			!['http:', 'https:'].includes(destination.protocol) ||
			destination.username ||
			destination.password ||
			destination.origin === origin
		)
			return undefined
		return destination.toString()
	} catch {
		return undefined
	}
}

function invalidDestination(context: Context) {
	return context.json(
		{
			message:
				'Provide an absolute http/https URL without credentials, on a different origin.',
		},
		400,
	)
}

async function sendToPlausible(context: Context) {
	await fetch(new URL('api/event', context.env.PLAUSIBLE_HOST), {
		method: 'POST',
		headers: {
			'User-Agent': context.req.header('User-Agent') ?? '',
			'X-Forwarded-For': context.req.header('CF-Connecting-IP') ?? '',
			'Content-Type': 'application/json',
		},
		body: JSON.stringify({
			name: 'pageview',
			url: context.req.url,
			domain: new URL(context.req.url).hostname,
			referrer: context.req.header('referer'),
		}),
	})
}

export default app
