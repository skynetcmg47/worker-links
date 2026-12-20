export const PREVIEW_IMAGE_PATH = '/_assets/continue-here-v1.png'

export function isSocialCrawler(userAgent: string) {
	return /facebookexternalhit|Facebot|meta-externalfetcher|Twitterbot|LinkedInBot|Slackbot|Discordbot|TelegramBot|WhatsApp|Pinterestbot|SkypeUriPreview|Viber/i.test(
		userAgent,
	)
}

function escapeHtml(value: string) {
	return value.replace(/[&<>"']/g, (character) => {
		const entities: Record<string, string> = {
			'&': '&amp;',
			'<': '&lt;',
			'>': '&gt;',
			'"': '&quot;',
			"'": '&#39;',
		}
		return entities[character]
	})
}

export function renderPreview(shortUrl: string, destination: string) {
	const image = escapeHtml(new URL(PREVIEW_IMAGE_PATH, shortUrl).toString())
	const canonical = escapeHtml(shortUrl)
	const target = escapeHtml(destination)
	const hostname = escapeHtml(new URL(destination).hostname)
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Continue here</title>
<meta name="description" content="Continue to ${hostname}.">
<meta name="robots" content="noindex, nofollow">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="website">
<meta property="og:title" content="Continue here">
<meta property="og:description" content="Continue to ${hostname}.">
<meta property="og:site_name" content="Continue here">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${image}">
<meta property="og:image:secure_url" content="${image}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Continue here">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Continue here">
<meta name="twitter:description" content="Continue to ${hostname}.">
<meta name="twitter:image" content="${image}">
<meta name="twitter:image:alt" content="Continue here">
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f2e8;color:#123f37;font-family:Georgia,serif}
main{width:min(90vw,720px);padding:32px 0}img{display:block;width:100%;height:auto;border-radius:24px}
a{display:inline-block;margin-top:24px;padding:16px 28px;background:#123f37;color:#fff;text-decoration:none;border-radius:999px;font-size:22px}
p{font:16px sans-serif;overflow-wrap:anywhere}
</style>
</head>
<body><main><img src="${image}" width="1200" height="630" alt="Continue here"><a href="${target}" rel="nofollow noopener noreferrer">Continue here</a><p>Destination: ${hostname}</p></main></body>
</html>`
}
