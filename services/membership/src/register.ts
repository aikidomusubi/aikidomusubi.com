// The member register — the Google Sheet «Registro de socios» — and the panel.
//
// Juanma's rule (20 December 2026): nothing changes by itself. The sync only
// FINDS differences between the sheet and the panel; he reviews each one on
// the panel's Registro page and decides: take the sheet's value, take the
// panel's, type a third, or ignore it. Only then does anything move, either
// way.
//
// One exception, also his (24 December 2026): the column `idioma`. Nobody asks
// members for their language, so what they pick themselves is written without
// waiting for him: the language chosen in the members' app (pickLang, always,
// because it is their latest word) and the one of the signup page (fillLang,
// only into an empty cell).
//
// A second one, his again (27 December 2026): somebody new who completes the
// signup gets a row by themselves, when nobody in the sheet resembles them
// (autoRows). If somebody does, or the surname is missing, it waits here.
//
// And the members' app (27 December 2026): it says what it has of each member
// (appSync), the sheet fills the fields it has empty, and whatever the two do
// not say alike waits here too, in its own group. The app is never overwritten.
//
// The sheet's script (docs/membership/registro-sync.gs) sends a snapshot of
// the Socios tab every few minutes and on edits:
//
//   POST /registro/sync     Authorization: Bearer REGISTER_SYNC_KEY
//   { header: [...], rows: [[...]...], applied: [n, ...] }
//   -> { ops: [ { n, op: 'set', id, col, value } | { n, op: 'add', row, familia_de } ] }
//
// The snapshot is stored; the differences are worked out when the page is
// opened, from the snapshot, Stripe and the transition roster. `ops` are the
// sheet changes Juanma has approved and the sheet has not yet made; the script
// makes them and names them in `applied` on its next call. Changes to the
// panel's side (Stripe, the roster) are made the moment he approves them.
//
// What can differ, and which way it can go:
//
//   Stripe (people with a membership)       sheet ⇄ panel
//     name                  nombre + apellidos   both
//     payer's email         email_de_quien_paga  both (Stripe's is where receipts go)
//     payer's phone         telefono             both
//     where they train      centro               both, but never moves a price
//     birth month (minors)  nacimiento           both (the panel keeps only the month)
//     language of emails    idioma               both
//     2027 fee and state    cuota_2027, estado_2027   panel -> sheet
//     membership ended      estado = baja        panel -> sheet
//     a person with no row  a new row            panel -> sheet, or link to a row
//   Transition (families not yet moved over)
//     payer's email, paid until, debt, continues, language, people
//     a family only in the sheet, or only in the panel
import type Stripe from 'stripe';
import type { Env } from './env.ts';
import { log } from './http.ts';
import * as R from './roster.ts';
import { stripe } from './stripe.ts';
import { family, isCurrent, isFormer, type Family } from './panel/model.ts';
import { sha256 } from './crypto.ts';
import { demoSubscriptions } from './panel/demo.ts';
import { members as metaMembers, memberUpdate } from './meta.ts';
import { activity, setLang } from './actions.ts';
import { LANG_LABEL, isLang, isoDay } from './data.ts';
import { phoneFormat } from './phone.ts';
import { Pricing } from './pricing.ts';

const SNAP = 'reg:snap';      // the sheet as last sent
const OUT = 'reg:out';        // approved sheet changes not yet made
const SEQ = 'reg:seq';
const IGN = 'reg:ignored';    // differences Juanma chose to leave as they are
const LINKS = 'reg:links';    // "this Stripe person is that row", where names disagree
const APP = 'reg:app';        // what the members' app has of each member, as last sent
const COUNT = 'reg:count';    // how many wait for review, for the tab's badge
const SNAP_TTL = 60 * 86400;
// The script calls every five minutes; writing both keys each time took 576 of
// the 1,000 KV writes a day the free plan gives the whole account. A call that
// changes nothing now writes only the time, once in this long. Below the 30
// minutes after which the Registro page says the sheet has gone quiet.
const SNAP_BEAT = 20 * 60000;

export type Row = Record<string, string>;
export interface Snapshot { at: number; header: string[]; rows: Row[]; problems: R.Problem[] }
export type Op =
  | { n: number; op: 'set'; id: string; col: string; value: string; at: number; what: string }
  | { n: number; op: 'add'; row: Row; familia_de: string; at: number; what: string };

// The columns the panel may write. The script refuses any other.
export const WRITABLE = ['nombre', 'apellidos', 'email_de_quien_paga', 'telefono', 'tutor_telefono', 'centro', 'nacimiento', 'estado',
  'sigue', 'pagado_hasta', 'debe', 'idioma', 'cuota_2027', 'estado_2027',
  'alta_dojo', 'nombre_kana', 'apellidos_kana', 'grado', 'email', 'tutor_nombre', 'tutor_email'];
// A sheet whose script is from before 27 December 2026 does not send these
// columns and refuses to write the last seven: nothing of the app is compared
// with it until the new one has been pasted.
const knowsApp = (header: string[]) => header.includes('grado');

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------
async function json<T>(env: Env, key: string, empty: T): Promise<T> {
  try { const v = await env.KV.get(key); return v ? (JSON.parse(v) as T) : empty; } catch { return empty; }
}
export const snapshot = (env: Env) => json<Snapshot | null>(env, SNAP, null);
export const ops = (env: Env) => json<Op[]>(env, OUT, []);
export const ignored = (env: Env) => json<Record<string, { at: number; by: string; who: string; label: string }>>(env, IGN, {});
export const links = (env: Env) => json<Record<string, string>>(env, LINKS, {});
export const waiting = async (env: Env) => Number((await env.KV.get(COUNT)) ?? '0') || 0;

type NewOp = { op: 'set'; id: string; col: string; value: string; what: string } | { op: 'add'; row: Row; familia_de: string; what: string };
// The queue for the sheet, read once and written once per decision. Cloudflare's
// KV takes about one write per second to the same key: writing the queue for
// each cell made "Escribir las 31 en la hoja" stop after a few with an error
// (Juanma, 21 December 2026).
interface Out { n: number; list: Op[]; dirty: boolean }
async function openOut(env: Env): Promise<Out> {
  return { n: Number((await env.KV.get(SEQ)) ?? '0') || 0, list: await ops(env), dirty: false };
}
async function closeOut(env: Env, o: Out) {
  if (!o.dirty) return;
  await env.KV.put(SEQ, String(o.n));
  await env.KV.put(OUT, JSON.stringify(o.list));
}
function push(o: Out, op: NewOp) {
  o.n += 1;
  // A later change to the same cell replaces the earlier one.
  if (op.op === 'set') o.list = o.list.filter((x) => !(x.op === 'set' && x.id === op.id && x.col === op.col));
  o.list.push({ ...op, n: o.n, at: Date.now() } as Op);
  o.dirty = true;
}
const setCell = (o: Out, id: string, col: string, value: string, what: string) => push(o, { op: 'set', id, col, value, what });

// The sheet as it will be once the approved changes are made, so that an
// approved difference does not come back while it waits for the script.
export function overlay(rows: Row[], pending: Op[]): Row[] {
  const out = rows.map((r) => ({ ...r }));
  const byId = new Map(out.map((r) => [r.id, r]));
  for (const o of pending) {
    if (o.op === 'set') { const r = byId.get(o.id); if (r) r[o.col] = o.value; }
    else out.push({ ...o.row, id: `+${o.n}`, estado: 'activo' });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const norm = (s: string) => (s ?? '').replace(/\s+/g, ' ').trim();
const full = (r: Row) => norm(`${r.nombre ?? ''} ${r.apellidos ?? ''}`);
const phoneKey = (s: string) => (s ?? '').replace(/\D/g, '').replace(/^(00)?34(?=\d{9}$)/, '');
// Every number in a cell: some hold two ("600… / 611…", "600… y 611…").
const phones = (s: string) => (s ?? '').split(/[\/,;|\n]| y | o /i).map((x) => x.trim()).filter((x) => phoneKey(x).length >= 9);
export const yes = (s: string) => /^(si|sí|s|yes|y|1|x)$/i.test(fold(s ?? ''));
const active = (r: Row) => fold(r.estado ?? '') === 'activo';
// estado = pausado (25 December 2026): still a member, away for a while. They
// pay nothing and get no email about fees, and they keep the members' app. For
// everything that charges they are simply not active.
export const paused = (r: Row) => fold(r.estado ?? '') === 'pausado';
function ymOf(s: string): string | null {
  const iso = (s ?? '').match(/^(\d{4})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const es = (s ?? '').match(/^\d{1,2}\/(\d{1,2})\/(\d{4})$/);
  return es ? `${es[2]}-${es[1].padStart(2, '0')}` : null;
}
export const VENUE_CODE: Record<string, string> = { badalona: 'BDN-MUS', espronceda: 'BCN-CEM', 'sant-adria': 'SAB-MAR', ub: 'BCN-UB' };
const VENUE_OF: Record<string, string> = Object.fromEntries(Object.entries(VENUE_CODE).map(([k, v]) => [v.toLowerCase(), k]));
export const VENUE_LABEL: Record<string, string> = { badalona: 'Badalona (BDN-MUS)', espronceda: 'Espronceda (BCN-CEM)', 'sant-adria': 'Marina-Besòs (SAB-MAR)', ub: 'Universitat (BCN-UB)' };
export { LANG_LABEL };
const PERIOD: Record<string, string> = { monthly: 'mensual', quarterly: 'trimestral', annual: 'anual' };
const euros = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace('.', ',')} €`;

// Split a full name for the sheet: keep the sheet's given name when it still
// starts the full one, else the first word is the given name.
export function split(name: string, given = ''): { nombre: string; apellidos: string } {
  const n = norm(name);
  if (given && fold(n).startsWith(fold(given) + ' ')) return { nombre: n.slice(0, given.length), apellidos: n.slice(given.length).trim() };
  const [first, ...rest] = n.split(' ');
  return { nombre: first ?? '', apellidos: rest.join(' ') };
}

// What the panel shows Juanma about a person's fee: the period, the amount.
export function feeText(f: Family, amount: number, kind: string): string {
  const fee = Number.isFinite(amount) ? euros(amount) : '—';
  return `${PERIOD[f.period] ?? f.period} · ${fee}${kind === 'family' ? ' (familia)' : kind === 'sc' ? ' (abono)' : ''}${f.cash ? ' · efectivo' : ''}`;
}

// What goes into the sheet: the words of its own dropdowns (the Léeme, and the
// lists the sheet's script keeps on those columns), because the Resumen tab
// counts them. Free text such as "anual · 360 €" was flagged as invalid and
// counted as nothing (Juanma, 21 December 2026). The amounts stay in the panel.
const SHEET_PERIOD: Record<string, string> = { monthly: 'mes', quarterly: 'trimestre', annual: 'año' };
export const CUOTA_2027 = ['mes', 'trimestre', 'año', 'efectivo mes', 'efectivo trimestre', 'efectivo año'];
export const ESTADO_2027 = ['pendiente', 'enlace enviado', 'inscrito', 'no sigue', 'exento'];
export function cuota(f: Family): string {
  const p = SHEET_PERIOD[f.period] ?? f.period;
  return f.cash ? `efectivo ${p}` : p;
}
export function estado(f: Family): string {
  return f.ended ? 'no sigue' : 'inscrito';
}
// A family still in the transition: where it stands, in the same words.
export function trEstado(h: R.Household): string {
  return h.status === 'leaving' ? 'no sigue' : h.status === 'linked' ? 'enlace enviado' : h.status === 'signed' ? 'inscrito' : 'pendiente';
}

// Could this be the same person? One name holds the other whole, starting with
// the same given name: «Laia Roca» may be «Laia Roca Puig»; «Laia Roca Vidal»
// is not. Or the same given name on the same address.
export function similar(r: Row, name: string, email = ''): boolean {
  const words = (x: string) => fold(x).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
  const a = words(name), b = words(full(r));
  if (!a.length || !b.length || a[0] !== b[0]) return false;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  const m = email.toLowerCase();
  return (s.length > 1 && s.every((w) => l.includes(w))) || (!!m && [r.email_de_quien_paga, r.email].some((x) => (x ?? '').toLowerCase() === m));
}

// The row of somebody who signed up online. What only the new script can write
// goes only to it (a phone written by the old one became a broken formula).
function rowOf(f: Family, p: Family['people'][number], name: { nombre: string; apellidos: string }, header: string[]): Row {
  const row: Row = {
    nombre: name.nombre, apellidos: name.apellidos, email_de_quien_paga: p.slot === 1 || f.people.length === 1 ? f.email : '',
    centro: VENUE_CODE[p.venue ?? 'badalona'] ?? 'BDN-MUS', cuota_2027: cuota(f), estado_2027: estado(f), idioma: LANG_LABEL[f.lang]
  };
  if (!knowsApp(header)) return row;
  const pays = p.slot === f.holderSlot;
  return { ...row, alta_dojo: isoDay(f.created), email: pays ? f.email : '',
    ...(pays ? { telefono: f.phone } : p.cat === 'youth' ? { tutor_nombre: f.holder, tutor_telefono: f.phone, tutor_email: f.email } : {}) };
}

// ---------------------------------------------------------------------------
// Has this person been a member before? The free keikogi is only for a first
// enrolment (31 December 2026), whatever they paid then and however long ago,
// and the sheet keeps everybody, bajas included. A name is not proof, so: the
// same given name, and either the rest of the name or the same email or phone.
// The birth month tells apart two people who share those.
export function formerRow(rows: Row[], p: { name: string; birth: string | null; email: string; phone: string }, now = Date.now()): Row | undefined {
  const given = fold(p.name).split(' ')[0];
  const mail = p.email.toLowerCase(), tel = phoneKey(p.phone);
  return rows.find((r) => {
    const contact = (!!mail && [r.email_de_quien_paga, r.email].some((x) => (x ?? '').toLowerCase() === mail))
      || (tel.length >= 9 && [r.telefono, r.tutor_telefono].some((x) => phones(x ?? '').some((n) => phoneKey(n) === tel)));
    if (!similar(r, p.name) && !(contact && fold(full(r)).split(' ')[0] === given)) return false;
    const born = ymOf(r.nacimiento ?? '');
    if (!born) return true;
    // Only under 17s give a birth month, so no month means an adult: not the
    // child of that name in the sheet.
    if (!p.birth) return Pricing.minAge(Number(born.slice(0, 4)), Number(born.slice(5)), now) >= 16;
    // A month typed differently is forgiven to the same email or phone; years
    // apart are a parent and a child.
    return born === p.birth || (contact && Math.abs(Number(born.slice(0, 4)) - Number(p.birth.slice(0, 4))) <= 1);
  });
}

// Everybody in the sheet as last sent, with what waits to be written into it.
export async function everyMember(env: Env): Promise<Row[]> {
  const snap = await snapshot(env);
  return snap ? overlay(snap.rows, await ops(env)) : [];
}

interface MRow { id: string; nombre: string; apellidos: string; familia: string; payer: string }

// Which row is this person? Through the household the invitation came from
// first, then by full name, then by given name among the payer's rows.
export function match(rows: MRow[], name: string, viaHousehold: string[], email: string): string | null {
  const f = fold(name);
  const given = f.split(' ')[0];
  const rname = (r: MRow) => fold(`${r.nombre} ${r.apellidos}`);
  const pick = (cands: MRow[]) => {
    const exact = cands.filter((r) => rname(r) === f);
    if (exact.length === 1) return exact[0].id;
    const g = cands.filter((r) => fold(r.nombre).split(' ')[0] === given);
    return g.length === 1 ? g[0].id : null;
  };
  if (viaHousehold.length) {
    const hit = pick(rows.filter((r) => viaHousehold.includes(r.id)));
    if (hit) return hit;
  }
  const byName = rows.filter((r) => rname(r) === f);
  if (byName.length === 1) return byName[0].id;
  if (email) {
    const hit = pick(rows.filter((r) => r.payer === email.toLowerCase()));
    if (hit) return hit;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The differences
// ---------------------------------------------------------------------------
export type Kind = 'name' | 'email' | 'phone' | 'lang' | 'venue' | 'birth' | 'fee' | 'ended' | 'active' | 'no_row'
  | 'app_birth' | 'app_kana' | 'app_joined' | 'app_grade'
  | 'tr_new' | 'tr_gone' | 'tr_email' | 'tr_until' | 'tr_owes' | 'tr_sigue' | 'tr_lang' | 'tr_people' | 'tr_state';
export type Choice = 'sheet' | 'panel' | 'edit' | 'link' | 'ignore';

export interface Diff {
  id: string;
  kind: Kind;
  who: string;
  href: string;
  label: string;
  sheet: string;
  panel: string;
  can: Choice[];
  note?: string;
  row?: string;            // the sheet row it writes to
  rows?: string[];         // ...or rows
  sub?: string; slot?: number; cust?: string;
  hh?: string;             // a roster household
  edit?: 'name' | 'email' | 'tel' | 'venue' | 'date' | 'money' | 'lang';
  given?: string;          // the sheet's given name, to split a full one
  col?: string;            // the sheet column it writes, where that varies
  candidates?: { id: string; name: string }[];  // rows it could be, for 'link'
}

export const GROUPS: { title: string; sub: string; kinds: Kind[] }[] = [
  { title: 'Personas con cuota', sub: 'Stripe frente a la hoja: nombre, correo, teléfono e idioma de quien paga, centro, nacimiento.', kinds: ['name', 'email', 'phone', 'lang', 'venue', 'birth', 'no_row'] },
  { title: 'Altas y bajas', sub: 'Lo que la hoja dice de quién está de alta frente a las cuotas de Stripe.', kinds: ['ended', 'active'] },
  { title: 'Ficha en la app', sub: 'Lo que la app del dojo tiene de cada miembro frente a la hoja. La hoja rellena sola lo que en la app está vacío; lo demás espera aquí.', kinds: ['app_birth', 'app_kana', 'app_joined', 'app_grade'] },
  { title: 'Transición', sub: 'Familias que aún no han pasado al sistema nuevo: lo que tiene el panel frente a la hoja.', kinds: ['tr_new', 'tr_gone', 'tr_email', 'tr_until', 'tr_owes', 'tr_sigue', 'tr_lang', 'tr_people'] },
  { title: 'Cuota 2027 en la hoja', sub: 'Las columnas cuota_2027 y estado_2027, con las palabras de sus desplegables, a partir de Stripe y de la transición. Solo van del panel a la hoja.', kinds: ['fee', 'tr_state'] }
];

const fnv = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); };
const mk = (d: Omit<Diff, 'id'>): Diff => ({ ...d, id: fnv(JSON.stringify([d.kind, d.row ?? '', d.sub ?? '', d.slot ?? '', d.hh ?? '', d.sheet, d.panel])) });

export interface Inputs { header: string[]; rows: Row[]; subs: Stripe.Subscription[]; hs: R.Household[]; links: Record<string, string>; now: number; app?: AppMember[] }

// ---------------------------------------------------------------------------
// The members' app
// ---------------------------------------------------------------------------
// What it has of each active member. `kana` as it writes it, given name first;
// `joined` a day or only a year; `grade` as 5k or 1d.
export interface AppMember { id: string; name: string; email: string; birth: string; kana: string; joined: string; grade: string }
// What the sheet has for the fields that member has empty.
export interface SheetFill { id: string; birth?: string; kana?: string; joined?: string; grade?: string }
const APP_MEMBER = 'https://app.aikidomusubi.workers.dev/dojo/miembros/';
const bare = (s: string) => s.replace(/[\s\u3000・]+/g, '');
const gradeText = (g: string) => g.replace(/^(\d+)k$/, '$1 kyū').replace(/^(\d+)d$/, '$1 dan');
const gradeCode = (s: string) => { const m = fold(s ?? '').match(/^(\d+)\.?[ºo]?\s*(k|d)/); return m ? `${m[1]}${m[2]}` : ''; };
const dayOf = (s: string) => { const t = (s ?? '').trim(), m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : /^\d{4}(-\d{2}-\d{2})?$/.test(t) ? t : ''; };
const fieldsOf = (r: Row) => ({ birth: dayOf(r.nacimiento ?? '').length === 10 ? dayOf(r.nacimiento) : '', kana: [r.nombre_kana, r.apellidos_kana].filter(Boolean).join('\u3000'), joined: dayOf(r.alta_dojo ?? ''), grade: gradeCode(r.grado ?? '') });
// Which row each member of the app is. One row is one person: two who would
// take the same one are left out.
function pairs(app: AppMember[], rows: Row[]): [AppMember, Row][] {
  const L = rows.filter((r) => r.id && (active(r) || paused(r)));
  const m = L.map((r) => ({ id: r.id, nombre: r.nombre ?? '', apellidos: r.apellidos ?? '', familia: r.familia ?? '', payer: (r.email_de_quien_paga ?? '').toLowerCase() }));
  const by = new Map(L.map((r) => [r.id, r])), n = new Map<string, number>();
  const got = app.map((a) => [a, match(m, a.name, [], a.email)] as const).filter((x): x is readonly [AppMember, string] => !!x[1]);
  for (const [, id] of got) n.set(id, (n.get(id) ?? 0) + 1);
  return got.filter(([, id]) => n.get(id) === 1).map(([a, id]) => [a, by.get(id)!]);
}

export async function appSync(env: Env, people: AppMember[]): Promise<SheetFill[]> {
  const L = people.slice(0, 2000).map((p) => ({ id: String(p.id), name: norm(String(p.name)), email: String(p.email ?? '').toLowerCase(), birth: String(p.birth ?? ''), kana: String(p.kana ?? ''), joined: String(p.joined ?? ''), grade: String(p.grade ?? '') }));
  const s = JSON.stringify(L);
  if (s !== (await env.KV.get(APP))) await env.KV.put(APP, s, { expirationTtl: SNAP_TTL });
  const snap = await snapshot(env);
  if (!snap || !knowsApp(snap.header)) return [];
  const fill: SheetFill[] = [];
  for (const [m, r] of pairs(L, snap.rows)) {
    const f = fieldsOf(r), o: SheetFill = { id: m.id };
    for (const k of ['birth', 'kana', 'joined', 'grade'] as const) if (!m[k] && f[k]) o[k] = f[k];
    if (Object.keys(o).length > 1) fill.push(o);
  }
  return fill;
}
const appPeople = (env: Env) => json<AppMember[]>(env, APP, []);

// Which memberships are each row's: the same matching as the comparison below,
// asked the other way round (row -> its place in every membership, current and
// former), for the instructors' payments (src/instructors.ts).
export function rowOwners(x: Pick<Inputs, 'rows' | 'subs' | 'hs' | 'links' | 'now'>): Map<string, { sub: Stripe.Subscription; fam: Family; slot: number }[]> {
  const rows = x.rows.filter((r) => r.id);
  const known = new Set(rows.map((r) => r.id));
  const mrows: MRow[] = rows.map((r) => ({ id: r.id, nombre: r.nombre ?? '', apellidos: r.apellidos ?? '', familia: r.familia ?? '', payer: (r.email_de_quien_paga ?? '').toLowerCase() }));
  const out = new Map<string, { sub: Stripe.Subscription; fam: Family; slot: number }[]>();
  const taken = new Set<string>();
  const add = (sub: Stripe.Subscription, current: boolean) => {
    const fam = family(sub, x.now);
    const h = x.hs.find((y) => y.sub === sub.id || (y.inviteId && y.inviteId === sub.metadata?.invite_id));
    const via = h ? rows.filter((r) => r.familia === h.key).map((r) => r.id) : [];
    for (const p of fam.people) {
      const linked = x.links[`${sub.id}:${p.slot}`];
      const id = linked && known.has(linked) ? linked : match(current ? mrows.filter((r) => !taken.has(r.id)) : mrows, p.name, via, fam.email);
      if (!id) continue;
      if (current) taken.add(id);
      out.set(id, [...(out.get(id) ?? []), { sub, fam, slot: p.slot }]);
    }
  };
  for (const s of x.subs.filter(isCurrent).sort((a, b) => a.created - b.created)) add(s, true);
  for (const s of x.subs.filter(isFormer).sort((a, b) => b.created - a.created)) add(s, false);
  return out;
}

export function differences(x: Inputs): Diff[] {
  const out: Diff[] = [];
  const rows = x.rows.filter((r) => r.id || r.nombre);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const mrows: MRow[] = rows.filter((r) => r.id).map((r) => ({ id: r.id, nombre: r.nombre ?? '', apellidos: r.apellidos ?? '', familia: r.familia ?? '', payer: (r.email_de_quien_paga ?? '').toLowerCase() }));
  const famRows = (key: string) => rows.filter((r) => r.familia === key && r.id).map((r) => r.id);
  const taken = new Set<string>();         // rows matched to a current membership
  const seen = new Set<string>();          // rows matched to any membership
  const subLink = (sub: string) => `/panel/miembros?id=${encodeURIComponent(sub)}`;

  const via = (sub: Stripe.Subscription) => {
    const h = x.hs.find((y) => y.sub === sub.id || (y.inviteId && y.inviteId === sub.metadata?.invite_id));
    return h ? famRows(h.key) : [];
  };
  const rowFor = (sub: Stripe.Subscription, slot: number, name: string, email: string) => {
    const linked = x.links[`${sub.id}:${slot}`];
    if (linked && byId.has(linked)) return linked;
    return match(mrows.filter((r) => !taken.has(r.id)), name, via(sub), email);
  };

  const current = x.subs.filter(isCurrent).sort((a, b) => a.created - b.created);
  const former = x.subs.filter(isFormer).sort((a, b) => b.created - a.created);

  for (const sub of current) {
    const f = family(sub, x.now);
    const cust = typeof sub.customer === 'object' && sub.customer && !('deleted' in sub.customer && sub.customer.deleted) ? sub.customer as Stripe.Customer : null;
    const matched: string[] = [];
    for (const p of f.people) {
      const id = rowFor(sub, p.slot, p.name, f.email);
      const base = { who: p.name, href: subLink(sub.id), sub: sub.id, slot: p.slot };
      if (!id) {
        const cands = rows.filter((r) => r.id && !r.id.startsWith('+') && !taken.has(r.id) && !yes(r.exento ?? '')).map((r) => ({ id: r.id, name: full(r) }))
          .sort((a, b) => a.name.localeCompare(b.name, 'es'));
        const near = rows.filter((r) => similar(r, p.name, f.email)).map((r) => `${full(r)} (${r.id}${active(r) ? '' : `, ${r.estado || 'sin estado'}`})`);
        out.push(mk({ ...base, kind: 'no_row', label: 'No está en la hoja', sheet: '', panel: `${p.name} · ${feeText(f, p.amount, p.kind)}`,
          can: ['panel', 'link', 'edit', 'ignore'], edit: 'name', candidates: cands,
          note: near.length ? `Se parece a ${near.slice(0, 3).join(', ')}. Si es la misma persona, pulsa «Ya tiene fila»; si no, «Añadir fila a la hoja».` : '«Añadir fila a la hoja» crea una fila nueva. Si ya tiene fila con otro nombre, pulsa «Ya tiene fila» y elige cuál es.' }));
        continue;
      }
      taken.add(id); seen.add(id); matched.push(id);
      const r = byId.get(id)!;
      if (id.startsWith('+')) continue;   // a row waiting to be added
      const at = { ...base, row: id };
      if (norm(p.name) !== full(r)) {
        out.push(mk({ ...at, kind: 'name', label: 'Nombre', sheet: full(r), panel: norm(p.name), can: ['sheet', 'panel', 'edit', 'ignore'], edit: 'name', given: r.nombre }));
      }
      const sheetVenue = VENUE_OF[fold(r.centro ?? '')] ?? '';
      if (p.venue && sheetVenue && p.venue !== sheetVenue) {
        out.push(mk({ ...at, kind: 'venue', label: 'Centro', sheet: VENUE_LABEL[sheetVenue], panel: VENUE_LABEL[p.venue] ?? p.venue,
          can: p.kind === 'sc' ? ['panel', 'ignore'] : ['sheet', 'panel', 'edit', 'ignore'], edit: p.kind === 'sc' ? undefined : 'venue',
          note: p.kind === 'sc' ? 'Paga con abono de ese polideportivo: cambiarle el centro cambia su cuota, y eso se hace desde su ficha.' : 'No cambia lo que paga.' }));
      }
      const minor = yes(r.menor ?? '') || p.cat === 'youth';
      const sheetYm = ymOf(r.nacimiento ?? '');
      if (minor && (p.bym || sheetYm) && p.bym !== sheetYm) {
        out.push(mk({ ...at, kind: 'birth', label: 'Nacimiento (año y mes)', sheet: r.nacimiento || '', panel: p.bym ?? '',
          can: sheetYm ? ['sheet', 'edit', 'ignore'] : ['edit', 'ignore'], edit: 'date',
          note: 'El panel guarda solo el año y el mes, y de ellos depende cuándo cambia de cuota. Cambiarlo aquí no cambia lo que paga hoy.' }));
      }
      const c = cuota(f), e = estado(f);
      if ((r.cuota_2027 ?? '') !== c || (r.estado_2027 ?? '') !== e) {
        out.push(mk({ ...at, kind: 'fee', label: 'cuota_2027 · estado_2027', sheet: [r.cuota_2027, r.estado_2027].filter(Boolean).join(' | '), panel: `${c} | ${e}`, can: ['panel', 'ignore'] }));
      }
      if (!active(r)) {
        out.push(mk({ ...at, kind: 'active', label: 'Estado', sheet: r.estado || '', panel: 'activo (tiene cuota)', can: ['panel', 'ignore'],
          note: paused(r) ? 'Estaba en pausa y ya tiene una cuota en curso: ha vuelto.' : 'En la hoja no está activo, pero tiene una cuota en curso. Si debe darse de baja, hazlo desde su ficha.' }));
      }
    }
    const real = matched.filter((id) => !id.startsWith('+'));
    if (!real.length || !cust) continue;
    // The payer: the matched row that says who pays, else the first person's.
    // The email may stand on several rows of a family; the payer's own is the
    // one with their name.
    const paying = real.filter((id) => byId.get(id)!.email_de_quien_paga);
    const payerRow = paying.find((id) => fold(full(byId.get(id)!)) === fold(cust.name ?? '')) ?? paying[0] ?? real[0];
    const pr = byId.get(payerRow)!;
    const sheetEmails = real.map((id) => (byId.get(id)!.email_de_quien_paga ?? '').toLowerCase()).filter(Boolean);
    const panelEmail = (cust.email ?? '').toLowerCase();
    if (panelEmail && !sheetEmails.includes(panelEmail)) {
      out.push(mk({ who: f.name, href: subLink(sub.id), sub: sub.id, cust: cust.id, row: payerRow, rows: paying.length > 1 ? paying : undefined, kind: 'email', label: 'Correo de quien paga',
        sheet: pr.email_de_quien_paga ?? '', panel: panelEmail, can: pr.email_de_quien_paga ? ['sheet', 'panel', 'edit', 'ignore'] : ['panel', 'edit', 'ignore'], edit: 'email',
        note: 'El de Stripe es al que llegan los recibos y con el que entra en su portal.' }));
    }
    // The language our emails to them go in, on the payer's row; any row of
    // theirs that says one counts, as when the transition is read (roster.ts).
    if (x.header.includes('idioma')) {
      const said = [payerRow, ...real].map((id) => byId.get(id)!.idioma ?? '').find((s) => R.language(s)) ?? '';
      if (R.language(said) !== f.lang) {
        out.push(mk({ who: f.name, href: subLink(sub.id), sub: sub.id, row: payerRow, kind: 'lang', label: 'Idioma de los correos',
          sheet: said ? LANG_LABEL[R.language(said)] : '', panel: LANG_LABEL[f.lang], can: said ? ['sheet', 'panel', 'edit', 'ignore'] : ['panel', 'edit', 'ignore'], edit: 'lang',
          note: said ? undefined : 'La hoja no dice ninguno. El del panel es el que eligió al inscribirse, o el de la página en que lo hizo.' }));
      }
    }
    // The payer's phone. Whoever pays may not train (a parent paying for the
    // children), so the number can be on their own row or in the children's
    // tutor_telefono: Stripe's matches if it is ANY number of the family's.
    const famKeys = new Set(real.map((id) => byId.get(id)!.familia).filter(Boolean));
    const famAll = rows.filter((r) => r.id && !r.id.startsWith('+') && (real.includes(r.id) || (r.familia && famKeys.has(r.familia))));
    const known = famAll.flatMap((r) => [...phones(r.telefono ?? ''), ...phones(r.tutor_telefono ?? '')]);
    const cp = norm(cust.phone ?? '');
    const differs = cp ? !known.some((k) => phoneKey(k) === phoneKey(cp)) : known.length > 0;
    if (differs) {
      // Where the payer's number belongs: their own row if they have one (by
      // the customer's name), else the children's tutor_telefono.
      const cn = fold(cust.name ?? '');
      const own = cn ? famAll.find((r) => fold(full(r)) === cn)
        ?? famAll.find((r) => !yes(r.menor ?? '') && fold(r.nombre ?? '').split(' ')[0] === cn.split(' ')[0]) : undefined;
      const minors = famAll.filter((r) => yes(r.menor ?? ''));
      const at = own ? { row: own.id, col: 'telefono', cur: own.telefono }
        : minors.length ? { row: minors[0].id, rows: minors.map((r) => r.id), col: 'tutor_telefono', cur: minors[0].tutor_telefono }
          : { row: payerRow, col: 'telefono', cur: pr.telefono };
      const sp = norm(at.cur ?? '') || known[0] || '';
      out.push(mk({ who: f.name, href: subLink(sub.id), sub: sub.id, cust: cust.id, row: at.row, rows: 'rows' in at ? at.rows : undefined, col: at.col,
        kind: 'phone', label: `Teléfono de quien paga${at.col === 'tutor_telefono' ? ' (tutor_telefono)' : ''}`,
        sheet: sp, panel: cp, can: [...(sp ? ['sheet' as const] : []), ...(cp ? ['panel' as const] : []), 'edit' as const, 'ignore' as const], edit: 'tel' }));
    }
  }

  for (const sub of former) {
    const f = family(sub, x.now);
    for (const p of f.people) {
      const id = rowFor(sub, p.slot, p.name, f.email);
      if (!id || id.startsWith('+') || taken.has(id) || seen.has(id)) continue;
      seen.add(id);
      const r = byId.get(id)!;
      const at = { who: p.name, href: subLink(sub.id), sub: sub.id, slot: p.slot, row: id };
      const e = estado(f), c = cuota(f);
      if (active(r) && !yes(r.exento ?? '')) {
        out.push(mk({ ...at, kind: 'ended', label: 'Estado', sheet: r.estado, panel: `baja (${e})`, can: ['panel', 'ignore'],
          note: '«Usar lo del panel» pone estado = baja y la cuota 2027 en la hoja.' }));
      } else if ((r.estado_2027 ?? '') !== e || (r.cuota_2027 ?? '') !== c) {
        out.push(mk({ ...at, kind: 'fee', label: 'cuota_2027 · estado_2027', sheet: [r.cuota_2027, r.estado_2027].filter(Boolean).join(' | '), panel: `${c} | ${e}`, can: ['panel', 'ignore'] }));
      }
    }
  }

  if (x.app && knowsApp(x.header)) {
    for (const [m, r] of pairs(x.app, rows)) {
      if (r.id.startsWith('+')) continue;
      const base = { who: m.name, href: `${APP_MEMBER}${encodeURIComponent(m.id)}`, row: r.id };
      const add = (kind: Kind, label: string, sheet: string, app: string) => out.push(mk({ ...base, kind, label, sheet, panel: app, can: ['panel', 'ignore'],
        note: sheet ? 'Si vale lo de la hoja, cámbialo en su ficha de la app: pulsa su nombre.' : undefined }));
      const s = fieldsOf(r);
      if (m.birth && m.birth !== s.birth) add('app_birth', 'Nacimiento', r.nacimiento ?? '', m.birth);
      if (m.kana && bare(m.kana) !== bare(s.kana)) add('app_kana', 'Nombre en japonés', s.kana, m.kana);
      // Either may hold only the year.
      if (m.joined && !(s.joined && (m.joined.startsWith(s.joined) || s.joined.startsWith(m.joined)))) add('app_joined', 'Miembro desde', r.alta_dojo ?? '', m.joined);
      if (m.grade && m.grade !== s.grade) add('app_grade', 'Grado', r.grado ?? '', gradeText(m.grade));
    }
  }

  // ---- the transition --------------------------------------------------
  const real = rows.filter((r) => !String(r.id).startsWith('+'));
  const named = new Map(x.hs.map((h) => [h.key, h.name]));
  const { households: sheetHs } = R.fromRows([x.header, ...real.map((r) => x.header.map((h) => r[h] ?? ''))], x.now, named);
  const sheetBy = new Map(sheetHs.map((h) => [h.key, h]));
  const tr = (h: R.Household) => ({ who: h.name || h.key, href: '/panel/transicion', hh: h.id });
  const payerOf = (key: string) => {
    const ids = famRows(key);
    const paying = ids.filter((id) => byId.get(id)!.email_de_quien_paga);
    return paying.find((id) => fold(full(byId.get(id)!)) === fold(named.get(key) ?? '')) ?? paying[0] ?? ids[0];
  };
  const people = (h: R.Household) => h.people.map((p) => norm(`${p.given} ${p.family}`)).join(', ');
  for (const h of x.hs) {
    if (h.status === 'signed') continue;
    if (famRows(h.key).some((id) => seen.has(id))) continue;   // signed up, the roster not yet told
    const s = sheetBy.get(h.key);
    if (!s) {
      if (h.status !== 'leaving') out.push(mk({ ...tr(h), kind: 'tr_gone', label: 'Ya no está entre los activos que pagan', sheet: 'baja, pausado, exento o sin fila', panel: 'en la transición',
        can: ['sheet', 'ignore'], note: 'Ya no está en la hoja como activa que paga. Marcarla «No sigue» le quita los correos de la transición.' }));
      continue;
    }
    const payer = payerOf(h.key);
    const base = { ...tr(h), row: payer };
    const want = trEstado(h);
    for (const id of famRows(h.key)) {
      const r = byId.get(id)!;
      if (yes(r.exento ?? '') || (r.estado_2027 ?? '') === want) continue;
      out.push(mk({ who: full(r) || h.name, href: '/panel/transicion', hh: h.id, row: id, kind: 'tr_state', label: 'estado_2027',
        sheet: r.estado_2027 ?? '', panel: want, can: ['panel', 'ignore'] }));
    }
    if (h.email !== s.email) out.push(mk({ ...base, rows: famRows(h.key).filter((id) => id === payer || byId.get(id)!.email_de_quien_paga), kind: 'tr_email', label: 'Correo de quien paga', sheet: s.email, panel: h.email, can: ['sheet', 'panel', 'edit', 'ignore'], edit: 'email',
      note: h.sent.link ? 'Ya tiene enlace: si cambias el correo, reenvíaselo desde Transición.' : undefined }));
    if ((h.old.until ?? '') !== (s.old.until ?? '')) out.push(mk({ ...base, rows: famRows(h.key), kind: 'tr_until', label: 'Pagado hasta', sheet: s.old.until ?? '', panel: h.old.until ?? '', can: ['sheet', 'panel', 'edit', 'ignore'], edit: 'date',
      note: 'De esta fecha depende el mes en que pasa al sistema nuevo y cuándo le llega el enlace.' }));
    if (h.owes !== s.owes) out.push(mk({ ...base, kind: 'tr_owes', label: 'Debe', sheet: s.owes ? euros(s.owes) : '0', panel: h.owes ? euros(h.owes) : '0', can: ['sheet', 'panel', 'edit', 'ignore'], edit: 'money',
      note: 'Con deuda no se le envía nada hasta que esté saldada.' }));
    const pl = h.status === 'leaving', sl = s.status === 'leaving';
    if (pl !== sl) out.push(mk({ ...base, kind: 'tr_sigue', label: 'Sigue', sheet: sl ? 'no' : 'sí', panel: pl ? 'no' : 'sí', can: ['sheet', 'panel', 'ignore'] }));
    if (h.lang !== s.lang) out.push(mk({ ...base, kind: 'tr_lang', label: 'Idioma de los correos', sheet: LANG_LABEL[s.lang], panel: LANG_LABEL[h.lang], can: ['sheet', 'panel', 'edit', 'ignore'], edit: 'lang' }));
    if (people(h) !== people(s)) out.push(mk({ ...tr(h), kind: 'tr_people', label: 'Personas', sheet: people(s), panel: people(h), can: ['sheet', 'ignore'] }));
  }
  const inRoster = new Set(x.hs.map((h) => h.key));
  for (const s of sheetHs) {
    if (inRoster.has(s.key)) continue;
    if (famRows(s.key).some((id) => seen.has(id))) continue;   // already signed up on their own
    out.push(mk({ who: s.name || s.key, href: '/panel/transicion', row: payerOf(s.key), kind: 'tr_new', label: 'Familia que paga y no está en la transición',
      sheet: `${people(s)} · pagado hasta ${s.old.until ?? '—'}`, panel: '', can: ['sheet', 'ignore'],
      note: 'Añadirla le envía los correos de la transición y su enlace cuando le toque.' }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Loading everything the page and the actions need
// ---------------------------------------------------------------------------
async function loadSubs(env: Env): Promise<Stripe.Subscription[]> {
  // The local panel (scripts/panel-serve.ts) has no Stripe: its invented families.
  if (env.ENVIRONMENT === 'dev' && !env.STRIPE_SECRET_KEY) return demoSubscriptions(Date.now()).filter((s) => isCurrent(s) || isFormer(s));
  const out: Stripe.Subscription[] = [];
  for await (const s of stripe(env).subscriptions.list({ status: 'all', limit: 100, expand: ['data.customer', 'data.default_payment_method', 'data.latest_invoice'] })) {
    if (isCurrent(s) || isFormer(s)) out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The language people choose themselves: the one thing written unasked
// ---------------------------------------------------------------------------
export interface Picked { row: string | null; wrote: boolean; family: boolean }

// Somebody chose a language in the members' app. It goes on their own row, and
// on their family's emails if they pay and are still in the transition; a
// family already on Stripe is changed by the caller (src/app-api.ts).
export async function pickLang(env: Env, who: { name: string; email: string }, lang: string, by: string, now = Date.now()): Promise<Picked> {
  const none: Picked = { row: null, wrote: false, family: false };
  const snap = await snapshot(env);
  if (!snap || !snap.header.includes('idioma') || !isLang(lang)) return none;
  const out = await openOut(env);
  // Somebody who left may share a name with somebody who is here.
  const rows = overlay(snap.rows, out.list).filter((r) => r.id && !r.id.startsWith('+') && (active(r) || paused(r)));
  const email = who.email.trim().toLowerCase();
  const id = match(rows.map((r) => ({ id: r.id, nombre: r.nombre ?? '', apellidos: r.apellidos ?? '', familia: r.familia ?? '', payer: (r.email_de_quien_paga ?? '').toLowerCase() })), who.name, [], email);
  const r = id ? rows.find((x) => x.id === id) : undefined;
  if (!r) return none;
  const wrote = R.language(r.idioma ?? '') !== lang;
  if (wrote) {
    setCell(out, r.id, 'idioma', LANG_LABEL[lang], 'Idioma elegido en la app');
    await closeOut(env, out);
    await activity(env, { t: now, a: 'reg_app_lang', by, who: `${full(r)} · ${LANG_LABEL[lang]}` });
  }
  const h = r.familia && email && (r.email_de_quien_paga ?? '').toLowerCase() === email
    ? (await R.all(env)).find((x) => x.key === r.familia && x.status !== 'signed' && x.lang !== lang
      // the email may be on the row of somebody they pay for
      && !rows.some((y) => y.familia === r.familia && y.id !== r.id && fold(full(y)) === fold(x.name))) : undefined;
  if (h) {
    h.lang = lang;
    R.note(h, `${by.replace(/^app:/, '')}, en la app`, `Idioma: ${LANG_LABEL[lang]}`, now);
    await R.put(env, h);
  }
  return { row: r.id, wrote, family: !!h };
}

// A signup has finished: if the sheet says no language for the family, it
// takes the one of the page they signed up on. One that disagrees waits on the
// Registro page like everything else.
export async function fillLang(env: Env, sub: Stripe.Subscription, now = Date.now()): Promise<boolean> {
  const snap = await snapshot(env);
  if (!snap) return false;
  const [out, lk, hs] = await Promise.all([openOut(env), links(env), R.all(env)]);
  const d = differences({ header: snap.header, rows: overlay(snap.rows, out.list), subs: [sub], hs, links: lk, now })
    .find((x) => x.kind === 'lang' && x.sub === sub.id && !x.sheet);
  const lang = d && R.language(d.panel);
  if (!d?.row || !lang) return false;
  setCell(out, d.row, 'idioma', LANG_LABEL[lang], 'Idioma de la inscripción');
  await closeOut(env, out);
  await activity(env, { t: now, a: 'reg_web_lang', by: 'la web', who: `${d.who} · ${LANG_LABEL[lang]}`, s: sub.id });
  return true;
}

export interface Review { snap: Snapshot | null; diffs: Diff[]; hidden: Diff[]; ops: Op[] }

export async function review(env: Env, subs?: Stripe.Subscription[], now = Date.now()): Promise<Review> {
  const [snap, pending, ign, lk, hs, app] = await Promise.all([snapshot(env), ops(env), ignored(env), links(env), R.all(env), appPeople(env)]);
  if (!snap) return { snap, diffs: [], hidden: [], ops: pending };
  const all = differences({ header: snap.header, rows: overlay(snap.rows, pending), subs: subs ?? await loadSubs(env), hs, links: lk, now, app });
  const diffs = all.filter((d) => !ign[d.id]);
  if (String(diffs.length) !== (await env.KV.get(COUNT))) await env.KV.put(COUNT, String(diffs.length));
  return { snap, diffs, hidden: all.filter((d) => ign[d.id]), ops: pending };
}

// Somebody new finished the signup and nobody in the sheet resembles them:
// their row is queued without asking. Only recent signups, so that one left
// undecided for longer stays his; and only once their first payment has gone
// through. Everything else waits on the Registro page, as always.
const NEW_FOR = 30 * 86400000;
export async function autoRows(env: Env, rv: Review, subs: Stripe.Subscription[], now = Date.now()): Promise<number> {
  const fresh = new Map(subs.filter((s) => isCurrent(s) && s.status !== 'incomplete' && now - s.created * 1000 < NEW_FOR).map((s) => [s.id, s]));
  const want = rv.diffs.filter((d) => d.kind === 'no_row' && d.sub && fresh.has(d.sub));
  if (!want.length || !rv.snap) return 0;
  const out = await openOut(env), done: Diff[] = [];
  for (const d of want) {
    const f = family(fresh.get(d.sub!)!, now), p = f.people.find((y) => y.slot === d.slot), name = p && split(p.name);
    // Two of the same signup may share a name too, so the rows just queued count.
    if (!p || !name?.nombre || !name.apellidos || overlay(rv.snap.rows, out.list).some((r) => similar(r, p.name, f.email))) continue;
    push(out, { op: 'add', what: 'Inscripción nueva', familia_de: f.email, row: rowOf(f, p, name, rv.snap.header) });
    done.push(d);
  }
  if (!done.length) return 0;
  await closeOut(env, out);
  await env.KV.put(COUNT, String(rv.diffs.length - done.length));
  for (const d of done) await activity(env, { t: now, a: 'reg_auto_row', by: 'la web', who: d.who, s: d.sub });
  rv.ops = out.list;
  return done.length;
}

// ---------------------------------------------------------------------------
// Deciding
// ---------------------------------------------------------------------------
export interface Decision { d: string; choice: Choice | 'restore' | 'all_fees' | 'all_langs' | 'all_app'; v?: string; nombre?: string; apellidos?: string; row?: string }
export type Outcome = 'ok' | 'gone' | 'bad';

export async function decide(env: Env, by: { email: string; name: string }, x: Decision, now = Date.now(), subsIn?: Stripe.Subscription[]): Promise<Outcome> {
  const subs = subsIn ?? await loadSubs(env);
  const rv = await review(env, subs, now);
  if (x.choice === 'all_fees') {
    const out = await openOut(env);
    for (const d of rv.diffs.filter((y) => y.kind === 'fee' || y.kind === 'tr_state')) await apply(env, d, 'panel', {}, subs, by, now, out);
    await closeOut(env, out);
    await activity(env, { t: now, a: 'reg_all_fees', by: by.email, who: 'cuota_2027 y estado_2027' });
    return 'ok';
  }
  if (x.choice === 'all_langs') {
    const out = await openOut(env);
    for (const d of rv.diffs.filter((y) => y.kind === 'lang' && !y.sheet)) await apply(env, d, 'panel', {}, subs, by, now, out);
    await closeOut(env, out);
    await activity(env, { t: now, a: 'reg_all_langs', by: by.email, who: 'idioma' });
    return 'ok';
  }
  if (x.choice === 'all_app') {
    const out = await openOut(env);
    for (const d of rv.diffs.filter((y) => y.kind.startsWith('app_') && !y.sheet)) await apply(env, d, 'panel', {}, subs, by, now, out);
    await closeOut(env, out);
    await activity(env, { t: now, a: 'reg_all_app', by: by.email, who: 'datos de la app' });
    return 'ok';
  }
  const d = [...rv.diffs, ...rv.hidden].find((y) => y.id === x.d);
  if (!d) return 'gone';
  if (x.choice === 'restore' || x.choice === 'ignore') {
    const ign = await ignored(env);
    if (x.choice === 'ignore') ign[d.id] = { at: now, by: by.email, who: d.who, label: d.label };
    else delete ign[d.id];
    await env.KV.put(IGN, JSON.stringify(ign));
    await activity(env, { t: now, a: `reg_${x.choice}`, by: by.email, who: `${d.who} · ${d.label}` });
    return 'ok';
  }
  if (!d.can.includes(x.choice)) return 'bad';
  const out = await openOut(env);
  const ok = await apply(env, d, x.choice, x, subs, by, now, out);
  if (ok) await closeOut(env, out);
  if (ok) await activity(env, { t: now, a: `reg_${x.choice}`, by: by.email, who: `${d.who} · ${d.label}`, ...(d.sub ? { s: d.sub } : {}) });
  return ok ? 'ok' : 'bad';
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function apply(env: Env, d: Diff, choice: Choice, x: Partial<Decision>, subs: Stripe.Subscription[], by: { email: string; name: string }, now: number, out: Out): Promise<boolean> {
  const who = by.name || by.email.split('@')[0];
  const st = () => stripe(env);
  const sub = d.sub ? subs.find((s) => s.id === d.sub) : undefined;
  const demo = env.ENVIRONMENT === 'dev' && !env.STRIPE_SECRET_KEY;
  const what = `${d.label}: ${choice === 'sheet' ? 'como en la hoja' : choice === 'panel' ? 'como en el panel' : 'corregido'}`;

  // The value the panel side should take, and the one the sheet should.
  const v = (x.v ?? '').trim();
  const editName = norm(`${x.nombre ?? ''} ${x.apellidos ?? ''}`);
  const toPanel = choice === 'sheet' ? d.sheet : choice === 'edit' ? (d.edit === 'name' ? editName : v) : null;
  const toSheet = choice === 'panel' ? d.panel : choice === 'edit' ? (d.edit === 'name' ? editName : v) : null;
  if (choice === 'edit') {
    if (d.edit === 'name' && (!norm(x.nombre ?? '') || !norm(x.apellidos ?? ''))) return false;
    if (d.edit === 'email' && !EMAIL.test(v)) return false;
    if (d.edit === 'tel' && phoneKey(v).length < 6) return false;
    if (d.edit === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    if (d.edit === 'money' && !(Number(v.replace(',', '.')) >= 0)) return false;
    if (d.edit === 'venue' && !VENUE_CODE[v]) return false;
    if (d.edit === 'lang' && !LANG_LABEL[v]) return false;
  }

  const meta = async (change: (m: ReturnType<typeof metaMembers>[number]) => void) => {
    if (!sub || d.slot == null) return;
    const m = metaMembers(sub.metadata).find((y) => y.slot === d.slot);
    if (!m) return;
    change(m);
    if (!demo) await st().subscriptions.update(sub.id, { metadata: memberUpdate(m) });
  };
  const customer = async (p: Stripe.CustomerUpdateParams) => { if (d.cust && !demo) await st().customers.update(d.cust, p); };
  const hh = async (fn: (h: R.Household) => void, note: string) => {
    const h = d.hh ? await R.get(env, d.hh) : null;
    if (!h) return;
    fn(h); R.note(h, who, note, now); await R.put(env, h);
  };
  const sheetHouseholds = async () => {
    const snap = await snapshot(env);
    return snap ? R.fromRows([snap.header, ...snap.rows.map((r) => snap.header.map((c) => r[c] ?? ''))], now).households : [];
  };

  switch (d.kind) {
    case 'name': {
      if (toPanel != null) {
        const old = sub ? metaMembers(sub.metadata).find((y) => y.slot === d.slot)?.name : '';
        await meta((m) => { m.name = toPanel; });
        const c = sub && typeof sub.customer === 'object' ? sub.customer as Stripe.Customer : null;
        if (c && old && norm(c.name ?? '') === norm(old) && !demo) await st().customers.update(c.id, { name: toPanel });
      }
      if (toSheet != null) {
        const s = choice === 'edit' ? { nombre: norm(x.nombre ?? ''), apellidos: norm(x.apellidos ?? '') } : split(toSheet, d.given);
        setCell(out, d.row!, 'nombre', s.nombre, what);
        setCell(out, d.row!, 'apellidos', s.apellidos, what);
      }
      return true;
    }
    case 'no_row': {
      if (choice === 'link') {
        if (!x.row || !d.candidates?.some((c) => c.id === x.row)) return false;
        const lk = await links(env);
        lk[`${d.sub}:${d.slot}`] = x.row;
        await env.KV.put(LINKS, JSON.stringify(lk));
        return true;
      }
      if (!sub) return false;
      const f = family(sub, now);
      const p = f.people.find((y) => y.slot === d.slot);
      if (!p) return false;
      const name = choice === 'edit' ? { nombre: norm(x.nombre ?? ''), apellidos: norm(x.apellidos ?? '') } : split(p.name);
      if (choice === 'edit') await meta((m) => { m.name = `${name.nombre} ${name.apellidos}`; });
      push(out, { op: 'add', what, familia_de: f.email, row: rowOf(f, p, name, (await snapshot(env))?.header ?? []) });
      return true;
    }
    case 'email':
      if (toPanel != null) await customer({ email: toPanel.toLowerCase() });
      if (toSheet != null) for (const r of d.rows ?? [d.row!]) setCell(out, r, 'email_de_quien_paga', toSheet.toLowerCase(), what);
      return true;
    case 'phone':
      if (toPanel != null) await customer({ phone: phoneFormat(toPanel) });
      if (toSheet != null) for (const r of d.rows ?? [d.row!]) setCell(out, r, d.col ?? 'telefono', toSheet, what);
      return true;
    case 'lang': {
      const p = choice === 'edit' ? v : choice === 'sheet' ? R.language(d.sheet) : null;
      const s = choice === 'edit' ? v : choice === 'panel' ? R.language(d.panel) : null;
      if (p && isLang(p) && sub && !demo) await setLang(st(), sub, p);
      if (s) setCell(out, d.row!, 'idioma', LANG_LABEL[s], what);
      return true;
    }
    case 'venue': {
      const code = (s: string) => VENUE_OF[fold(s.match(/\(([^)]+)\)/)?.[1] ?? '')] ?? '';
      const panelVenue = choice === 'edit' ? v : choice === 'sheet' ? code(d.sheet) : null;
      const sheetVenue = choice === 'edit' ? v : choice === 'panel' ? code(d.panel) : null;
      if (panelVenue) await meta((m) => { m.venue = panelVenue; });
      if (sheetVenue) setCell(out, d.row!, 'centro', VENUE_CODE[sheetVenue], what);
      return true;
    }
    case 'birth': {
      const ym = choice === 'edit' ? v.slice(0, 7) : ymOf(d.sheet);
      if (!ym) return false;
      await meta((m) => { m.bym = ym; });
      if (choice === 'edit') setCell(out, d.row!, 'nacimiento', v, what);
      return true;
    }
    case 'fee': {
      const [c, e] = d.panel.split(' | ');
      setCell(out, d.row!, 'cuota_2027', c, 'cuota 2027');
      setCell(out, d.row!, 'estado_2027', e, 'cuota 2027');
      return true;
    }
    case 'app_birth': setCell(out, d.row!, 'nacimiento', d.panel, what); return true;
    case 'app_joined': setCell(out, d.row!, 'alta_dojo', d.panel, what); return true;
    case 'app_grade': setCell(out, d.row!, 'grado', d.panel, what); return true;
    case 'app_kana': {
      const [given, ...rest] = d.panel.trim().split(/[\s\u3000]+/);
      setCell(out, d.row!, 'nombre_kana', given, what);
      if (rest.length) setCell(out, d.row!, 'apellidos_kana', rest.join(' '), what);
      return true;
    }
    case 'ended': {
      setCell(out, d.row!, 'estado', 'baja', what);
      if (!sub) return true;
      const f = family(sub, now);
      const p = f.people.find((y) => y.slot === d.slot);
      if (p) { setCell(out, d.row!, 'cuota_2027', cuota(f), what); setCell(out, d.row!, 'estado_2027', estado(f), what); }
      return true;
    }
    case 'active':
      setCell(out, d.row!, 'estado', 'activo', what);
      return true;
    case 'tr_state':
      setCell(out, d.row!, 'estado_2027', d.panel, 'estado 2027');
      return true;
    case 'tr_new': {
      const snap = await snapshot(env);
      const key = snap?.rows.find((r) => r.id === d.row)?.familia;
      const s = (await sheetHouseholds()).find((h) => h.key === key);
      if (!s) return false;
      await R.load(env, [s], who, now);
      return true;
    }
    case 'tr_gone':
      await hh((h) => { h.status = 'leaving'; }, 'No sigue: ya no está entre los activos de la hoja');
      return true;
    case 'tr_email':
      if (toPanel != null) await hh((h) => { h.email = toPanel.toLowerCase(); }, `Correo: ${toPanel}`);
      if (toSheet != null) for (const r of d.rows ?? (d.row ? [d.row] : [])) setCell(out, r, 'email_de_quien_paga', toSheet.toLowerCase(), what);
      return true;
    case 'tr_until': {
      if (toPanel != null) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(toPanel)) return false;
        await hh((h) => {
          h.old.until = toPanel;
          const sw = R.switchMonth(toPanel)!;
          h.switchMonth = sw < '2027-01' ? '2027-01' : sw;
        }, `Pagado hasta: ${toPanel}`);
      }
      if (toSheet != null) for (const r of d.rows ?? (d.row ? [d.row] : [])) setCell(out, r, 'pagado_hasta', toSheet, what);
      return true;
    }
    case 'tr_owes': {
      const n = (s: string) => Number(s.replace(/[€\s]/g, '').replace(',', '.')) || 0;
      if (toPanel != null) await hh((h) => {
        h.owes = n(toPanel);
        if (h.owes > 0 && h.status === 'pending') h.status = 'held';
        if (h.owes === 0 && h.status === 'held') h.status = 'pending';
      }, `Debe: ${toPanel}`);
      if (toSheet != null && d.row) setCell(out, d.row, 'debe', n(toSheet) ? String(n(toSheet)) : '', what);
      return true;
    }
    case 'tr_sigue':
      if (choice === 'sheet') await hh((h) => { h.status = d.sheet === 'no' ? 'leaving' : h.inviteId ? 'linked' : h.owes > 0 ? 'held' : 'pending'; }, `Sigue: ${d.sheet}`);
      if (choice === 'panel' && d.row) setCell(out, d.row, 'sigue', d.panel, what);
      return true;
    case 'tr_lang': {
      const code = (label: string) => Object.entries(LANG_LABEL).find(([, l]) => l === label)?.[0] ?? '';
      const p = choice === 'edit' ? v : choice === 'sheet' ? code(d.sheet) : null;
      const s = choice === 'edit' ? v : choice === 'panel' ? code(d.panel) : null;
      if (p) await hh((h) => { h.lang = p as R.Household['lang']; }, `Idioma: ${LANG_LABEL[p]}`);
      if (s && d.row) setCell(out, d.row, 'idioma', LANG_LABEL[s], what);
      return true;
    }
    case 'tr_people': {
      const h = d.hh ? await R.get(env, d.hh) : null;
      const s = h ? (await sheetHouseholds()).find((y) => y.key === h.key) : null;
      if (!s) return false;
      await hh((y) => { y.people = s.people; y.name = s.name; }, 'Personas como en la hoja');
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// The endpoint the sheet's script calls
// ---------------------------------------------------------------------------
const MAX_BODY = 400_000;

async function authorised(req: Request, env: Env): Promise<boolean> {
  const key = env.REGISTER_SYNC_KEY ?? '';
  const got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (key.length < 32 || !got) return false;
  // Compare digests, so the time taken says nothing about the key.
  return (await sha256(`reg:${got}`)) === (await sha256(`reg:${key}`));
}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function sync(req: Request, env: Env, now = Date.now()): Promise<Response> {
  if (!(await authorised(req, env))) return reply({ error: 'unauthorised' }, 401);
  if (Number(req.headers.get('content-length') ?? '0') > MAX_BODY) return reply({ error: 'too_large' }, 413);
  let body: { header?: unknown; rows?: unknown; applied?: unknown };
  try { body = JSON.parse(await req.text()); } catch { return reply({ error: 'bad_json' }, 400); }
  const sent = Array.isArray(body.header) ? body.header.map(String) : null;
  // The comments column never stays here: it is free text about people, and the
  // comparison does not use it (22 December 2026).
  const keep = sent?.map((h) => h !== 'notas') ?? [];
  const header = sent?.filter((_, i) => keep[i]) ?? null;
  const raw = Array.isArray(body.rows) ? (body.rows as unknown[]).filter(Array.isArray).map((r) => (r as unknown[]).map((c) => String(c ?? '').trim()).filter((_, i) => keep[i] ?? true)) : null;
  if (!header || !raw || !header.includes('familia') || !header.includes('id')) return reply({ error: 'bad_rows' }, 400);
  const applied = new Set(Array.isArray(body.applied) ? (body.applied as unknown[]).map(Number) : []);

  const queue = await ops(env);
  const left = queue.filter((o) => !applied.has(o.n));
  if (left.length !== queue.length) await env.KV.put(OUT, JSON.stringify(left));
  const rows = raw.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
  const { problems } = R.fromRows([header, ...raw], now);
  const snap: Snapshot = { at: now, header, rows, problems: problems.slice(0, 50) };
  const last = await snapshot(env);
  const same = !!last && JSON.stringify({ ...last, at: 0 }) === JSON.stringify({ ...snap, at: 0 });
  if (!same || now - last!.at >= SNAP_BEAT) await env.KV.put(SNAP, JSON.stringify(snap), { expirationTtl: SNAP_TTL });
  // Count what waits for review, for the tab, and give their row to the ones who
  // have just signed up. Stripe being slow must not fail the sync.
  let todo = left;
  try {
    const subs = await loadSubs(env), rv = await review(env, subs, now);
    // Without a Stripe key the families are the demo's, and nobody's row.
    if (env.STRIPE_SECRET_KEY && await autoRows(env, rv, subs, now)) todo = rv.ops;
  } catch (e) { log({ route: 'registro/sync', outcome: 'count_error', error: (e as Error).message?.slice(0, 200) }); }
  log({ route: 'registro/sync', outcome: 'ok', rows: rows.length, applied: applied.size, ops: todo.length });
  return reply({ ops: todo.map((o) => (o.op === 'set' ? { n: o.n, op: o.op, id: o.id, col: o.col, value: o.value } : { n: o.n, op: o.op, row: o.row, familia_de: o.familia_de })) });
}
