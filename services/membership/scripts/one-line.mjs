// A label is one line, and buttons that sit side by side stay side by side.
//
// Titles and sentences may wrap. A button, a menu item, a tab, a chip and a
// small spaced-out label may not: at phone widths, in any of the four
// languages. People who enlarge their own text are not covered, on purpose.
//
//   node scripts/one-line.mjs [path/to/_site]     exit 1 on any broken label
//
// The same Chrome and static server as a11y.mjs. tools/qa.py runs it.
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, relative } from 'node:path';
import puppeteer from 'puppeteer-core';
import { broken, WIDTHS } from './one-line-page.mjs';

const SITE = process.argv[2] ?? join(import.meta.dirname, '..', '..', '..', '_site');
const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].find(existsSync);
if (!CHROME) { console.log('one-line: no Chrome found — skipped'); process.exit(0); }

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.json': 'application/json' };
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

const list = (await pages(SITE)).sort();
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new' });
const found = new Map();
const add = (f, url, w) => {
  const key = `${f.kind}|${f.what}|${f.text}`;
  const row = found.get(key) ?? { ...f, url, widths: new Set(), urls: new Set() };
  row.widths.add(w); row.urls.add(url); found.set(key, row);
};
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', (r) => r.url().startsWith(BASE) && !/\.(jpe?g|webp|png|mp4)$/.test(r.url()) ? r.continue() : r.abort());
  while (next < list.length) {
    const url = list[next++];
    await page.setViewport({ width: 1200, height: 900 });
    await page.goto(BASE + url, { waitUntil: 'load' });
    await page.addStyleTag({ content: '*{transition:none!important;animation:none!important;scroll-behavior:auto!important}' });
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2000))]));
    const wide = new Set((await page.evaluate(broken)).pairs.filter((p) => !p.stacked).map((p) => p.text));
    for (const w of WIDTHS) {
      await page.setViewport({ width: w, height: 800 });
      // A timer, not a frame: a tab in the background is never drawn.
      await page.evaluate(() => new Promise((r) => setTimeout(r, 60)));
      const got = await page.evaluate(broken);
      for (const f of got.wraps) add(f, url, w);
      for (const p of got.pairs) if (p.stacked && wide.has(p.text)) add(p, url, w);
    }
  }
}));
await browser.close();
server.close();

const rows = [...found.values()].sort((a, b) => a.what.localeCompare(b.what));
for (const f of rows) {
  console.log(`FAIL ${f.kind === 'pair' ? 'stacked' : 'two lines'}: «${f.text}» ${f.what} at ${[...f.widths].join('/')} on ${f.url}${f.urls.size > 1 ? ` (+${f.urls.size - 1} more)` : ''}`);
}
console.log(`one-line: ${list.length} pages, ${rows.length} broken`);
process.exit(rows.length ? 1 : 0);
