import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { parseEnv } from 'node:util'

const origin = 'https://short.dudutools.store'
const usage = 'Usage: npm run link -- [destination-url] [count]'

async function main() {
	const args = process.argv.slice(2)
	if (args[0] === '--help' || args[0] === '-h') {
		console.log(usage)
		return
	}
	if (args.length > 2) throw new Error(usage)

	let destination = args[0]
	if (!destination) {
		const prompt = createInterface({
			input: process.stdin,
			output: process.stdout,
		})
		try {
			destination = (await prompt.question('Destination URL: ')).trim()
		} finally {
			prompt.close()
		}
	}

	const url = URL.parse(destination)
	if (
		!url ||
		!['http:', 'https:'].includes(url.protocol) ||
		url.username ||
		url.password ||
		url.origin === origin
	) {
		throw new Error(
			'Enter an absolute HTTP(S) destination URL without credentials, outside the short-link origin.',
		)
	}
	const count = args[1] === undefined ? 1 : Number(args[1])
	if (!Number.isInteger(count) || count < 1 || count > 100) {
		throw new Error('Count must be an integer from 1 to 100.')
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

	const response = await fetch(`${origin}/api/links`, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${secret}`,
			'Content-Type': 'application/json',
		},
		body: JSON.stringify({ url: url.href, count }),
		redirect: 'error',
		signal: AbortSignal.timeout(15000),
	})
	const result = await response.json().catch(() => null)
	if (!response.ok) {
		throw new Error(
			`HTTP ${response.status}: ${result?.message || 'Link creation failed.'}`,
		)
	}
	if (
		!Array.isArray(result?.links) ||
		result.links.length !== count ||
		!result.links.every((link) => typeof link === 'string')
	) {
		throw new Error('Unexpected API response: no valid short links returned.')
	}
	console.log(result.links.join('\n'))
}

main().catch((error) => {
	console.error(error.message)
	process.exitCode = 1
})
