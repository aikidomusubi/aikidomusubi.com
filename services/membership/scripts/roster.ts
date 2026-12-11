// The transition roster, from the treasurer's sheet to the personal emails.
// Design: docs/mockups/transicion.html. Sheet: docs/membership/transicion-plantilla.md.
//
//   npm run roster -- check   --csv FILE
//       Reads the sheet and says what it found and what is wrong with it.
//       Touches nothing. Run it until it has no errors.
//
//   npm run roster -- preview --csv FILE --out DIR
//       Writes every household's December email, as the member will see it,
//       into DIR (index.html lists them). Offline: nothing is stored or sent.
//       Somebody reads every one before `start` (the dry run, 5 December).
//       Keep DIR out of the repository: Temp/documents/ is gitignored.
//
//   npm run roster -- import  --csv FILE [--mode test|live]
//       Loads the sheet into the Worker's store. Re-importing a corrected
//       sheet corrects the facts and keeps what has been sent.
//
//   npm run roster -- start   --at 2026-12-16 [--mode test|live]
//   npm run roster -- start   --clear
//       From that morning at 08:00 UTC the daily job sends what is due. Before
//       it, nothing goes out. `--clear` stops it again.
//
//   npm run roster -- status  [--mode test|live]
//       Counts by status and switch month, from the store.
//
// The sheet is personal data: never in the repository, deleted when the
// transition is over.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as R from '../src/roster.ts';
import * as mail from '../src/email/transition.ts';
import { esc, money } from '../src/data.ts';
import { args, die, env, mode, vars } from './_cli.ts';

const a = args();
const cmd = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '';
const now = Date.now();

function sheet() {
  if (typeof a.csv !== 'string') die('--csv FILE is required');
  const { households, problems } = R.fromSheet(readFileSync(a.csv as string, 'utf8'), now);
  return { households, problems };
}

function report(households: R.Household[], problems: R.Problem[]) {
  const people = households.reduce((s, h) => s + h.people.length, 0);
  console.log(`\n  ${households.length} familias, ${people} personas\n`);
  const by = new Map<string, R.Household[]>();
  for (const h of households) {
    const k = h.status === 'leaving' ? 'no siguen' : h.status === 'held' ? 'deben (retenidos)' : h.switchMonth ?? 'sin fecha';
    if (!by.has(k)) by.set(k, []);
    by.get(k)!.push(h);
  }
  for (const k of [...by.keys()].sort()) {
    const hs = by.get(k)!;
    console.log(`  ${k.padEnd(18)} ${String(hs.length).padStart(3)}  ${hs.map((h) => h.key).join(', ').slice(0, 90)}`);
  }
  const noEmail = households.filter((h) => !h.email && h.status !== 'leaving');
  if (noEmail.length) console.log(`\n  Sin correo (alta asistida en el dojo): ${noEmail.map((h) => h.key).join(', ')}`);
  const errs = problems.filter((p) => p.level === 'error');
  const warns = problems.filter((p) => p.level === 'warn');
  if (warns.length) { console.log(`\n  Avisos (${warns.length}):`); warns.forEach((p) => console.log(`    ${p.family}: ${p.text}`)); }
  if (errs.length) { console.log(`\n  ERRORES (${errs.length}) — corrígelos en la hoja:`); errs.forEach((p) => console.log(`    ${p.family}: ${p.text}`)); }
  else console.log('\n  Sin errores.');
  console.log('');
  return errs.length;
}

if (cmd === 'check') {
  const { households, problems } = sheet();
  process.exit(report(households, problems) ? 1 : 0);
}

if (cmd === 'preview') {
  const { households, problems } = sheet();
  report(households, problems);
  if (typeof a.out !== 'string') die('--out DIR is required');
  const dir = resolve(a.out as string);
  mkdirSync(dir, { recursive: true });
  const e = env('test', {});
  e.SITE_ORIGIN = 'https://aikidomusubi.com';
  const rows: string[] = [];
  let n = 0;
  for (const h of households) {
    n++;
    const file = `${String(n).padStart(3, '0')}.html`;
    let what = '';
    let built: mail.Built | null = null;
    if (h.status === 'leaving') what = 'No sigue: no se le envía nada';
    else if (h.status === 'held') what = `Debe ${money(h.owes, 'es')}: nada hasta que se salde`;
    else if (!h.email) what = 'Sin correo: alta asistida en el dojo';
    else if (!h.switchMonth) what = 'Falta pagado_hasta: no se le puede enviar nada';
    else if (h.switchMonth === '2027-01') { built = mail.situationLink(h, h.lang, 'https://aikidomusubi.com/inscripcion/?invitacion=EJEMPLO'); what = 'Correo 2: su situación y su enlace'; }
    else { built = mail.situationLater(h, h.lang); what = `Correo 3: pagado hasta ${h.old.until}; enlace el 10 del mes anterior a ${h.switchMonth}`; }
    if (built) {
      const { html } = mail.rendered(e, built, h.lang);
      writeFileSync(join(dir, file), html);
    }
    rows.push(`<tr><td>${n}</td><td>${esc(h.key)}</td><td>${esc(h.name)}<br><small>${esc(h.email || '—')}</small></td><td>${h.people.length}</td>` +
      `<td>${esc(h.switchMonth ?? '—')}</td><td>${built ? `<a href="${file}">${esc(built.subject)}</a><br>` : ''}<small>${esc(what)}</small></td></tr>`);
  }
  writeFileSync(join(dir, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Transición: correos de diciembre</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:2rem;color:#222}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:.5rem;text-align:left;vertical-align:top}small{color:#666}</style>
<h1>Correos de diciembre, uno por familia</h1>
<p>Generado ${new Date(now).toISOString().slice(0, 16).replace('T', ' ')}. Nada se ha enviado. Ábrelos uno a uno: si un dato no cuadra, corrígelo en la hoja y vuelve a generar.</p>
<table><tr><th>#</th><th>Familia</th><th>Quien paga</th><th>Personas</th><th>Pasa en</th><th>Correo</th></tr>${rows.join('')}</table>`);
  console.log(`  ${dir}/index.html\n`);
  process.exit(0);
}

if (cmd === 'import') {
  const { households, problems } = sheet();
  if (report(households, problems) && !a.force) die('La hoja tiene errores. Corrígelos y vuelve a importar (o --force, si sabes por qué).');
  const m = mode(a);
  const e = env(m, vars(m), true);
  console.log(`  Cargando en el sistema de ${m === 'live' ? 'PRODUCCIÓN' : 'pruebas'}…`);
  const { added, updated } = await R.load(e, households, 'lista', now);
  console.log(`  ${added} nuevas, ${updated} actualizadas.\n`);
  process.exit(0);
}

if (cmd === 'start') {
  const m = mode(a);
  const e = env(m, vars(m), true);
  if (a.clear) { await R.setStartAt(e, null); console.log('\n  Envíos parados: no saldrá nada hasta un nuevo start.\n'); process.exit(0); }
  if (typeof a.at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(a.at as string)) die('--at 2026-12-16 is required');
  const at = Date.parse(`${a.at}T00:00:00Z`);
  await R.setStartAt(e, at);
  console.log(`\n  Los correos empiezan el ${a.at}, con el envío diario de las 08:00 UTC (${m}).\n`);
  process.exit(0);
}

if (cmd === 'status') {
  const m = mode(a);
  const e = env(m, vars(m), true);
  const hs = await R.all(e);
  const at = await R.startAt(e);
  console.log(`\n  Inicio de los envíos: ${at ? new Date(at).toISOString().slice(0, 10) : 'sin fijar'}`);
  report(hs, []);
  const count = (s: R.Status) => hs.filter((h) => h.status === s).length;
  console.log(`  con enlace ${count('linked')} · de alta ${count('signed')} · pendientes ${count('pending')} · retenidos ${count('held')} · no siguen ${count('leaving')}\n`);
  process.exit(0);
}

die('npm run roster -- check | preview | import | start | status   (see the top of scripts/roster.ts)');
