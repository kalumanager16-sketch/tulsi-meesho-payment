/**
 * Vercel Serverless Function: /api/cloak-check
 * Evaluates incoming visitor IP, User-Agent, and Client Headers against
 * verified crawler IP ranges (Meta, Google, Bing) and bot fingerprints.
 */

const fs = require('fs');
const path = require('path');

const BOT_UA =
  /googlebot|google-inspectiontool|googleother|google-extended|storebot-google|bingbot|bingpreview|slurp|duckduckbot|baiduspider|yandex|sogou|applebot|facebookexternalhit|facebookcatalog|meta-externalagent|meta-externalfetcher|twitterbot|linkedinbot|tiktokbot|bytespider|ia_archiver|archive\.org_bot|adsbot-google|mediapartners-google|apis-google|feedfetcher-google|pinterest|redditbot|quora link preview|embedly|bitlybot|vkshare|skypeuripreview|chrome-lighthouse|petalbot|semrushbot|ahrefsbot|gptbot|claudebot|perplexitybot|oai-searchbot|ccbot/i;

const PREVIEW_UA =
  /whatsapp|slackbot|discordbot|twitterbot|facebookexternalhit|linkedinbot|telegrambot|skypeuripreview|embedly|redditbot|imessage|pinterest/i;

const AUTOMATION_UA =
  /headlesschrome|phantomjs|selenium|puppeteer|playwright|electron/i;

const REAL_BROWSER_UA =
  /(Chrome\/\d+.*Safari|Firefox\/\d+|Version\/\d+.*Safari|Mobile\/[A-Z0-9]+.*Safari)/i;

function parseV4(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0n;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = (n << 8n) | BigInt(v);
  }
  return n;
}

function parseV6(input) {
  let ip = input.split('%')[0];
  if (ip.includes('.')) {
    const c = ip.lastIndexOf(':');
    if (c < 0) return null;
    const v4 = parseV4(ip.slice(c + 1));
    if (v4 === null) return null;
    ip =
      ip.slice(0, c + 1) +
      ((v4 >> 16n) & 0xffffn).toString(16) +
      ':' +
      (v4 & 0xffffn).toString(16);
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 && missing < 0) return null;
  const groups = [
    ...head,
    ...Array(halves.length === 2 ? missing : 0).fill('0'),
    ...tail,
  ];
  if (groups.length !== 8) return null;
  let n = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    n = (n << 16n) | BigInt(parseInt(g, 16));
  }
  return n;
}

function ipToBigInt(ip) {
  if (!ip) return null;
  const clean = ip.trim().replace(/^\[|\]$/g, '');
  if (clean.toLowerCase().startsWith('::ffff:') && clean.includes('.')) {
    return parseV4(clean.slice(7));
  }
  if (clean.includes(':')) return parseV6(clean);
  return parseV4(clean);
}

function inCidr(ip, cidr) {
  if (!ip || !cidr) return false;
  const [net, bitsRaw] = cidr.trim().split('/');
  const bits = Number(bitsRaw);
  if (!Number.isInteger(bits)) return false;
  const a = ipToBigInt(ip);
  const b = ipToBigInt(net);
  if (a === null || b === null) return false;
  const aV6 = ip.trim().replace(/^\[|\]$/g, '').includes(':');
  const bV6 = net.includes(':');
  if (aV6 !== bV6) return false;
  const width = bV6 ? 128 : 32;
  if (bits < 0 || bits > width) return false;
  const shift = BigInt(width - bits);
  return a >> shift === b >> shift;
}

function inAnyCidr(ip, list) {
  if (!ip || !Array.isArray(list)) return false;
  for (const c of list) {
    if (inCidr(ip, c)) return true;
  }
  return false;
}

let cachedCidrs = null;

function loadCrawlerCidrs() {
  if (cachedCidrs) return cachedCidrs;
  const list = [];
  const dataDir = path.join(process.cwd(), 'data');

  const files = ['googlebot.json', 'meta.json', 'bingbot.json', 'special-crawlers.json'];
  for (const f of files) {
    try {
      const fullPath = path.join(dataDir, f);
      if (fs.existsSync(fullPath)) {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        for (const p of parsed.prefixes || []) {
          if (p.ipv4Prefix) list.push(p.ipv4Prefix);
          if (p.ipv6Prefix) list.push(p.ipv6Prefix);
        }
      }
    } catch (_) {}
  }
  cachedCidrs = list;
  return list;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const query = req.query || {};
  const force = query.cl;

  if (force === 'bot') {
    return res.status(200).json({ isBot: true, score: 100, reasons: ['force:bot'] });
  }
  if (force === 'human') {
    return res.status(200).json({ isBot: false, score: -100, reasons: ['force:human'] });
  }

  const ua = String(req.headers['user-agent'] || '');
  const ip = String(
    req.headers['x-real-ip'] ||
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    req.socket?.remoteAddress ||
    ''
  );

  const reasons = [];
  let score = 0;

  if (BOT_UA.test(ua)) {
    score += 80;
    reasons.push('ua:bot');
  }

  if (PREVIEW_UA.test(ua)) {
    score += 50;
    reasons.push('ua:preview');
  }

  if (AUTOMATION_UA.test(ua)) {
    score += 50;
    reasons.push('ua:automation');
  }

  const cidrs = loadCrawlerCidrs();
  if (ip && inAnyCidr(ip, cidrs)) {
    score += 50;
    reasons.push('ip:crawler-range');
  }

  if (!req.headers['sec-ch-ua']) {
    score += 10;
    reasons.push('hdr:no-sec-ch-ua');
  }

  if (!req.headers['sec-fetch-mode']) {
    score += 10;
    reasons.push('hdr:no-sec-fetch-mode');
  }

  const al = req.headers['accept-language'];
  if (!al || al.trim() === '*') {
    score += 5;
    reasons.push('hdr:no-accept-language');
  }

  if (
    req.headers['sec-ch-ua'] &&
    req.headers['sec-fetch-mode'] === 'navigate' &&
    REAL_BROWSER_UA.test(ua) &&
    !BOT_UA.test(ua) &&
    !PREVIEW_UA.test(ua)
  ) {
    score -= 25;
    reasons.push('neg:real-browser');
  }

  const isBot = score >= 40;

  res.setHeader('x-cloak', isBot ? 'bot' : 'human');
  res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');

  return res.status(200).json({
    isBot,
    score,
    reasons,
    ip,
    ua: ua.slice(0, 120),
  });
};
