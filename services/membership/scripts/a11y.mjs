// axe-core over the membership pages, in the state a person actually sees.
//
// tools/qa.py reads the built HTML, so it cannot see what scripts build — the
// steps, the live totals, the review table, the error summary. That is the
// exact gap CLAUDE.md records for the calendar's buttons. This drives the
// signup in headless Chrome through all four steps, with an error shown on
// the way, in all four languages, at desktop and phone widths, and runs axe
// (WCAG 2.0, 2.1 and 2.2, A and AA) at every stop. Zero violations allowed
// (spec 5.5).
//
// The dojo's panel (/panel/) is the Worker's, not Jekyll's, so
// scripts/panel-serve.ts runs the Worker locally with the demo families, and
// the panel is USED here in Chrome, not just loaded: sign in with the emailed
// code, press Recibida, Deshacer, open a family, a confirmation, sign out.
// Each stop is audited, at the same two widths. A button that does nothing in
// a real browser fails here even when every unit test passes.
//
// A11Y_WIDTH=375 runs one width only, so that two can run side by side.
// A11Y_SHOTS=<dir> also saves a screenshot of every panel stop at each width.
//
//   node scripts/a11y.mjs [path/to/_site]       exit 1 on any violation
//
// Uses the Chrome already installed (puppeteer-core), and a tiny static
// server over _site, so it needs no network and no dev server.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';
import { broken, WIDTHS } from './one-line-page.mjs';

const require = createRequire(import.meta.url);
const AXE = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
const SITE = process.argv[2] ?? join(import.meta.dirname, '..', '..', '..', '_site');
const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].find(existsSync);
if (!CHROME) { console.log('a11y: no Chrome found — skipped'); process.exit(0); }
if (!existsSync(SITE)) { console.log(`a11y: ${SITE} does not exist — build first`); process.exit(1); }

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.json': 'application/json' };
const panelProc = spawn('node', ['--experimental-strip-types', '--no-warnings', join(import.meta.dirname, 'panel-serve.ts')],
  { cwd: join(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'inherit'] });
const PANEL = await new Promise((resolve, reject) => {
  const rl = createInterface({ input: panelProc.stdout });
  // The Worker logs to stdout too (the register's first sync): wait for the port.
  rl.on('line', (l) => { try { const { port } = JSON.parse(l); if (port) resolve(`http://localhost:${port}`); } catch { /* a log line */ } });
  panelProc.once('exit', (c) => reject(new Error(`panel-serve exited ${c}`)));
});
panelProc.stdout.resume();
// However this script ends, the local Worker ends with it: left running, it
// holds the stderr that qa.py is reading, and the whole QA run hangs.
process.on('exit', () => panelProc.kill());
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1));

const server = createServer(async (req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(SITE, p);
  try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); } catch { /* 404 below */ }
  try {
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise((r) => server.listen(0, r));
const ORIGIN = `http://localhost:${server.address().port}`;

const PAGES = {
  es: { signup: '/inscripcion/', others: ['/inscripcion/gracias/', '/inscripcion/gracias/#efectivo', '/miembros/', '/desistimiento/', '/desistimiento/recibido/', '/condiciones-de-la-cuota/', '/cuotas/'] },
  ca: { signup: '/ca/inscripcio/', others: ['/ca/inscripcio/gracies/', '/ca/inscripcio/gracies/#efectivo', '/ca/membres/', '/ca/desistiment/', '/ca/condicions-de-la-quota/'] },
  en: { signup: '/en/sign-up/', others: ['/en/sign-up/thank-you/', '/en/sign-up/thank-you/#efectivo', '/en/members/', '/en/withdrawal/', '/en/membership-terms/'] },
  ja: { signup: '/ja/sign-up/', others: ['/ja/sign-up/thank-you/', '/ja/sign-up/thank-you/#efectivo', '/ja/members/', '/ja/withdrawal/', '/ja/membership-terms/'] }
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] });
let failures = 0;
const seen = new Set();

async function audit(page, label) {
  // The cookie banner is not this page's business, and it is audited elsewhere.
  // The site fades every page in; measuring contrast mid-fade reports colours
  // nobody sees, so wait for every animation to finish.
  await page.evaluate(async () => {
    document.getElementById('cookieBanner')?.remove();
    // From the top: once scrolled, the site's sticky nav sits over whatever
    // passes under it, and axe reports those as crowded targets. That is a
    // property of a scroll position, not of the page.
    window.scrollTo({ top: 0, behavior: 'instant' });
    // Scrolling back is itself a change, so the wait comes after it. A step
    // change scrolls the page and shrinks the nav; returning to the top
    // un-shrinks it, a 0.28s transition nav.js starts from a rAF. About 100ms
    // in, the utility strip is half open and clips the language links, and axe
    // reported them as undersized targets (1 run in 3, 2026-10-15) — at rest
    // and fully shrunk they pass. So: two frames for nav.js to apply its state,
    // then wait out every running animation and transition, and look again in
    // case one finishing started another.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (let run; (run = document.getAnimations().filter((a) => a.playState === 'running')).length;) {
      await Promise.all(run.map((a) => a.finished.catch(() => null)));
    }
  });
  if (!(await page.evaluate(() => typeof window.axe !== 'undefined'))) await page.evaluate(AXE);
  const r = await page.evaluate(async () => {
    const out = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return out.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
  });
  for (const v of r) {
    const key = `${label.split(' ')[0]}|${v.id}|${v.nodes[0]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    failures++;
    console.log(`  FAIL ${label}: ${v.id} (${v.impact}) — ${v.help}\n       ${v.nodes.join('\n       ')}`);
  }
}

// On a phone, every button and tag of the panel stays on one line.
async function oneLine(page, name, width) {
  if (width > 400) return;
  const was = page.viewport();
  for (const w of WIDTHS) {
    await page.setViewport({ ...was, width: w });
    for (const f of (await page.evaluate(broken)).wraps) {
      const key = `one-line|${f.what}|${f.text}`;
      if (seen.has(key)) continue;
      seen.add(key); failures++;
      console.log(`  FAIL /panel/${name} @${w}: two lines: «${f.text}» ${f.what}`);
    }
  }
  await page.setViewport(was);
}

// One stop in the panel: audited, checked for sideways scroll, photographed.
async function stop(page, name, width) {
  await audit(page, `/panel/${name} @${width}`);
  await oneLine(page, name, width);
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
    failures++; console.log(`  FAIL /panel/${name} @${width}: the page scrolls sideways`);
  }
  // A panel with overflow hidden cuts a long button off without any scroll.
  // Only what is drawn: a closed <details> still gives its buttons a position.
  const cut = await page.$$eval('main .btn', (bs) => bs.filter((b) => b.checkVisibility() && b.getBoundingClientRect().right > window.innerWidth).map((b) => b.textContent.trim()));
  if (cut.length) { failures++; console.log(`  FAIL /panel/${name} @${width}: cut off at the edge: ${cut.join(' / ')}`); }
  if (process.env.A11Y_SHOTS) {
    mkdirSync(process.env.A11Y_SHOTS, { recursive: true });
    await page.screenshot({ path: join(process.env.A11Y_SHOTS, `${name}-${width}.png`), fullPage: true });
  }
}

async function expectText(page, sel, text, what) {
  const got = await page.$eval(sel, (el) => el.textContent).catch(() => '');
  if (!got.includes(text)) throw new Error(`${what}: expected "${text}" in ${sel}, got "${got.trim().slice(0, 80)}"`);
}

// To the middle of the screen first, as somebody would scroll: at 375 the menu is
// fixed at the bottom, and a click on what is under it opens the menu instead.
const submit = async (page, sel) => {
  await page.$eval(sel, (e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click(sel)]);
};

async function panel(page, width) {
  const client = await page.createCDPSession();
  await client.send('Network.clearBrowserCookies');
  await page.goto(`${PANEL}/panel/`, { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', 'Entrar en el panel', 'not signed in goes to the sign-in page');
  await stop(page, 'entrar', width);
  await page.type('#email', 'admin@aikidomusubi.com');
  await submit(page, 'form button[type=submit]');
  await expectText(page, 'h1', 'Escribe el código', 'the email form');
  await stop(page, 'codigo', width);
  const code = await (await fetch(`${PANEL}/__code`)).text();
  if (!/^\d{6}$/.test(code)) throw new Error('no code was emailed');
  await page.type('#code', code);
  await submit(page, 'form button[type=submit]');
  await expectText(page, 'h1', 'Buen', 'the code form');
  await stop(page, 'pendiente', width);
  // Pendiente's other two arrangements, each with the same lines to press, and back.
  const lines = () => page.$$eval('li.task form, li.task a.btn', (x) => x.length);
  const here = await lines();
  for (const v of ['urgencia', 'persona', 'lugar']) {
    await page.goto(`${PANEL}/panel/?vista=${v}`, { waitUntil: 'networkidle0' });
    if ((await lines()) !== here) throw new Error(`the ${v} view does not offer the same buttons`);
    await stop(page, `pendiente-${v}`, width);
  }
  await submit(page, 'li.task[data-k=paper] form button[type=submit]');
  await expectText(page, '.toast', 'recibida', 'pressing Recibida');
  await stop(page, 'pendiente-hecho', width);
  // The keikogi's three steps: ordered, received, handed over; each keeps it on
  // the list until the last, and the last taken back leaves it received.
  await submit(page, 'form:has(input[name=a][value=keikogi_ordered]) button');
  await expectText(page, '.toast', 'pedido. Cuando llegue', 'pressing Pedido');
  await submit(page, 'form:has(input[name=a][value=keikogi_received]) button');
  await expectText(page, '.toast', 'recibido. Sigue aquí', 'pressing Recibido');
  await submit(page, '.toast form button');
  await expectText(page, '.toast', 'vuelve a estar por recibir', 'undoing Recibido');
  await submit(page, 'li.task[data-k=paper] form button[type=submit]');
  await submit(page, '.toast form button');
  await expectText(page, '.toast', 'Deshecho', 'pressing Deshacer');
  // The cash: what to take to the bank, Ingresado, and back from "Hecho hace poco".
  const bank = () => page.$$eval('[aria-labelledby=g-bank] .task', (x) => x.length);
  if ((await bank()) !== 1) throw new Error('Pendiente has no cash to take to the bank');
  await submit(page, '[aria-labelledby=g-bank] form button');
  await expectText(page, '.toast', 'Ingreso de', 'pressing Ingresado');
  if (await bank()) throw new Error('Ingresado left the task on the list');
  await expectText(page, '[aria-labelledby=g-recent]', 'Efectivo ingresado', 'the deposit in Hecho hace poco');
  await stop(page, 'efectivo-ingresado', width);
  await submit(page, '[aria-labelledby=g-recent] form[action="/panel/efectivo"] button');
  await expectText(page, '.toast', 'vuelve a estar pendiente', 'undoing Ingresado');
  if ((await bank()) !== 1) throw new Error('Deshacer did not put the cash back');
  // The instructors: the reminder with its amount, Pago enviado, Deshacer; then the
  // page itself, paid and undone again so the next width finds it the same.
  const due = () => page.$$eval('[aria-labelledby=g-ins] .task', (x) => x.length);
  const owed = await due();
  if (!owed) throw new Error('Pendiente has no payment to an instructor');
  // On its own page the button is always there: live for who is owed, at rest
  // for the rest, and at rest once pressed.
  const boxes = () => page.$$eval('.paybox .btn', (x) => x.map((b) => (b.disabled ? 0 : 1)));
  await page.goto(`${PANEL}/panel/instructores`, { waitUntil: 'networkidle0' });
  const payBefore = await boxes();
  if (!payBefore.length || !payBefore.includes(1)) throw new Error('Instructores has no live Pago enviado');
  await stop(page, 'instructores-por-pagar', width);
  await page.goto(`${PANEL}/panel/`, { waitUntil: 'networkidle0' });
  await submit(page, '[aria-labelledby=g-ins] .task form button');
  await expectText(page, '.toast', 'Pago a Rosa Duran apuntado', 'pressing Pago enviado');
  if ((await due()) !== owed - 1) throw new Error('Pago enviado left the payment on the list');
  await page.goto(`${PANEL}/panel/instructores`, { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', 'Instructores', 'the instructors page');
  const payAfter = await boxes();
  if (payAfter.length !== payBefore.length || payAfter.filter(Boolean).length !== payBefore.filter(Boolean).length - 1) throw new Error('Pago enviado is not at rest payAfter the payment');
  await page.$$eval('details.insd', (ds) => ds.forEach((d) => { d.open = true; }));
  await stop(page, 'instructores', width);
  // A month's statement, as it is handed to an instructor.
  await page.goto(await page.$eval('[aria-labelledby=ins-done] .ext-link', (x) => x.href), { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', 'Extracto', 'the month\u2019s statement');
  await stop(page, 'extracto', width);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/extracto-${width}.png`, fullPage: true });
  if (process.env.SHOTS) { await page.emulateMediaType('print'); await page.pdf({ path: `${process.env.SHOTS}/extracto-${width}.pdf`, format: 'A4', printBackground: true, margin: { top: '16mm', left: '14mm', right: '14mm', bottom: '16mm' } }); await page.emulateMediaType('screen'); }
  await page.goto(`${PANEL}/panel/instructores`, { waitUntil: 'networkidle0' });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/instructores-${width}.png`, fullPage: true });
  await submit(page, '[aria-labelledby=ins-done] form button');
  await expectText(page, '.toast', 'vuelve a estar pendiente', 'undoing a payment');
  if ((await boxes()).filter(Boolean).length !== payBefore.filter(Boolean).length) throw new Error('Deshacer did not put the payment back');
  await stop(page, 'instructores-pendiente', width);
  // Dinero: every figure open, as somebody checking one would have it.
  await page.goto(`${PANEL}/panel/dinero`, { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', 'Dinero', 'the money page');
  await stop(page, 'dinero', width);
  // The filters, pressed: the chart and the month change with no new page.
  const shown = () => page.$$eval('.plotbox', (x) => x.filter((b) => b.offsetParent).map((b) => b.querySelector('.cols12').getAttribute('aria-label')).join('|'));
  const press = async (g, v, want) => {
    await page.$$eval(`a[data-g="${g}"][data-v="${v}"]`, (x) => x.find((a) => a.offsetParent).click());
    if ((await shown()) !== want) throw new Error(`the filter ${g}=${v} shows «${await shown()}»`);
  };
  if ((await shown()) !== 'Cobrado cada mes') throw new Error(`Dinero opens on «${await shown()}»`);
  await press('medio', 'domiciliacion', 'Cobrado cada mes, por domiciliación');
  await press('ver', 'comisiones', 'Comisiones de cada mes');
  await stop(page, 'dinero-comisiones', width);
  await press('ver', 'banco', 'Ingresado en el banco cada mes');
  const month = await page.$$eval('.cols12 a', (x) => { const l = x.filter((a) => a.offsetParent); const a = l[l.length - 2]; a.click(); return a.getAttribute('data-v'); });
  if ((await page.$$eval('.month > :not([hidden])', (x) => x.map((d) => d.getAttribute('data-p')).join())) !== month) throw new Error('pressing a month did not open it');
  await stop(page, 'dinero-banco', width);
  // The same choice by its address, as with no script.
  await page.goto(`${PANEL}/panel/dinero?ver=dojo&mes=${month}`, { waitUntil: 'networkidle0' });
  if ((await shown()) !== 'Queda para el dojo cada mes') throw new Error('the address does not carry the filter');
  await page.$$eval('details.insd', (ds) => ds.forEach((d) => { d.open = true; }));
  await stop(page, 'dinero-abierto', width);
  await page.goto(`${PANEL}/panel/dinero/comisiones`, { waitUntil: 'networkidle0' });
  await expectText(page, '#main', 'Qué cobra Stripe, y por qué', 'the fees page');
  await stop(page, 'comisiones', width);
  await page.goto(`${PANEL}/panel/dinero/movimientos?mes=todo`, { waitUntil: 'networkidle0' });
  const many = await page.$$eval('[aria-labelledby=mv] .task', (x) => x.length);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.select('#mv-tipo', 'comisiones')]);
  const few = await page.$$eval('[aria-labelledby=mv] .task', (x) => x.length);
  if (!few || few >= many) throw new Error(`choosing only the fees left ${few} of ${many} movements`);
  await page.goto(`${PANEL}/panel/dinero/movimientos?mes=todo`, { waitUntil: 'networkidle0' });
  await stop(page, 'movimientos', width);
  // Undoing later, with the message long gone: from "Hecho hace poco", and
  // from the person's own file.
  await page.goto(`${PANEL}/panel/`, { waitUntil: 'networkidle0' });
  await expectText(page, '[aria-labelledby=g-recent]', 'desde el correo', 'the recent marks');
  await submit(page, '[aria-labelledby=g-recent] form button');
  await expectText(page, '.toast', 'la hoja vuelve a estar por recoger', 'undoing a recent mark');
  await page.goto(`${PANEL}/panel/miembros?id=sub_demoVila0001`, { waitUntil: 'networkidle0' });
  await stop(page, 'familia-deshacer', width);
  await submit(page, '.person .do form:last-child button');
  await expectText(page, '.toast', 'el keikogi vuelve a estar por entregar', 'undoing from the person');
  await page.goto(`${PANEL}/panel/miembros`, { waitUntil: 'networkidle0' });
  await stop(page, 'miembros', width);
  await submit(page, '.fam a.open');
  await expectText(page, '#fam-h', '', 'opening a family');
  await stop(page, 'familia', width);
  await page.click('details.fix:has(input[name=a][value=lang]) summary');
  await stop(page, 'familia-idioma', width);
  await submit(page, 'form:has(input[name=a][value=lang]) button');
  await expectText(page, '.toast', 'los correos a la familia', 'changing the language of the emails');
  await page.goto(`${PANEL}/panel/confirmar?a=age&s=sub_demoSerra001&n=2&back=p`, { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', '17 o más', 'the confirmation');
  await stop(page, 'confirmar', width);
  await submit(page, '.sheet form button[type=submit]');
  await expectText(page, '.toast', 'Pol pasa', 'confirming');
  // Cash: the group on Pendiente, Cobrado with its amount, and a cash family.
  await page.goto(`${PANEL}/panel/confirmar?a=cash_paid&s=sub_demoFerrer01&back=p`, { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', 'en efectivo', 'the Cobrado confirmation');
  await stop(page, 'cobrado', width);
  await submit(page, '.sheet form button[type=submit]');
  await expectText(page, '.toast', 'Cobro en efectivo', 'confirming Cobrado');
  await page.goto(`${PANEL}/panel/miembros?id=sub_demoSerra001`, { waitUntil: 'networkidle0' });
  await expectText(page, '.actions', 'Pasar a tarjeta', 'a cash family');
  await stop(page, 'familia-efectivo', width);
  // A returned debit: asked about on Pendiente, confirmed with its amounts, and on the family's page.
  await page.goto(`${PANEL}/panel/`, { waitUntil: 'networkidle0' });
  await expectText(page, '[aria-labelledby=g-decide]', 'Lo asume el dojo', 'the returned debits');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('li.task[data-k=debit] a.btn')]);
  await expectText(page, 'h1', '3,50', 'the returned debit confirmation');
  await stop(page, 'recibo-devuelto', width);
  await submit(page, '.sheet form button[type=submit]');
  await expectText(page, '.toast', 'La familia ya tiene el correo', 'adding what a returned debit cost');
  await expectText(page, '.toast', 'Deshacer', 'and its Deshacer');
  await page.goto(`${PANEL}/panel/miembros?id=sub_demoGil00001`, { waitUntil: 'networkidle0' });
  await expectText(page, '.actions', 'Deshacer', 'a family with it added');
  await stop(page, 'familia-recibo', width);
  await page.goto(`${PANEL}/panel/confirmar?a=withdraw&s=sub_demoFont0001&back=p`, { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', 'desistimiento', 'the withdrawal confirmation');
  await stop(page, 'desistimiento', width);
  await page.goto(`${PANEL}/panel/confirmar?a=leave&s=sub_demoGarcia01&back=m`, { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', 'meses no empezados', 'the early-leave confirmation');
  await stop(page, 'baja-devolucion', width);
  await page.goto(`${PANEL}/panel/miembros?f=antiguos`, { waitUntil: 'networkidle0' });
  await stop(page, 'antiguos', width);
  await submit(page, '.fam a.open');
  await expectText(page, '.banner', 'terminó', 'a former membership');
  await stop(page, 'antiguo', width);
  await page.goto(`${PANEL}/panel/ayuda`, { waitUntil: 'networkidle0' });
  await page.$$eval('.faq details', (ds) => ds.forEach((d) => { d.open = true; }));
  await stop(page, 'ayuda', width);
  // Transición, with the invented register panel-serve loaded through the
  // real sync endpoint; "Corregir fecha" open, since that is what overlapped.
  await page.goto(`${PANEL}/panel/transicion`, { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', 'Transición', 'the transition page');
  await page.$$eval('details.fix', (ds) => ds.forEach((d) => { d.open = true; }));
  await stop(page, 'transicion', width);
  await expectText(page, '.top .role', 'Admin', 'the header shows the role and no name');
  await page.goto(`${PANEL}/panel/registro`, { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', 'No encontrado', 'Registro is the maintainer\'s only');
  await page.goto(`${PANEL}/__empty`, { waitUntil: 'networkidle0' });
  await stop(page, 'vacio', width);
  await page.goto(`${PANEL}/panel/`, { waitUntil: 'networkidle0' });
  await submit(page, '.top .out');
  await expectText(page, 'h1', 'Entrar en el panel', 'signing out');
  // The maintainer: greeted by name, the register's link, and Registro.
  await page.type('#email', 'info@aikidomusubi.com');
  await submit(page, 'form button[type=submit]');
  await new Promise((r) => setTimeout(r, 1100));
  const code2 = await (await fetch(`${PANEL}/__code`)).text();
  await page.type('#code', code2);
  await submit(page, 'form button[type=submit]');
  await expectText(page, 'h1', 'Juanma', 'the maintainer is greeted by name');
  await page.goto(`${PANEL}/panel/registro`, { waitUntil: 'networkidle0' });
  await expectText(page, 'h1', 'Registro', 'the Registro page');
  await expectText(page, '.banner', 'Hoja leída', 'the sheet has been read');
  // Every editor and "Ya tiene fila" open, as Juanma would see them.
  await page.$$eval('details.fix', (ds) => ds.forEach((d) => { d.open = true; }));
  await stop(page, 'registro', width);
  await expectText(page, '.group .tasks', 'Idioma de los correos', 'the language is compared');
  // Decide one difference and take it back: Ignorar, then Volver a mostrar.
  // (The writes themselves are in test/register.test.ts; this leaves the
  // demo as it found it for the next width.)
  await page.$$eval('details.fix', (ds) => ds.forEach((d) => { d.open = false; }));
  const count = () => page.$$eval('li.diff', (ls) => ls.length);
  const before = await count();
  await submit(page, 'li.diff form:has(input[name=choice][value=ignore]) button');
  await expectText(page, '.toast', 'Hecho', 'a difference ignored');
  if ((await count()) !== before - 1) throw new Error(`Registro: ${before} differences before ignoring one, ${await count()} after`);
  await stop(page, 'registro-hecho', width);
  await submit(page, 'form:has(input[name=choice][value=restore]) button');
  if ((await count()) !== before) throw new Error(`Registro: ${before} differences before, ${await count()} after restoring`);
  await submit(page, '.top .out');
}

async function state(page) {
  return page.evaluate(() => ({
    step: document.querySelector('.su-step:not([hidden])')?.getAttribute('data-step'),
    errors: [...document.querySelectorAll('#su-errors li')].map((l) => l.textContent)
  }));
}

// A real mouse click, aimed where a person would aim: at a control in the
// middle of the screen. page.click and Locator.click both treat a control as
// "in view" once any of it intersects the viewport and then fire at its centre
// — and at 375px the bottom 52px of the viewport is the pinned legal strip.
// A chip or a "next" button resting at the foot of the screen took the click
// on .ft-strip instead: on 2026-10-15, one run in six lost a chip on
// /ja/sign-up/, the walk carried on, and the failure surfaced two steps later
// as "Node is either not clickable" on a step-2 radio still hidden. (Focus is
// not the problem: membership.less's scroll-padding keeps a focused field
// clear of the strip; this is only about where a synthetic pointer lands.)
//
// So centre it first; the Locator then waits for it to be enabled and hold
// the same box for two frames. A radio or checkbox must then BE checked, and
// `next` must reach the next step — a lost click is named where it happens,
// not two steps later.
async function click(page, sel) {
  await page.$eval(sel, (el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.locator(sel).click();
  const checked = await page.$eval(sel, (el) => (el.type === 'radio' || el.type === 'checkbox') ? el.checked : null);
  if (checked === false) throw new Error(`clicked ${sel} and it is not checked`);
}

async function next(page, n) {
  await click(page, `.su-step[data-step="${n}"] .su-next`);
  const s = await state(page);
  if (s.step !== String(n + 1)) throw new Error(`step ${n} did not advance: ${s.errors.join(' / ')}`);
}

async function signup(page, lang, path) {
  await page.goto(ORIGIN + path, { waitUntil: 'networkidle0' });
  await audit(page, `${path} step 1`);
  // Continue with nothing filled in: the error summary and inline errors.
  await click(page, '.su-step[data-step="1"] .su-next');
  await audit(page, `${path} step 1 errors`);
  await page.type('#su-p1-given', lang === 'ja' ? '花子' : 'Ana');
  await page.type('#su-p1-family', lang === 'ja' ? '山田' : 'García');
  await click(page, '#su-p1 input[name="p1_cat"][value="adult"]');
  await click(page, '#su-add');
  await page.type('#su-p2-given', lang === 'ja' ? '花' : 'Lía');
  await page.type('#su-p2-family', lang === 'ja' ? '山田' : 'García');
  await click(page, '#su-p2 input[name="p2_cat"][value="youth"]');
  await page.select('#su-p2-bm', '3');
  await page.select('#su-p2-by', '2014');
  await click(page, '#su-p2 input[name="p2_rate"][value="sc"]');
  await page.select('#su-p2-venue', 'sant-adria');
  await audit(page, `${path} step 1 filled`);
  await next(page, 1);
  await audit(page, `${path} step 2`);
  await click(page, 'input[name="period"][value="monthly"]');
  await next(page, 2);
  await audit(page, `${path} step 3`);
  await click(page, 'input[name="holder"][value="p1"]');
  await page.type('#su-email', 'ana@example.com');
  if ((await page.$eval('#su-mail-lang', (e) => e.value)) !== lang) throw new Error('the email language does not start as the page\'s');
  await page.select('#su-mail-lang', lang === 'ca' ? 'es' : 'ca');
  await click(page, '#su-adult');
  await click(page, '#su-guardian');
  await next(page, 3);
  await audit(page, `${path} step 4`);
  // Cash: back to step 2, choose it, and the rules appear; step 4 then says
  // "confirm" instead of sending people to Stripe.
  await click(page, '.su-rv-edit [data-go="2"]');
  await click(page, 'input[name="method"][value="cash"]');
  if (await page.$eval('#su-cashbox', (e) => e.hidden)) throw new Error('the cash rules did not appear');
  await audit(page, `${path} step 2 cash`);
  await next(page, 2);
  await next(page, 3);
  await audit(page, `${path} step 4 cash`);
  const btn = await page.$eval('.su-pay', (b) => [b.textContent, b.getAttribute('data-cash')]);
  if (btn[0] !== btn[1]) throw new Error(`step 4 with cash still says "${btn[0]}"`);
  await click(page, '.su-rv-edit [data-go="2"]');
  await click(page, 'input[name="method"][value="stripe"]');
  // A quarter brings a keikogi, and asks how tall each person is; a month
  // does not. Lía first leaves the sports-centre rate, which is monthly only.
  if (!(await page.$eval('#su-heights', (e) => e.hidden))) throw new Error('monthly asks for the height');
  await click(page, '.su-step[data-step="2"] .su-back');
  await click(page, '#su-p2 input[name="p2_rate"][value="general"]');
  await next(page, 1);
  await click(page, 'input[name="period"][value="quarterly"]');
  const asked = await page.$$eval('#su-heights .su-fld', (fs) => fs.filter((f) => f.checkVisibility()).length);
  if (asked !== 2) throw new Error(`a quarter asks ${asked} heights of 2 people`);
  await click(page, '.su-step[data-step="2"] .su-next');
  const missing = await state(page);
  if (missing.step !== '2' || missing.errors.length !== 2) throw new Error('the missing heights were not asked for');
  await audit(page, `${path} step 2 heights`);
  if (process.env.A11Y_SHOTS) {
    mkdirSync(process.env.A11Y_SHOTS, { recursive: true });
    await page.screenshot({ path: join(process.env.A11Y_SHOTS, `alturas-${lang}-${page.viewport().width}.png`), fullPage: true });
  }
  await page.type('#su-p1-height', '172');
  await page.type('#su-p2-height', '1,41');
  await next(page, 2);
}

for (const width of process.env.A11Y_WIDTH ? [Number(process.env.A11Y_WIDTH)] : [1280, 375]) {
  const page = await browser.newPage();
  await page.setViewport({ width, height: 900 });
  // A11Y_ONLY=panel skips the signup pages: they call the live Worker, which a
  // Spanish connection may not reach while LaLiga blocks Cloudflare.
  for (const [lang, p] of process.env.A11Y_ONLY === 'panel' ? [] : Object.entries(PAGES)) {
    try {
      await signup(page, lang, p.signup);
    } catch (e) {
      failures++;
      console.log(`  FAIL ${p.signup} @${width}: could not walk the steps (${e.message})`, JSON.stringify(await state(page)));
    }
    for (const o of p.others) {
      try {
        await page.goto(ORIGIN + o, { waitUntil: 'networkidle0' });
        await audit(page, `${o} @${width}`);
      } catch (e) {
        failures++;
        console.log(`  FAIL ${o} @${width}: could not load (${e.message})`);
      }
    }
  }
  try {
    await panel(page, width);
  } catch (e) {
    failures++;
    console.log(`  FAIL /panel/ @${width}: could not use the panel (${e.message}) at ${page.url()}`);
  }
  await page.close();
}

await browser.close();
server.close();
panelProc.kill();
console.log(failures ? `\n  a11y: ${failures} violation(s)` : '  a11y: 0 violations on the membership pages (4 languages, 2 widths, every step) and the panel (signed in, used and signed out in Chrome)');
process.exit(failures ? 1 : 0);
