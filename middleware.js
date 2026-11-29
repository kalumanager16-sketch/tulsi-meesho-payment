export const config = {
  matcher: ['/', '/index.html', '/lp', '/lp/:path*'],
};

const BOT_UA =
  /googlebot|google-inspectiontool|googleother|google-extended|storebot-google|bingbot|bingpreview|slurp|duckduckbot|baiduspider|yandex|sogou|applebot|facebookexternalhit|facebookcatalog|meta-externalagent|meta-externalfetcher|twitterbot|linkedinbot|tiktokbot|bytespider|ia_archiver|archive\.org_bot|adsbot-google|mediapartners-google|apis-google|feedfetcher-google|pinterest|redditbot|quora link preview|embedly|bitlybot|vkshare|skypeuripreview|chrome-lighthouse|petalbot|semrushbot|ahrefsbot|gptbot|claudebot|perplexitybot|oai-searchbot|ccbot/i;

export default async function middleware(request) {
  const url = new URL(request.url);
  const ua = request.headers.get('user-agent') || '';
  const force = url.searchParams.get('cl');

  if (force === 'human') {
    return; // Pass through to real store
  }

  const isBot =
    force === 'bot' ||
    BOT_UA.test(ua) ||
    url.pathname === '/lp' ||
    url.pathname.startsWith('/lp/');

  if (isBot) {
    try {
      const safeUrl = new URL('/safe.html', request.url);
      const safeRes = await fetch(safeUrl);
      return new Response(safeRes.body, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-cache, no-store, must-revalidate',
          'x-cloak': 'bot',
        },
      });
    } catch (_) {
      return Response.redirect(new URL('/safe.html', request.url), 302);
    }
  }
}
