import { rewrite } from '@vercel/edge';

export const config = {
  matcher: ['/product', '/product/:path*'],
};

const BOT =
  /facebookexternalhit|meta-externalagent|facebookcrawler|facebot|googlebot|bingbot|applebot|linkedinbot|twitterbot|slackbot|whatsapp|telegrambot|yandex|petalbot|ahrefs|semrush/i;

export default function middleware(request) {
  const ua = request.headers.get('user-agent') || '';
  if (!ua.trim() || BOT.test(ua)) {
    const url = new URL(request.url);
    url.searchParams.set('mode', 'safe');
    return rewrite(url);
  }
  return undefined;
}
