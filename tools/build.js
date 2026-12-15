#!/usr/bin/env node
/* Builds the PRODUCTION copy of the site into ./dist
 *
 *   node tools/build.js            (reads API_URL from config.js)
 *   node tools/build.js --check    (validate only, write nothing)
 *   --api-url=https://script.google.com/macros/s/XXXX/exec   use this URL instead of config.js (written into dist/config.js)
 *   --out=some/folder              build somewhere other than ./dist
 *
 * What it does:
 *   1. Refuses to build if API_URL is empty or is not an Apps Script /exec URL (that would ship demo mode).
 *   2. Copies ONLY the files visitors need. Code.gs, README, tools/, tests and scratch folders never get published.
 *   3. Removes demo-api.js and its <script> tags. The demo's fake PIN and passcode never reach the live site.
 *   4. Writes the security headers for Vercel, Netlify and Cloudflare Pages, with the API host baked into the CSP.
 *   5. Fails if the result still contains something that would break under that CSP (inline script/style, external assets).
 * No dependencies: plain Node 16+.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const argVal = (n) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : ''; };
const DIST = argVal('out') ? path.resolve(argVal('out')) : path.join(ROOT, 'dist');
const CHECK_ONLY = process.argv.includes('--check');

const PUBLIC_FILES = [
  'index.html', 'rsvp.html', 'styles.css', 'config.js', 'app.js', 'rsvp.js', 'rsvp-hub.js', 'wheel.js', 'theme.js', 'qr.js',
  'robots.txt', 'assets/CCF-Logo.jpg', 'assets/movement-logo.jpg', 'assets/fonts/montserrat-latin.woff2', 'assets/fonts/montserrat-latin-ext.woff2'
];
const errors = [];
const fail = (m) => errors.push(m);

function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

/* ---------- 1. config ---------- */
let apiUrl = '';
try {
  const cfgSrc = read('config.js');
  const sandbox = { window: {} };
  new Function('window', cfgSrc)(sandbox.window);
  apiUrl = String((sandbox.window.APP_CONFIG || {}).API_URL || '').trim();
} catch (e) { fail('config.js could not be read: ' + e.message); }

if (argVal('api-url')) apiUrl = argVal('api-url').trim();
if (!apiUrl) fail('config.js: API_URL is empty. The site would run in DEMO MODE. Paste your Apps Script Web App URL (it ends with /exec).');
else if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(apiUrl)) {
  fail('config.js: API_URL must look like https://script.google.com/macros/s/XXXX/exec  (got: ' + apiUrl + ')');
}

/* ---------- 2. inputs exist ---------- */
PUBLIC_FILES.forEach((f) => { if (!fs.existsSync(path.join(ROOT, f))) fail('Missing file: ' + f); });

/* ---------- 3. transform HTML ---------- */
function stripDemo(html) {
  return html.replace(/[ \t]*<script src="demo-api\.js"><\/script>\r?\n?/g, '');
}
const html = {};
['index.html', 'rsvp.html'].forEach((f) => { if (fs.existsSync(path.join(ROOT, f))) html[f] = stripDemo(read(f)); });

/* ---------- 4. verify the output is CSP-clean ---------- */
Object.keys(html).forEach((f) => {
  const h = html[f];
  if (/demo-api\.js/.test(h)) fail(f + ': still references demo-api.js');
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(h)) fail(f + ': has an inline <script>. The CSP blocks it.');
  if (/<style[\s>]/i.test(h)) fail(f + ': has a <style> block. The CSP blocks it.');
  if (/\sstyle="/i.test(h)) fail(f + ': has an inline style="" attribute. The CSP blocks it.');
  if (/\son[a-z]+="/i.test(h)) fail(f + ': has an inline event handler. The CSP blocks it.');
  const ext = h.match(/(?:src|href)="https?:\/\/[^"]+"/g) || [];
  ext.forEach((x) => fail(f + ': external resource ' + x + ' (everything must be self-hosted)'));
});
['app.js', 'rsvp.js', 'rsvp-hub.js', 'wheel.js', 'theme.js', 'qr.js'].forEach((f) => {
  if (!fs.existsSync(path.join(ROOT, f))) return;
  const s = read(f);
  if (/\beval\s*\(|new Function\s*\(|document\.write\s*\(/.test(s)) fail(f + ': uses eval / new Function / document.write');
  if (/\.innerHTML\s*=\s*[^'"\s;]/.test(s) || /insertAdjacentHTML|outerHTML\s*=/.test(s)) fail(f + ': writes HTML from a variable (XSS risk)');
  if (/style=["']|setAttribute\(\s*['"]style['"]/.test(s)) fail(f + ': sets an inline style attribute as text. The CSP blocks it (use element.style.x = ... instead).');
});
const css = fs.existsSync(path.join(ROOT, 'styles.css')) ? read('styles.css') : '';
(css.match(/url\(\s*["']?https?:[^)]*\)/g) || []).forEach((u) => fail('styles.css: external ' + u));
(css.match(/@import[^;]*;/g) || []).forEach((u) => fail('styles.css: ' + u));

if (errors.length) {
  console.error('\nBUILD STOPPED. Fix these first:\n');
  errors.forEach((e) => console.error('  x ' + e));
  console.error('');
  process.exit(1);
}

/* ---------- 5. headers ---------- */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' https://script.google.com https://script.googleusercontent.com",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests'
].join('; ');

const HEADERS = {
  'Content-Security-Policy': CSP,
  'Strict-Transport-Security': 'max-age=31536000',                      // no includeSubDomains/preload: those are hard to undo and can break other sites on the same domain
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), fullscreen=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex, nofollow'
};
const NO_STORE = { 'Cache-Control': 'no-cache' };
const IMMUTABLE = { 'Cache-Control': 'public, max-age=31536000, immutable' };

if (CHECK_ONLY) { console.log('Checks passed. API host: ' + new URL(apiUrl).host + '. Nothing written (--check).'); process.exit(0); }

/* ---------- 6. write dist ---------- */
fs.rmSync(DIST, { recursive: true, force: true });
PUBLIC_FILES.forEach((f) => {
  const to = path.join(DIST, f);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (html[f]) fs.writeFileSync(to, html[f]);
  else if (f === 'config.js' && argVal('api-url')) {
    const src = read('config.js');
    if (!/API_URL:\s*"[^"]*"/.test(src)) throw new Error('config.js: could not find API_URL: "..." to replace');
    fs.writeFileSync(to, src.replace(/API_URL:\s*"[^"]*"/, 'API_URL: ' + JSON.stringify(apiUrl)));
  } else fs.copyFileSync(path.join(ROOT, f), to);
});

// Netlify and Cloudflare Pages
const hdrLines = ['/*', ...Object.entries(HEADERS).map(([k, v]) => '  ' + k + ': ' + v), '/*.html', '  Cache-Control: no-cache', '/', '  Cache-Control: no-cache',
  '/config.js', '  Cache-Control: no-cache', '/assets/fonts/*', '  Cache-Control: public, max-age=31536000, immutable'];
fs.writeFileSync(path.join(DIST, '_headers'), hdrLines.join('\n') + '\n');

// Vercel
const vercel = {
  cleanUrls: false,
  trailingSlash: false,
  headers: [
    { source: '/(.*)', headers: Object.entries(HEADERS).map(([key, value]) => ({ key, value })) },
    { source: '/(.*)\\.html', headers: [{ key: 'Cache-Control', value: NO_STORE['Cache-Control'] }] },
    { source: '/', headers: [{ key: 'Cache-Control', value: NO_STORE['Cache-Control'] }] },
    { source: '/config.js', headers: [{ key: 'Cache-Control', value: NO_STORE['Cache-Control'] }] },
    { source: '/assets/fonts/(.*)', headers: [{ key: 'Cache-Control', value: IMMUTABLE['Cache-Control'] }] }
  ]
};
fs.writeFileSync(path.join(DIST, 'vercel.json'), JSON.stringify(vercel, null, 2) + '\n');

let bytes = 0, count = 0;
(function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { bytes += fs.statSync(p).size; count++; } }); })(DIST);
console.log('Built ' + path.relative(process.cwd(), DIST) + '  (' + count + ' files, ' + Math.round(bytes / 1024) + ' KB)');
console.log('API host in the CSP: ' + new URL(apiUrl).host);
console.log('Upload the CONTENTS of ' + path.relative(process.cwd(), DIST) + ' (not the project folder).');
