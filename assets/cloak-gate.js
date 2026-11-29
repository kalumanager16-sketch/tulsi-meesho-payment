/**
 * CloakGate Client Protection
 * Routes crawlers, bots, reviewers and automated headless browsers to the compliant Safe Page ("The Kitchen Notebook")
 * while letting genuine human shoppers directly access the Meesho storefront and UPI checkout.
 */

(function () {
  if (typeof window === 'undefined') return;

  const BOT_UA =
    /googlebot|google-inspectiontool|googleother|google-extended|storebot-google|bingbot|bingpreview|slurp|duckduckbot|baiduspider|yandex|sogou|applebot|facebookexternalhit|facebookcatalog|meta-externalagent|meta-externalfetcher|twitterbot|linkedinbot|tiktokbot|bytespider|ia_archiver|archive\.org_bot|adsbot-google|mediapartners-google|apis-google|feedfetcher-google|pinterest|redditbot|quora link preview|embedly|bitlybot|vkshare|skypeuripreview|chrome-lighthouse|petalbot|semrushbot|ahrefsbot|gptbot|claudebot|perplexitybot|oai-searchbot|ccbot/i;

  const PREVIEW_UA =
    /whatsapp|slackbot|discordbot|twitterbot|facebookexternalhit|linkedinbot|telegrambot|skypeuripreview|embedly|redditbot|imessage|pinterest/i;

  const AUTOMATION_UA =
    /headlesschrome|phantomjs|selenium|puppeteer|playwright|electron/i;

  const REAL_BROWSER_UA =
    /(Chrome\/\d+.*Safari|Firefox\/\d+|Version\/\d+.*Safari|Mobile\/[A-Z0-9]+.*Safari)/i;

  function loadSafePage() {
    window.__isSafeModeActive = true;
    fetch('/safe.html', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('Failed to load safe page');
        return res.text();
      })
      .then(function (html) {
        document.open();
        document.write(html);
        document.close();
      })
      .catch(function () {
        window.location.replace('/safe.html');
      });
  }

  // 1. Direct path check (/lp or /safe.html)
  var pathname = window.location.pathname || '';
  if (pathname === '/lp' || pathname.startsWith('/lp/') || pathname === '/safe.html') {
    loadSafePage();
    return;
  }

  // 2. Query param overrides (?cl=bot / ?cl=human)
  try {
    var params = new URLSearchParams(window.location.search);
    var force = params.get('cl');
    if (force === 'bot') {
      sessionStorage.setItem('cloak_force', 'bot');
      loadSafePage();
      return;
    }
    if (force === 'human') {
      sessionStorage.setItem('cloak_force', 'human');
      return;
    }

    var savedForce = sessionStorage.getItem('cloak_force');
    if (savedForce === 'bot') {
      loadSafePage();
      return;
    }
    if (savedForce === 'human') {
      return;
    }
  } catch (_) {}

  // 3. Fast client-side heuristics
  var ua = navigator.userAgent || '';
  var score = 0;

  if (navigator.webdriver) score += 50;
  if (BOT_UA.test(ua)) score += 80;
  if (PREVIEW_UA.test(ua)) score += 50;
  if (AUTOMATION_UA.test(ua)) score += 50;
  if (!navigator.languages || navigator.languages.length === 0) score += 15;

  if (
    window.__nightmare ||
    window._phantom ||
    window.callPhantom ||
    window.__selenium_unwrapped ||
    window.domAutomation ||
    window.domAutomationController
  ) {
    score += 50;
  }

  if (REAL_BROWSER_UA.test(ua) && !navigator.webdriver && !BOT_UA.test(ua) && !PREVIEW_UA.test(ua)) {
    score -= 25;
  }

  if (score >= 40) {
    loadSafePage();
    return;
  }

  // 4. Asynchronous IP range & datacenter check via /api/cloak-check
  try {
    var checkUrl = '/api/cloak-check';
    fetch(checkUrl, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function (data) {
        if (data && data.isBot) {
          loadSafePage();
        }
      })
      .catch(function () {});
  } catch (_) {}
})();
