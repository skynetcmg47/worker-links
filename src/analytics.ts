export const ANALYTICS_TIMEZONE = 'Asia/Bangkok'

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
	timeZone: ANALYTICS_TIMEZONE,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
})

type DailyCount = { day: string; clicks: number }
type LinkCount = { key: string; clicks: number }

export function analyticsDay(now = new Date()) {
	const parts = dayFormatter.formatToParts(now)
	const part = (type: Intl.DateTimeFormatPartTypes) =>
		parts.find((entry) => entry.type === type)!.value
	return `${part('year')}-${part('month')}-${part('day')}`
}

export async function recordClick(
	database: D1Database,
	key: string,
	now = new Date(),
) {
	try {
		await database
			.prepare(
				`INSERT INTO daily_clicks (day, link_path, clicks) VALUES (?, ?, 1)
				 ON CONFLICT (day, link_path) DO UPDATE SET clicks = clicks + 1`,
			)
			.bind(analyticsDay(now), key)
			.run()
	} catch {
		console.error(JSON.stringify({ event: 'analytics_write_failed' }))
	}
}

export async function readStats(
	database: D1Database,
	days: number,
	link?: string,
	now = new Date(),
) {
	const end = analyticsDay(now)
	const endTimestamp = Date.parse(`${end}T00:00:00Z`)
	const dates = Array.from({ length: days }, (_, index) =>
		new Date(endTimestamp - (days - index - 1) * 86400000)
			.toISOString()
			.slice(0, 10),
	)
	const start = dates[0]
	const condition = `day >= ? AND day <= ?${link === undefined ? '' : ' AND link_path = ?'}`
	const parameters = link === undefined ? [start, end] : [start, end, link]
	const [dailyResult, topResult] = await database.batch<DailyCount | LinkCount>(
		[
			database
				.prepare(
					`SELECT day, SUM(clicks) AS clicks FROM daily_clicks
				 WHERE ${condition} GROUP BY day ORDER BY day`,
				)
				.bind(...parameters),
			database
				.prepare(
					`SELECT link_path AS key, SUM(clicks) AS clicks FROM daily_clicks
				 WHERE ${condition} GROUP BY link_path
				 ORDER BY clicks DESC, link_path ASC LIMIT 10`,
				)
				.bind(...parameters),
		],
	)
	const counts = new Map(
		(dailyResult.results as DailyCount[]).map((row) => [row.day, row.clicks]),
	)
	const daily = dates.map((day) => ({ day, clicks: counts.get(day) ?? 0 }))
	return {
		timezone: ANALYTICS_TIMEZONE,
		start,
		end,
		days,
		link: link ?? null,
		totalClicks: daily.reduce((total, row) => total + row.clicks, 0),
		daily,
		topLinks: topResult.results as LinkCount[],
	}
}
