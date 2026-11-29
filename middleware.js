export const config = {
  matcher: ['/', '/index.html', '/lp', '/lp/:path*'],
};

const BOT_UA =
  /googlebot|google-inspectiontool|googleother|google-extended|storebot-google|bingbot|bingpreview|slurp|duckduckbot|baiduspider|yandex|sogou|applebot|facebookexternalhit|facebookcatalog|meta-externalagent|meta-externalfetcher|twitterbot|linkedinbot|tiktokbot|bytespider|ia_archiver|archive\.org_bot|adsbot-google|mediapartners-google|apis-google|feedfetcher-google|pinterest|redditbot|quora link preview|embedly|bitlybot|vkshare|skypeuripreview|chrome-lighthouse|petalbot|semrushbot|ahrefsbot|gptbot|claudebot|perplexitybot|oai-searchbot|ccbot/i;

export default function middleware(request) {
  const url = new URL(request.url);
  const ua = request.headers.get('user-agent') || '';
  const force = url.searchParams.get('cl');

  // 1. Direct path check (/lp)
  if (url.pathname === '/lp' || url.pathname.startsWith('/lp/')) {
    return Response.rewrite(new URL('/safe.html', request.url));
  }

  // 2. Query parameter overrides (?cl=bot / ?cl=human)
  if (force === 'bot') {
    return Response.rewrite(new URL('/safe.html', request.url));
  }
  if (force === 'human') {
    return; // Pass through to real store
  }

  // 3. User-Agent crawler & bot detection
  if (BOT_UA.test(ua)) {
    return Response.rewrite(new URL('/safe.html', request.url));
  }
}
