import { readFileSync } from 'node:fs'
import { parseArgs, parseEnv } from 'node:util'

const origin = 'https://short.dudutools.store'
const usage = 'Usage: npm run stats -- [--days 1-365] [--link /slug]'

async function main() {
	const { values } = parseArgs({
		options: {
			days: { type: 'string', default: '7' },
			link: { type: 'string' },
			help: { type: 'boolean', short: 'h' },
		},
	})
	if (values.help) {
		console.log(usage)
		return
	}
	const days = Number(values.days)
	if (
		!/^\d+$/.test(values.days) ||
		!Number.isInteger(days) ||
		days < 1 ||
		days > 365
	) {
		throw new Error('days must be an integer from 1 to 365.')
	}
	const link = values.link
	if (
		link !== undefined &&
		link !== '/' &&
		(!/^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/.test(link) ||
			link.split('/').some((segment) => segment === '.' || segment === '..') ||
			/^\/(?:api|_assets)(?:\/|$)/.test(link))
	) {
		throw new Error('link must be a normalized link path, such as /slug.')
	}

	let secret = process.env.WORKERLINKS_SECRET
	if (!secret) {
		try {
			secret = parseEnv(
				readFileSync(
					new URL('../.env.worker-links.local', import.meta.url),
					'utf8',
				),
			).WORKERLINKS_SECRET
		} catch (error) {
			if (error.code !== 'ENOENT') {
				throw new Error('Cannot read .env.worker-links.local.')
			}
		}
	}
	if (!secret) {
		throw new Error(
			'Set WORKERLINKS_SECRET in .env.worker-links.local or your environment.',
		)
	}

	const url = new URL('/api/stats', origin)
	url.searchParams.set('days', String(days))
	if (link !== undefined) url.searchParams.set('link', link)
	const response = await fetch(url, {
		headers: { Authorization: `Bearer ${secret}` },
		redirect: 'error',
		signal: AbortSignal.timeout(15000),
	})
	const result = await response.json().catch(() => null)
	if (!response.ok) {
		throw new Error(
			`HTTP ${response.status}: ${result?.message || 'Statistics request failed.'}`,
		)
	}
	const validCount = (value) => Number.isSafeInteger(value) && value >= 0
	const validDay = (value) =>
		typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
	if (
		result?.timezone !== 'Asia/Bangkok' ||
		!validDay(result.start) ||
		!validDay(result.end) ||
		result.days !== days ||
		result.link !== (link ?? null) ||
		!validCount(result.totalClicks) ||
		!Array.isArray(result.daily) ||
		result.daily.length !== days ||
		!result.daily.every(
			(row) => validDay(row?.day) && validCount(row?.clicks),
		) ||
		!Array.isArray(result.topLinks) ||
		!result.topLinks.every(
			(row) =>
				typeof row?.key === 'string' &&
				row.key.startsWith('/') &&
				!/[\x00-\x1f\x7f]/.test(row.key) &&
				validCount(row.clicks),
		)
	) {
		throw new Error('Unexpected API response: no valid statistics returned.')
	}
	console.log(`Click statistics (${result.timezone})`)
	console.log(
		`Period: ${result.start} through ${result.end} (today is partial)`,
	)
	if (link !== undefined) console.log(`Link: ${origin}${link}`)
	console.log(`Total clicks: ${result.totalClicks}`)
	console.log('\nDaily clicks')
	for (const row of result.daily) {
		console.log(`${row.day}  ${row.clicks}`)
	}
	console.log('\nTop links')
	if (!result.topLinks.length)
		console.log('No clicks recorded for this period.')
	for (const row of result.topLinks) {
		console.log(`${String(row.clicks).padStart(8)}  ${origin}${row.key}`)
	}
}

main().catch((error) => {
	console.error(error.message)
	process.exitCode = 1
})
