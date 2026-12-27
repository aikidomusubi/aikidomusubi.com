// The transition roster: everybody who trains with us today, as the treasurer
// keeps them, and when each household moves to the 2027 system.
// Design: docs/mockups/transicion.html, approved 30 October 2026.
//
// THE RULE, the one thing this file computes: a household moves to the new
// system on the day after its last paid day under the old one. A paid period
// that ends mid-month leaves the rest of that month free, so the first new fee
// is always the 1st of a month, and the first card charge is that month's 5th.
// Every rounding goes the member's way.
//
// WHERE IT LIVES. The sheet is personal data and never enters the repository:
// it is filled in Temp/documents/ (gitignored) and loaded into KV with
// `npm run roster -- import`. In KV each household is one key, `roster:h:<id>`,
// with `roster:index` listing them (the command line cannot list KV keys, so
// the index is written beside them). Every record expires a year after the
// last switch month; the transition is over by then.
//
// STATUS, which is all the panel and the daily job act on:
//
//   pending   waiting for its moment: the personal email, or the link
//   linked    the link has gone out and has not been used
//   signed    signed up: an invite of theirs completed a checkout
//   held      owes money under the old system; nothing is sent until the
//             treasurer marks it settled (case J)
//   leaving   not continuing (case M); nothing more is sent
//
// A household with no email (case K) stays `pending` for ever as far as the
// emails go; the panel lists it for an assisted signup at the dojo.
import type { Env } from './env.ts';
import type { Lang } from './data.ts';
import { Pricing, type Cat } from './pricing.ts';

export type Status = 'pending' | 'linked' | 'signed' | 'held' | 'leaving';
export type OldPlan = 'monthly' | 'quarterly' | 'halfyear' | 'annual' | '';
export type OldMethod = 'remittance' | 'cash' | 'transfer' | '';

export interface RosterPerson {
  given: string;
  family: string;
  cat: Cat;                     // at the switch month, from the birth month
  bym: string | null;           // YYYY-MM, minors only
  venue: string;                // badalona | espronceda | sant-adria | ub
  joined: string | null;        // YYYY-MM-DD, or YYYY-MM / YYYY when that is all that is known
  sc: boolean;                  // holds a sports-centre card
  row?: string;                 // the register's `id` (A-0001), to write back to that row
}

export interface Household {
  id: string;
  key: string;                  // the sheet's `familia`, to find the row again
  email: string;                // the payer's, lowercased; '' for case K
  name: string;                 // the payer's full name
  lang: Lang;
  people: RosterPerson[];
  old: { plan: OldPlan; category: string; amount: number | null; method: OldMethod; from: string | null; until: string | null };
  owes: number;
  continues: 'yes' | 'no' | 'unknown';
  notes: string;
  switchMonth: string | null;   // YYYY-MM: the first month on the new system
  status: Status;
  sent: { situation?: number; link?: number; reminders: number[] };
  inviteId?: string;
  linkExpires?: number;
  link?: string;                // the current personal link, for the reminders
  sub?: string;                 // the subscription, once signed
  log: { at: number; by: string; what: string }[];
}

// ---------------------------------------------------------------------------
// Dates. Months are 'YYYY-MM' strings, which sort and compare as they read.
// ---------------------------------------------------------------------------
export function addMonth(ym: string, n = 1): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// The first month on the new system: the month after the last paid day's
// month, whether that day is the 31st or the 14th.
export function switchMonth(paidUntil: string | null): string | null {
  if (!paidUntil || !/^\d{4}-\d{2}-\d{2}$/.test(paidUntil)) return null;
  return addMonth(paidUntil.slice(0, 7));
}

// Midnight in Madrid on the 1st of the month, as near as a timestamp needs to
// be for "is it that month yet": 1st 00:00 UTC is 01:00 or 02:00 in Madrid.
export const monthStart = (ym: string) => { const [y, m] = ym.split('-').map(Number); return Date.UTC(y, m - 1, 1); };
// The first card charge: the 5th at 08:00 UTC, as `npm run invite --first` does.
export const firstCharge = (ym: string) => { const [y, m] = ym.split('-').map(Number); return Date.UTC(y, m - 1, 5, 8, 0, 0); };
// When the link goes out for a household switching after January: the 10th of
// its last paid month.
export const linkDay = (ym: string) => monthStart(addMonth(ym, -1)) + 9 * 86400000;
// "Better before": the last day of the month before the switch, which is
// the last paid day for nearly everybody. For January that is 31 December,
// the date the assembly was given on 10 December 2026 (it was the 27th until
// then). After the switch month's 5th the link still works, but that month is
// charged whole (src/invite.ts). Noon UTC, so it formats as that day.
export const softDeadline = (ym: string) => monthStart(ym) - 86400000 + 43200000;
// The link stays usable to the end of the switch month: January is a grace
// month for anybody who has not signed up by the 5th (decision 4), and so is
// every later switch month.
// 22:00 UTC on the last day: still that day in Madrid, summer or winter.
export const linkEnd = (ym: string) => monthStart(addMonth(ym, 1)) - 2 * 3600000;

// ---------------------------------------------------------------------------
// The sheet. One row per person; `familia` groups them; the payer's row is the
// one with the email (docs/membership/transicion-plantilla.md).
// ---------------------------------------------------------------------------
export interface Problem { family: string; level: 'error' | 'warn'; text: string }

// Spreadsheets in Spain export with semicolons; the template uses commas.
// Quoted cells may hold either, and doubled quotes inside them.
export function parseCsv(src: string): string[][] {
  const text = src.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// The sheet's dropdown says the language in its own name; a code works too.
export function language(s: string): Lang | '' {
  const f = fold(s);
  if (!f) return '';
  if (f === 'es' || f.startsWith('castell') || f.startsWith('espan') || f.startsWith('spanish')) return 'es';
  if (f === 'ca' || f.startsWith('catal')) return 'ca';
  if (f === 'en' || f.startsWith('engl') || f.startsWith('ingl') || f.startsWith('angl')) return 'en';
  if (f === 'ja' || f.startsWith('jap') || s.trim() === '日本語') return 'ja';
  return '';
}

function plan(s: string): OldPlan {
  const f = fold(s);
  if (f.startsWith('mens')) return 'monthly';
  if (f.startsWith('trim')) return 'quarterly';
  if (f.startsWith('sem')) return 'halfyear';
  if (f.startsWith('anu') || f === 'any' || f === 'year') return 'annual';
  return '';
}
function method(s: string): OldMethod {
  const f = fold(s);
  if (f.startsWith('rem') || f.startsWith('dom') || f.startsWith('banc')) return 'remittance';
  if (f.startsWith('efe') || f.startsWith('cash')) return 'cash';
  if (f.startsWith('tra')) return 'transfer';
  return '';
}
const yes = (s: string) => /^(si|sí|s|yes|y|1|x)$/i.test(fold(s));
const isoDay = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
// 31/12/2026 and 31-12-2026 are what a Spanish spreadsheet writes.
function day(s: string): string | null {
  if (!s) return null;
  if (isoDay(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
function ym(s: string): string | null {
  if (!s) return null;
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  // Google Sheets turns "2015-03" into a date and exports it as 01/03/2015:
  // only the year and month were ever meant.
  const full = day(s);
  if (full) return full.slice(0, 7);
  const m = s.match(/^(\d{1,2})[/.-](\d{4})$/);
  return m ? `${m[2]}-${m[1].padStart(2, '0')}` : null;
}
function euros(s: string): number | null {
  if (!s) return null;
  const n = Number(s.replace(/[€\s]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// The register ("Registro de socios", the Google Sheet that holds everybody
// since 11 December 2026) uses a few other names for the same facts. Its CSV
// export loads as it is: these are read as the template's columns, and its
// rows for people who do not pay (exento = sí) or are not active are skipped,
// because nobody should get an email about a fee they do not pay.
const ALIAS: Record<string, string> = { centro: 'espacio', alta_dojo: 'fecha_alta', nacimiento: 'nacimiento_menores' };
const VENUE: Record<string, string> = { 'bdn-mus': 'badalona', 'bcn-cem': 'espronceda', 'sab-mar': 'sant-adria', 'bcn-ub': 'ub' };

const COLS = ['familia', 'nombre', 'apellidos', 'email_de_quien_paga', 'nacimiento_menores', 'espacio', 'fecha_alta',
  'cuota_actual', 'categoria_actual', 'importe', 'forma_pago', 'pagado_desde', 'pagado_hasta', 'debe',
  'abono_polideportivo', 'sigue', 'notas'];

export function fromSheet(src: string, now: number): { households: Household[]; problems: Problem[] } {
  return fromRows(parseCsv(src), now);
}

// The same, from rows already split: what the register's own script sends.
//
// `payers` says who pays in a family already known (its key, the payer's full
// name). The payer's email may stand on every row of the family, so that each
// person's row says who pays for them, and then the email alone does not tell
// which of them it is (26 December 2026).
export function fromRows(rowsIn: string[][], now: number, payers: Map<string, string> = new Map()): { households: Household[]; problems: Problem[] } {
  const rows = rowsIn.map((r) => r.map((c) => String(c ?? '').trim()));
  const problems: Problem[] = [];
  if (!rows.length) return { households: [], problems: [{ family: '—', level: 'error', text: 'El fichero está vacío.' }] };
  // The register's first row is coloured bands (SOCIO, DOJO…); the keys are
  // on the second.
  if (rows.length > 1 && !rows[0].map((h) => fold(h)).includes('familia') && rows[1].map((h) => fold(h)).includes('familia')) rows.shift();
  const raw = rows.shift()!.map((h) => fold(h).replace(/\s+/g, '_'));
  const head = raw.map((h) => (ALIAS[h] && !raw.includes(ALIAS[h]) ? ALIAS[h] : h));
  const missing = COLS.filter((c) => c !== 'notas' && c !== 'idioma' && !head.includes(c));
  if (missing.length) {
    return { households: [], problems: [{ family: '—', level: 'error', text: `Faltan columnas: ${missing.join(', ')}. Usa la plantilla.` }] };
  }
  const at = (r: string[], k: string) => r[head.indexOf(k)] ?? '';

  const groups = new Map<string, string[][]>();
  for (const r of rows) {
    const fam = at(r, 'familia');
    if (/^ejemplo/i.test(fam)) continue;          // the template's invented rows
    if (!fam && !at(r, 'nombre')) continue;
    if (head.includes('exento') && yes(at(r, 'exento'))) continue;
    if (head.includes('estado') && at(r, 'estado') && fold(at(r, 'estado')) !== 'activo') continue;
    const key = fam || `${at(r, 'nombre')} ${at(r, 'apellidos')}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }

  const households: Household[] = [];
  for (const [key, rs] of groups) {
    const say = (level: 'error' | 'warn', text: string) => problems.push({ family: key, level, text });
    const paying = rs.filter((r) => at(r, 'email_de_quien_paga'));
    const known = payers.get(key);
    const payer = (known && paying.find((r) => fold(`${at(r, 'nombre')} ${at(r, 'apellidos')}`) === fold(known))) || paying[0] || rs[0];
    if (new Set(paying.map((r) => at(r, 'email_de_quien_paga').toLowerCase())).size > 1) say('warn', 'Dos correos distintos de quien paga en la misma familia: se usa el primero.');
    const email = at(payer, 'email_de_quien_paga').toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) say('error', `"${email}" no es un correo.`);
    if (!email) say('warn', 'Sin correo: se le dará de alta en el dojo (alta asistida).');

    // The household's paid-until is the payer's row, or the first row that has one.
    const untilRaw = at(payer, 'pagado_hasta') || rs.map((r) => at(r, 'pagado_hasta')).find(Boolean) || '';
    const until = day(untilRaw);
    if (untilRaw && !until) say('error', `pagado_hasta "${untilRaw}" no es una fecha (usa 2026-12-31).`);
    // Somebody who signed up online never had the old fee, so there is no date
    // to fill in: nothing depends on it for them.
    const online = head.includes('estado_2027') && rs.some((r) => fold(at(r, 'estado_2027')) === 'inscrito');
    if (!untilRaw && !online) say('error', 'Falta pagado_hasta: es la columna de la que depende todo.');
    const sw = switchMonth(until);
    if (sw && sw < '2027-01') say('warn', `Pagado solo hasta ${until}: se le trata como si pasara en enero de 2027.`);
    const swm = sw && sw < '2027-01' ? '2027-01' : sw;
    const swAt = swm ? monthStart(swm) : now;

    const people: RosterPerson[] = rs.map((r) => {
      const name = `${at(r, 'nombre')} ${at(r, 'apellidos')}`.trim();
      let bym = ym(at(r, 'nacimiento_menores'));
      if (at(r, 'nacimiento_menores') && !bym) say('error', `${name}: nacimiento "${at(r, 'nacimiento_menores')}" no es año y mes (2015-04).`);
      let cat: Cat = 'adult';
      if (bym) {
        const [by, bm] = bym.split('-').map(Number);
        cat = Pricing.minAge(by, bm, swAt) <= 16 ? 'youth' : 'adult';
        // The register has everybody's birth date; only a minor's month is kept.
        if (cat === 'adult' && Pricing.minAge(by, bm, swAt) >= 18) bym = null;
      } else if (/infantil|nino|nina|menor|child/.test(fold(at(r, 'categoria_actual')))) {
        cat = 'youth';
        say('warn', `${name}: categoría infantil sin fecha de nacimiento; se le pone la cuota hasta 16 años.`);
      }
      const joinedRaw = at(r, 'fecha_alta');
      const joined = day(joinedRaw) ?? ym(joinedRaw) ?? (/^\d{4}$/.test(joinedRaw) ? joinedRaw : null);
      return {
        given: at(r, 'nombre'), family: at(r, 'apellidos'), cat, bym, venue: VENUE[fold(at(r, 'espacio'))] ?? (fold(at(r, 'espacio')) || 'badalona'),
        joined, sc: yes(at(r, 'abono_polideportivo')),
        ...(at(r, 'id') ? { row: at(r, 'id') } : {})
      };
    });
    people.forEach((p) => { if (!p.given) say('error', 'Una fila sin nombre.'); });

    const owes = euros(at(payer, 'debe')) ?? 0;
    const sigue = fold(at(payer, 'sigue'));
    const continues: Household['continues'] = sigue === 'no' ? 'no' : sigue.startsWith('s') || sigue === 'yes' ? 'yes' : 'unknown';
    // The household's language (column `idioma`, added 11 December 2026): the
    // payer's, or else the first person in the family who has one. Every
    // email of the transition, and the signup page the link opens, use it.
    const langRaw = head.includes('idioma')
      ? [payer, ...rs].map((r) => language(at(r, 'idioma'))).find(Boolean) ?? ''
      : '';
    const status: Status = continues === 'no' ? 'leaving' : owes > 0 ? 'held' : 'pending';
    if (owes > 0) say('warn', `Debe ${owes} €: no se le envía nada hasta marcarlo como saldado en el panel.`);
    if (plan(at(payer, 'cuota_actual')) === '' && at(payer, 'cuota_actual')) say('warn', `cuota_actual "${at(payer, 'cuota_actual')}" no se reconoce.`);

    households.push({
      id: '',
      key,
      email,
      name: `${at(payer, 'nombre')} ${at(payer, 'apellidos')}`.trim(),
      lang: langRaw || 'es',
      people,
      old: {
        plan: plan(at(payer, 'cuota_actual')), category: at(payer, 'categoria_actual'),
        amount: euros(at(payer, 'importe')), method: method(at(payer, 'forma_pago')),
        from: day(at(payer, 'pagado_desde')), until
      },
      owes, continues, notes: rs.map((r) => at(r, 'notas')).filter(Boolean).join(' · '),
      switchMonth: swm, status, sent: { reminders: [] }, log: []
    });
  }
  return { households, problems };
}

// ---------------------------------------------------------------------------
// What happens next for a household, in words the panel and the preview use.
// ---------------------------------------------------------------------------
export type Next = 'situation_link' | 'situation_later' | 'turn' | 'reminder' | null;

const dayOf = (at: number) => Math.floor(at / 86400000);
// January's families, whose Christmas nobody interrupts: whatever reminder
// they still have to come waits for Monday 4 January 2027 (Juanma, 27 December
// 2026), the day before the first charge. One who gets the first of the two
// that day gets the other on the 8th.
const JANUARY_REMINDER = dayOf(Date.UTC(2027, 0, 4));

// The email this household should get now, if any. `started` is whether the
// December send has been run: before it, nothing goes out by itself.
export function next(h: Household, now: number, started: boolean): Next {
  if (!h.email || !h.switchMonth) return null;
  if (h.status === 'leaving' || h.status === 'held' || h.status === 'signed') return null;
  if (!started) return null;
  if (h.status === 'linked') {
    const r = h.sent.reminders;
    // Days, not milliseconds: the job never starts at the same second twice.
    const today = dayOf(now), jan = h.switchMonth === '2027-01';
    if (r.length === 0 && h.sent.link && today >= (jan ? JANUARY_REMINDER : dayOf(h.sent.link) + 10)) return 'reminder';
    if (r.length === 1 && today >= (jan ? Math.max(JANUARY_REMINDER, dayOf(r[0]) + 4) : Math.max(dayOf(monthStart(h.switchMonth)) - 3, dayOf(r[0]) + 3))) return 'reminder';
    return null;
  }
  // pending
  if (!h.sent.situation) return h.switchMonth === '2027-01' ? 'situation_link' : 'situation_later';
  if (now >= linkDay(h.switchMonth)) return 'turn';
  return null;
}

// ---------------------------------------------------------------------------
// KV
// ---------------------------------------------------------------------------
const KEY = (id: string) => `roster:h:${id}`;
// Ten lowercase letters and digits: short enough for a panel URL.
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
const INDEX = 'roster:index';
const START = 'roster:start';

function ttl(h: Household) {
  // A year after the switch month, then gone: nothing here is kept for its own sake.
  const end = h.switchMonth ? monthStart(addMonth(h.switchMonth, 12)) : Date.now() + 400 * 86400000;
  return Math.max(Math.floor((end - Date.now()) / 1000), 60 * 86400);
}

export async function ids(env: Env): Promise<string[]> {
  return JSON.parse((await env.KV.get(INDEX)) ?? '[]') as string[];
}
export async function get(env: Env, id: string): Promise<Household | null> {
  if (!/^[a-z0-9]{6,20}$/.test(id)) return null;
  const raw = await env.KV.get(KEY(id));
  return raw ? (JSON.parse(raw) as Household) : null;
}
export async function all(env: Env): Promise<Household[]> {
  const out: Household[] = [];
  for (const id of await ids(env)) { const h = await get(env, id); if (h) out.push(h); }
  return out;
}
export async function put(env: Env, h: Household) {
  await env.KV.put(KEY(h.id), JSON.stringify(h), { expirationTtl: ttl(h) });
}
// The morning the emails begin (`npm run roster -- start --at 2026-12-07`).
// Before it the daily job sends nothing, whatever the roster says.
export const startAt = async (env: Env): Promise<number | null> => {
  const v = await env.KV.get(START);
  return v ? Number(v) : null;
};
export const setStartAt = (env: Env, at: number | null) =>
  at == null ? env.KV.delete(START) : env.KV.put(START, String(at), { expirationTtl: 500 * 86400 });

// Loading the sheet. A household already in KV (same `familia`) keeps its id,
// its status and what has been sent: re-importing a corrected sheet corrects
// the facts and never re-sends anything.
//
// The register sync (src/register.ts, every few minutes) loads through here
// too, so it must be quiet and must not undo the panel:
//   - a household is noted in its history only when a fact really changed;
//   - `hold` names households with a change made in the panel that the sheet
//     has not taken yet: they keep the status the panel gave them;
//   - with `missingLeave`, a household that is no longer among the sheet's
//     active payers (estado = baja, or the row is gone) is marked as not
//     continuing, unless it has already signed up.
export interface LoadOpts { hold?: Set<string>; missingLeave?: boolean }

// What the sheet says about a household, without the row ids: those are where
// it is written, not facts, and are stored silently when they first arrive.
// `keikogi` is on households stored before 25 December 2026 and means nothing
// now: left in, every one of them would read as changed at the next sync.
const facts = (h: Household) => JSON.stringify([h.email, h.name, h.lang, h.people.map(({ row: _r, keikogi: _k, ...p }: RosterPerson & { keikogi?: boolean }) => p), h.old, h.owes, h.continues, h.notes, h.switchMonth]);
const rowsOf = (h: Household) => h.people.map((p) => p.row ?? '').join(',');

export async function load(env: Env, incoming: Household[], by: string, now: number, opts: LoadOpts = {}): Promise<{ added: number; updated: number; left: number }> {
  const existing = await all(env);
  const byKey = new Map(existing.map((h) => [h.key, h]));
  let added = 0, updated = 0, left = 0;
  const keep = new Set(existing.map((h) => h.id));
  const seen = new Set<string>();
  for (const h of incoming) {
    const old = byKey.get(h.key);
    if (old) {
      seen.add(old.id);
      // The automatic copy of the sheet comes without the comments column
      // (register.ts), so an empty one does not erase what is here.
      if (!h.notes) h.notes = old.notes;
      const held = opts.hold?.has(old.id);
      const status: Status = old.status === 'signed' ? 'signed'
        : held ? old.status
        : old.status === 'linked' && h.status !== 'leaving' ? 'linked'
        : old.status === 'leaving' && h.status !== 'leaving' && opts.missingLeave ? (old.inviteId ? 'linked' : h.status)
        : old.status === 'leaving' && !opts.missingLeave ? 'leaving'
        : h.status;
      const changed = facts(old) !== facts(h);
      if (!changed && status === old.status && rowsOf(old) === rowsOf(h)) continue;
      const merged: Household = {
        ...h, id: old.id, sent: old.sent, inviteId: old.inviteId, linkExpires: old.linkExpires, link: old.link, sub: old.sub,
        status, log: old.log
      };
      if (changed) note(merged, by, 'Datos actualizados desde el registro', now);
      if (status !== old.status) note(merged, by, status === 'leaving' ? 'No sigue, según el registro' : 'Sigue, según el registro', now);
      await put(env, merged); if (changed || status !== old.status) updated++;
    } else {
      h.id = newId();
      h.log = [{ at: now, by, what: 'Cargado desde el registro' }];
      await put(env, h); keep.add(h.id); added++;
    }
  }
  if (opts.missingLeave) {
    for (const h of existing) {
      if (seen.has(h.id) || h.status === 'signed' || h.status === 'leaving' || opts.hold?.has(h.id)) continue;
      h.status = 'leaving';
      note(h, by, 'De baja en el registro', now);
      await put(env, h); left++;
    }
  }
  await env.KV.put(INDEX, JSON.stringify([...keep]));
  return { added, updated, left };
}

export function note(h: Household, by: string, what: string, now = Date.now()) {
  h.log.push({ at: now, by, what });
  if (h.log.length > 40) h.log.splice(0, h.log.length - 40);
}
