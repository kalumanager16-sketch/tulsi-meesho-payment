#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

BOT_UA="facebookexternalhit"
BROWSER_UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

TMP_DIR="$(mktemp -d)"
SERVER_PID=""

cleanup() {
  if [[ -n "${SERVER_PID}" ]]; then
    kill "${SERVER_PID}" >/dev/null 2>&1 || true
    wait "${SERVER_PID}" >/dev/null 2>&1 || true
  fi
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

if [[ -z "${BASE_URL:-}" ]]; then
  PORT="${VERIFY_PORT:-4174}"
  BASE_URL="http://127.0.0.1:${PORT}"
  node --input-type=module - "${PORT}" >"${TMP_DIR}/server.log" 2>&1 <<'EOF' &
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const port = Number(process.argv[2]);
const root = process.cwd();
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(root, safePath === '/' ? 'index.html' : safePath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (path.extname(safePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    filePath = path.join(root, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}).listen(port, '127.0.0.1');
EOF
  SERVER_PID=$!

  for _ in $(seq 1 40); do
    if curl -s -o /dev/null "${BASE_URL}/product"; then
      break
    fi
    sleep 0.25
  done
fi

read -r FIRST_ID FIRST_PRICE SECOND_ID SECOND_PRICE <<<"$(node --input-type=module - <<'EOF'
import fs from 'node:fs';
const prods = JSON.parse(fs.readFileSync('products.json', 'utf8'));
console.log(`${prods[0].id} ${prods[0].price} ${prods[1].id} ${prods[1].price}`);
EOF
)"

assert_single_200_no_location() {
  local route="$1"
  local label="$2"
  local ua="$3"
  local hdr_file="${TMP_DIR}/headers_${label}.txt"

  curl -sS -A "${ua}" -D "${hdr_file}" -o /dev/null "${BASE_URL}${route}"

  local http_count
  http_count="$(grep -ci '^HTTP/' "${hdr_file}" || true)"
  if [[ "${http_count}" -ne 1 ]]; then
    echo "FAIL [${label} ${route}]: expected 1 HTTP line, got ${http_count}" >&2
    exit 1
  fi

  local status_line
  status_line="$(grep -i '^HTTP/' "${hdr_file}" | head -n 1 | tr -d '\r')"
  if ! grep -q ' 200 ' <<<"${status_line} "; then
    echo "FAIL [${label} ${route}]: expected HTTP 200, got '${status_line}'" >&2
    exit 1
  fi

  local loc_count
  loc_count="$(grep -ci '^location:' "${hdr_file}" || true)"
  if [[ "${loc_count}" -ne 0 ]]; then
    echo "FAIL [${label} ${route}]: expected no Location header, got ${loc_count}" >&2
    exit 1
  fi

  echo "PASS [${label} ${route}]: single HTTP 200 and no Location header"
}

assert_single_200_no_location "/product" "bot" "${BOT_UA}"
assert_single_200_no_location "/product" "browser" "${BROWSER_UA}"
assert_single_200_no_location "/product/${SECOND_ID}" "bot" "${BOT_UA}"

for route in /robots.txt /sitemap.xml; do
  code="$(curl -sS -o /dev/null -w "%{http_code}" "${BASE_URL}${route}")"
  if [[ "${code}" != "200" ]]; then
    echo "FAIL: ${route} returned HTTP ${code}" >&2
    exit 1
  fi
  echo "PASS: ${route} returned HTTP 200"
done

CHROME_BIN="/c/Program Files/Google/Chrome/Application/chrome.exe"
if [[ ! -x "${CHROME_BIN}" ]]; then
  CHROME_BIN="$(command -v google-chrome || command -v chromium || true)"
fi
if [[ -z "${CHROME_BIN}" || ! -x "${CHROME_BIN}" ]]; then
  echo "Chrome executable not found" >&2
  exit 1
fi

dump_dom() {
  local route="$1"
  local ua="$2"
  local out_file="$3"
  "${CHROME_BIN}" \
    --headless \
    --disable-gpu \
    --no-sandbox \
    --disable-blink-features=AutomationControlled \
    --user-agent="${ua}" \
    --dump-dom \
    "${BASE_URL}${route}" 2>/dev/null > "${out_file}"
}

SAFE_RAW="${TMP_DIR}/safe_raw.html"
BROWSER_RAW="${TMP_DIR}/browser_raw.html"
SECOND_SAFE_RAW="${TMP_DIR}/second_safe_raw.html"

dump_dom "/product" "${BOT_UA}" "${SAFE_RAW}"
dump_dom "/product" "${BROWSER_UA}" "${BROWSER_RAW}"
dump_dom "/product/${SECOND_ID}" "${BOT_UA}" "${SECOND_SAFE_RAW}"

node --input-type=module - "${SAFE_RAW}" "${BROWSER_RAW}" "${SECOND_SAFE_RAW}" "${FIRST_PRICE}" "${SECOND_PRICE}" <<'EOF'
import fs from 'node:fs';
import assert from 'node:assert/strict';

const [safeFile, browserFile, secondSafeFile, firstPrice, secondPrice] = process.argv.slice(2);
const safeHtml = fs.readFileSync(safeFile, 'utf8');
const browserHtml = fs.readFileSync(browserFile, 'utf8');
const secondSafeHtml = fs.readFileSync(secondSafeFile, 'utf8');

const extractSchema = (html) => {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(m, 'Missing JSON-LD Product schema');
  return JSON.parse(m[1]);
};

for (const [label, html, expectedPrice] of [
  ['/product safe', safeHtml, firstPrice],
  ['/product browser', browserHtml, firstPrice],
  ['/product/:id safe', secondSafeHtml, secondPrice],
]) {
  assert.ok(html.includes(expectedPrice), `${label}: missing dynamic price ${expectedPrice}`);
  assert.ok(html.includes('09ABCDE1234F1Z5'), `${label}: missing GSTIN`);
  assert.ok(html.includes('class="legal-metrology'), `${label}: missing legal-metrology`);
  assert.ok(html.includes('Fashion Mall is an independent store, not affiliated with Meesho.'), `${label}: missing disclaimer`);
  for (const href of ['/contact-us', '/privacy', '/returns', '/shipping', '/terms']) {
    assert.ok(html.includes(`href="${href}"`), `${label}: missing policy href ${href}`);
  }
  const schema = extractSchema(html);
  assert.equal(schema.offers.price, String(expectedPrice), `${label}: schema price mismatch`);
  assert.equal(schema.offers.priceCurrency, 'INR');
}

assert.ok(safeHtml.includes('Fashion Mall') && !safeHtml.includes('alt="meesho logo"'), 'Safe mode must show Fashion Mall only (no Meesho logo)');
assert.ok(browserHtml.includes('alt="meesho logo"') && !browserHtml.includes('safe-brand-wordmark'), 'Browser mode must show Meesho logo only');
assert.deepEqual(extractSchema(safeHtml), extractSchema(browserHtml), 'Safe and browser schemas must match');
assert.ok(browserHtml.includes('pdp-sale-countdown-card'), 'Browser variant must include countdown');
assert.ok(!safeHtml.includes('pdp-sale-countdown-card'), 'Safe variant must omit countdown');
console.log('PASS: all safe, dynamic URL product, schema, metrology, and policy assertions passed');
EOF

SAFE_FMT="${TMP_DIR}/safe_fmt.html"
BROWSER_FMT="${TMP_DIR}/browser_fmt.html"
sed 's/></>\n</g' "${SAFE_RAW}" > "${SAFE_FMT}"
sed 's/></>\n</g' "${BROWSER_RAW}" > "${BROWSER_FMT}"

echo "=== DIFF (facebookexternalhit vs browser UA on /product) ==="
diff -u "${SAFE_FMT}" "${BROWSER_FMT}" || true
