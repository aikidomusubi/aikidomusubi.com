// Words stay readable under the pointer and under the keyboard.
//
// A hover or focus rule written for a light page does its damage on a dark one:
// the site-wide yellow behind a hovered link once left white words on yellow.
// So every distinct link and button, on every built page, is put into hover and
// focus in Chrome and its words are measured against what is then behind them.
//
//   node scripts/hover.mjs [path/to/_site]     exit 1 on any unreadable state
//
// It fails only where the state is what breaks it: readable at rest, unreadable
// hovered or focused. tools/qa.py runs it.
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, relative } from 'node:path';
import puppeteer from 'puppeteer-core';

const SITE = process.argv[2] ?? join(import.meta.dirname, '..', '..', '..', '_site');
const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].find(existsSync);
if (!CHROME) { console.log('hover: no Chrome found — skipped'); process.exit(0); }

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  let file = join(SITE, normalize(decodeURIComponent(req.url.split('?')[0])));
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, r));
const BASE = `http://localhost:${server.address().port}`;

async function pages(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await pages(p));
    else if (e.name === 'index.html') {
      const html = await readFile(p, 'utf8');
      if (!/http-equiv=["']?refresh/i.test(html)) out.push('/' + relative(SITE, p).replace(/index\.html$/, ''));
    }
  }
  return out;
}

// Runs in the page: the contrast of the words of one element as it is styled now.
// null where it cannot be known (a photograph or a gradient behind the words).
function measure(id) {
  const el = document.querySelector(`[data-hv="${id}"]`);
  const rgba = (c) => {
    let m = /^rgba?\(([^)]+)\)/.exec(c);
    if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; }
    m = /^color\(srgb ([^)]+)\)/.exec(c);
    if (m) { const p = m[1].split(/[ /]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1]; }
    return null;
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const ground = (node) => {
    const layers = [];
    for (let n = node; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== 'none') return null;
      const c = rgba(s.backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    return layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255]);
  };
  const lum = (c) => { const v = c.map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let worst = null;
  const look = (node, text) => {
    const s = getComputedStyle(node), fg = rgba(s.color), bg = ground(node);
    if (!fg || !bg || fg[3] === 0) return;
    let op = fg[3];
    for (let n = node; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity);
    if (op === 0) return;
    const r = ratio(over([fg[0], fg[1], fg[2], op], bg), bg);
    const size = parseFloat(s.fontSize), large = size >= 24 || (size >= 18.6 && Number(s.fontWeight) >= 700);
    const need = text ? (large ? 3 : 4.5) : 3;
    const got = { r: Math.round(r * 100) / 100, need, text: (text || el.getAttribute('aria-label') || '(icon)').slice(0, 40), fg: s.color, bg: `rgb(${bg.map(Math.round).join(', ')})` };
    if (!worst || got.r / got.need < worst.r / worst.need) worst = got;
  };
  for (let n; (n = walk.nextNode());) {
    const t = n.textContent.trim();
    if (t && !n.parentElement.closest('.sr-only, .visually-hidden, svg, noscript')) look(n.parentElement, t);
  }
  if (!worst && el.querySelector('svg')) look(el.querySelector('svg'), '');
  return worst;
}

// Runs in the page: number one of each kind of control not yet measured.
function pick(seen) {
  const chain = (el) => { const out = []; for (let n = el; n && n !== document.body && out.length < 5; n = n.parentElement) out.push(n.tagName.toLowerCase() + [...n.classList].filter((c) => !/^is-|-[A-Za-z0-9]{8}$/.test(c)).map((c) => '.' + c).join('')); return out.join('<'); };
  const ids = [], have = new Set(seen);
  let i = 0;
  for (const el of document.querySelectorAll('a[href], button, summary, label[for], [role=tab], [role=button]')) {
    const attrs = ['aria-current', 'aria-pressed', 'aria-selected', 'aria-expanded'].map((a) => el.getAttribute(a) ?? '').join('');
    const key = chain(el) + attrs;
    if (have.has(key)) continue;
    have.add(key); el.setAttribute('data-hv', String(i)); ids.push({ id: i++, key, what: chain(el).split('<').slice(0, 3).join(' < ') });
  }
  return ids;
}

const list = (await pages(SITE)).sort();
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new' });
const page = await browser.newPage();
await page.setRequestInterception(true);
page.on('request', (r) => r.url().startsWith(BASE) && !/\.(jpe?g|webp|png|mp4)$/.test(r.url()) ? r.continue() : r.abort());
const cdp = await page.createCDPSession();
const seen = new Set(), bad = [], unknown = new Set();
let tried = 0;
// The desktop page, and the phone's: its menu and drawers are other rules.
for (const width of [1200, 390]) for (const url of list) {
  await page.setViewport({ width, height: 900 });
  await page.goto(BASE + url, { waitUntil: 'load' });
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  const found = (await page.evaluate(pick, [...seen].filter((k) => k.startsWith(width + ' ')).map((k) => k.slice(String(width).length + 1))));
  if (!found.length) continue;
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  for (const f of found) {
    seen.add(width + ' ' + f.key);
    const rest = await page.evaluate(measure, f.id);
    if (!rest) { unknown.add(f.what); continue; }
    if (rest.r < rest.need) continue;
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-hv="${f.id}"]` });
    if (!nodeId) continue;
    tried++;
    for (const [state, forced] of [['hover', ['hover']], ['keyboard focus', ['focus', 'focus-visible']]]) {
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: forced });
      const got = await page.evaluate(measure, f.id);
      if (got && got.r < got.need) bad.push({ ...got, state, url, what: f.what, rest: rest.r });
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
    }
  }
}
await browser.close();
server.close();
for (const b of bad) console.log(`FAIL ${b.state}: «${b.text}» ${b.r}:1 (${b.rest}:1 at rest) ${b.fg} on ${b.bg} · ${b.what} · ${b.url}`);
console.log(`hover: ${list.length} pages, ${tried} kinds of control, ${bad.length} unreadable states, ${unknown.size} over a picture and not measured`);
if (process.argv.includes('--unknown')) for (const u of unknown) console.log('  picture behind: ' + u);
process.exit(bad.length ? 1 : 0);
