// The pictures a shared link shows, one per language, at 1200 × 630:
//
//   node tools/make-share.mjs
//
// The design manual's rule: the photograph, the wordmark file and one line.
// The line is the home page's own title (_data/translations.yml) without the
// name, which the wordmark already says. Writes
// images/index-8oGCaMDs-share-{es,ca,en,ja}.jpg, which header.html names.
// The files carry no cache token, so a changed picture needs a new name.
//
// Uses the headless Chrome tooling of services/membership (npm install there).
import puppeteer from '../services/membership/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = process.argv[2] || ROOT + 'images/';
const PHOTO = process.argv[3] || ROOT + 'images/access-information-NdxqmVbV-aikido-musubi-room.jpg';
const url = (f, type) => `data:${type};base64,${readFileSync(f).toString('base64')}`;

const titles = /^home_title:\n((?:\s+\w\w: .*\n)+)/m.exec(readFileSync(ROOT + '_data/translations.yml', 'utf8'))[1];
const lines = Object.fromEntries([...titles.matchAll(/(\w\w): "[^·"]*·\s*([^"]+)"/g)].map((m) => [m[1], m[2]]));

const css = `@font-face{font-family:Jost;src:url(${url(ROOT + 'fonts/jost-latin.woff2', 'font/woff2')});font-weight:100 900}
@font-face{font-family:JP;src:url(${url(ROOT + 'fonts/noto-sans-jp-700-g5.woff2', 'font/woff2')})}
*{margin:0;padding:0}body{width:1200px;height:630px;overflow:hidden;position:relative;color:#fff}
.photo{width:1200px;height:630px;object-fit:cover;display:block}
.fade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(17,19,20,0) 42%,rgba(17,19,20,.58) 68%,rgba(17,19,20,.86) 92%)}
.mark{position:absolute;left:72px;bottom:64px;width:420px}
p{position:absolute;right:72px;bottom:72px;font:600 34px/1.2 Jost}
:lang(ja) p{font:700 30px/1.2 JP}`;

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new' });
const page = await browser.newPage();
await page.setViewport({ width: 1200, height: 630 });
for (const [lang, line] of Object.entries(lines)) {
  await page.setContent(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>${css}</style><body>
<img class="photo" src="${url(PHOTO, 'image/jpeg')}"><div class="fade"></div>
<img class="mark" src="${url(ROOT + 'graphics/logo-00-wordmark-white.svg', 'image/svg+xml')}"><p>${line}</p>`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const jpg = await page.screenshot({ type: 'jpeg', quality: 84 });
  writeFileSync(`${OUT}index-8oGCaMDs-share-${lang}.jpg`, jpg);
  console.log(`  index-8oGCaMDs-share-${lang}.jpg  ${(jpg.length / 1024).toFixed(0)} KB  ${line}`);
}
await browser.close();
