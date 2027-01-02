// What each instructor is paid for their own students (26 December 2026).
//
// The register sheet says whose student somebody is (column `alumno_de`), and
// Stripe says what was really received from them. On the 15th the treasurer
// pays each instructor a share of the money that came in for their students,
// less what Stripe charged for collecting it (agreed, 2 January 2027),
// since the 15th before: from the 15th to the 14th, Madrid dates. Money that
// arrives later (a direct debit that takes longer, a late cash payment) counts
// for the next month, and money given back is taken off the month it is given
// back in, so nothing is paid twice and nothing is lost.
//
// Only instructors with somebody under them in the sheet exist here: marking
// the first student of another instructor is all it takes for them to appear.
//
// Stripe stays the record of what families pay. KV keeps two things: the last
// amounts worked out for a closed month (`ins:due`, so that the menu's number
// needs no Stripe and an unpaid month stays as it was), and what the treasurer
// marked as paid (`ins:paid`, frozen: a student who changes instructor later
// does not rewrite a payment already made). They are two keys so that working
// out one can never overwrite the other.
import type Stripe from 'stripe';
import type { Env } from './env.ts';
import { date, madrid, money } from './data.ts';
import { log } from './http.ts';
import { permit } from './stripe.ts';
import { billingOf, feeOf, type How } from './fees.ts';
import { paidForFee } from './debitfee.ts';
import { admin, B, todo } from './email/admin.ts';
import { isCurrent, type Family } from './panel/model.ts';
import * as R from './roster.ts';
import * as Reg from './register.ts';

// The one place the agreement is written.
export const SHARE = 0.5;
export const PAY_DAY = 15;
// The first payment: 15 January 2027. Everything received before it, since the
// new system opened in December, is in that one.
export const START = '2027-01';

const DUE = 'ins:due';
const PAID = 'ins:paid';
const KEEP = 36;             // months of payments kept in the panel

const cents = (n: number) => Math.round(n * 100) / 100;

// The month whose 15th pays for something received at `ms`.
export function payMonth(ms: number, start = START): string {
  const d = madrid(ms);
  const k = d.y * 12 + (d.m - 1) + (d.d >= PAY_DAY ? 1 : 0);
  const m = monthKey(k);
  return m < start ? start : m;
}
const monthKey = (k: number) => `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`;
export const shift = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number);
  return monthKey(y * 12 + (m - 1) + by);
};
// The last month whose counting has ended: due from its 15th on. Null before
// the first one.
export function closedMonth(now: number, start = START): string | null {
  const d = madrid(now);
  const m = monthKey(d.y * 12 + (d.m - 1) + (d.d >= PAY_DAY ? 0 : -1));
  return m < start ? null : m;
}

// ---------------------------------------------------------------------------
// Whose student is whom
// ---------------------------------------------------------------------------
export interface Pupil {
  id: string;              // the sheet's row
  name: string;
  state: string;           // activo, pausado, baja
  exempt: boolean;
  until: string;           // pagado_hasta, for who has not moved to the new fees
  subs: { sub: Stripe.Subscription; fam: Family; slot: number }[];
}
export interface Group { who: string; pupils: Pupil[] }

const said = (r: Reg.Row) => (r.alumno_de ?? '').replace(/\s+/g, ' ').trim();
export const same = (a: string, b: string) => Reg.fold(a) === Reg.fold(b);
export const hasPupils = (rows: Reg.Row[]) => rows.some((r) => said(r));

export function groups(rows: Reg.Row[], subs: Stripe.Subscription[], hs: R.Household[], links: Record<string, string>, now: number): Group[] {
  if (!hasPupils(rows)) return [];
  const owners = Reg.rowOwners({ rows, subs, hs, links, now });
  const out: Group[] = [];
  for (const r of rows) {
    const who = said(r);
    if (!who || !r.id) continue;
    let g = out.find((x) => same(x.who, who));
    if (!g) out.push(g = { who, pupils: [] });
    g.pupils.push({
      id: r.id, name: `${r.nombre ?? ''} ${r.apellidos ?? ''}`.replace(/\s+/g, ' ').trim(), state: Reg.fold(r.estado ?? '') || 'activo',
      exempt: Reg.yes(r.exento ?? ''), until: r.pagado_hasta ?? '', subs: owners.get(r.id) ?? []
    });
  }
  for (const g of out) g.pupils.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return out.sort((a, b) => a.who.localeCompare(b.who, 'es'));
}

// ---------------------------------------------------------------------------
// The money
// ---------------------------------------------------------------------------
// One movement of a membership, in euros: a payment received, or (negative)
// money given back. `fee`: what Stripe charged for collecting a payment. It is
// not given back with a refund, so a refund has none of its own.
export interface Move { sub: string; at: number; amount: number; fee?: number }

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === 'string' ? x : x?.id ?? null);

export async function moves(st: Stripe, subs: string[], missing: string[] = []): Promise<Move[]> {
  const out: Move[] = [];
  const invoices = new Map<string, string>();     // invoice -> membership
  const payments = new Map<string, string>();     // payment -> membership
  // The payments collected by Stripe, to find the commission of each.
  const collected: { move: Move; ids: string[]; paid: number }[] = [];
  let first = Infinity;
  await Promise.all(subs.map(async (sub) => {
    const paid = st.invoices.list({ subscription: sub, status: 'paid', limit: 100, expand: ['data.payments'] });
    for await (const i of paid) {
      if (!(i.amount_paid > 0)) continue;
      const at = i.status_transitions?.paid_at ?? i.created ?? 0;
      first = Math.min(first, at);
      // Without what a returned debit cost the dojo: that is not their student's fee.
      const fee = paidForFee(i);
      const move: Move | null = fee > 0 ? { sub, at: at * 1000, amount: fee, fee: 0 } : null;
      if (move) out.push(move);
      invoices.set(i.id!, sub);
      const ids: string[] = [];
      for (const p of i.payments?.data ?? []) {
        const id = idOf(p.payment?.payment_intent) ?? idOf(p.payment?.charge);
        if (id) { payments.set(id, sub); ids.push(id); }
      }
      // Cash has no payment in Stripe, and no commission.
      if (move && ids.length) collected.push({ move, ids, paid: i.amount_paid / 100 });
    }
  }));
  if (!out.length) return out;
  if (collected.length) await commissions(st, collected, first, missing);
  const since = { created: { gte: first }, limit: 100 };
  const refunds = async () => {
    for await (const r of st.refunds.list(since)) {
      const sub = payments.get(idOf(r.payment_intent) ?? '') ?? payments.get(idOf(r.charge) ?? '');
      if (sub && r.status !== 'failed' && r.status !== 'canceled') out.push({ sub, at: r.created * 1000, amount: -r.amount / 100 });
    }
  };
  // Cash handed back is a credit note "outside Stripe". Only that part of a
  // credit note counts: one made with a refund is the same money twice.
  const notes = async () => {
    for await (const n of st.creditNotes.list(since)) {
      const sub = invoices.get(idOf(n.invoice) ?? '');
      if (sub && n.status !== 'void' && n.out_of_band_amount) out.push({ sub, at: n.created * 1000, amount: -n.out_of_band_amount / 100 });
    }
  };
  // A direct debit the bank takes back after it was paid.
  const disputes = async () => {
    for await (const d of st.disputes.list(since)) {
      const sub = payments.get(idOf(d.payment_intent) ?? '') ?? payments.get(idOf(d.charge) ?? '');
      if (sub && d.status === 'lost') out.push({ sub, at: d.created * 1000, amount: -d.amount / 100 });
    }
  };
  await Promise.all([refunds(), notes(), permit(missing, 'Disputes', disputes)]);
  return out;
}

// What Stripe charged for each payment: its own figure for the card or the
// direct debit, and Billing's 0.7 % from the price list, because Stripe takes
// that one apart and does not say which payment it was for. A payment Stripe
// will not show is counted at the price of a card.
async function commissions(st: Stripe, list: { move: Move; ids: string[]; paid: number }[], first: number, missing: string[]) {
  // A direct debit is a charge days before it is paid.
  const since = { created: { gte: first - 45 * 86400 }, limit: 100 };
  const charges = new Map<string, Stripe.Charge>();
  const real = new Map<string, number>();
  await Promise.all([
    permit(missing, 'Charges and Refunds', async () => {
      for await (const c of st.charges.list(since)) {
        if (c.status === 'failed') continue;
        charges.set(c.id, c);
        const pi = idOf(c.payment_intent);
        if (pi) charges.set(pi, c);
      }
    }),
    permit(missing, 'Balance', async () => {
      for await (const b of st.balanceTransactions.list(since)) real.set(b.id, b.fee / 100);
    })
  ]);
  for (const x of list) {
    const c = x.ids.map((id) => charges.get(id)).find(Boolean);
    const how: How = c?.payment_method_details?.type === 'sepa_debit' ? 'sepa' : 'card';
    const own = real.get(idOf(c?.balance_transaction) ?? '') ?? feeOf(how, x.paid);
    // Of an invoice with a returned debit's cost on it, the fee's part only.
    x.move.fee = cents((own + billingOf(how, x.paid)) * (x.move.amount / x.paid));
  }
}

// ---------------------------------------------------------------------------
// A month's payment to one instructor
// ---------------------------------------------------------------------------
// One payment or return of a student's, as the month's statement lists it.
export interface Item { at: number; got: number; fee: number }
export interface Line { id: string; name: string; got: number; fee?: number; items?: Item[] }
export interface Statement {
  month: string;           // paid on its 15th
  who: string;
  share: number;           // as it was that month
  lines: Line[];           // only who something was received from, or given back to
  got: number;
  fee?: number;            // Stripe's commissions, taken off before the share
  carry: number;           // what a month of more refunds than payments left to take off
  amount: number;          // to pay; negative: nothing, and it is taken off the next
}
export interface PaidStatement extends Statement { at: number; by: string }

// A student's own part of what their membership paid: a family's payment is
// split as its fees are, and its commission with it.
function partOf(p: Pupil['subs'][number], amount: number): number {
  const person = p.fam.people.find((x) => x.slot === p.slot);
  const total = p.fam.people.reduce((s, x) => s + (Number.isFinite(x.amount) ? x.amount : 0), 0);
  if (!person || !Number.isFinite(person.amount) || total <= 0) return 0;
  return cents(amount * (person.amount / total));
}
const add = <T,>(list: T[], of: (x: T) => number) => cents(list.reduce((s, x) => s + of(x), 0));

export function statement(g: Group, month: string, all: Move[], carry = 0, start = START): Statement {
  const lines = g.pupils.map((p): Line => {
    const items = p.subs.flatMap((own) => all.filter((v) => v.sub === own.sub.id && payMonth(v.at, start) === month)
      .map((v) => ({ at: v.at, got: partOf(own, v.amount), fee: partOf(own, v.fee ?? 0) })))
      .filter((i) => i.got !== 0 || i.fee !== 0).sort((a, b) => a.at - b.at);
    return { id: p.id, name: p.name, got: add(items, (i) => i.got), fee: add(items, (i) => i.fee), items };
  }).filter((l) => l.items!.length > 0);
  const got = add(lines, (l) => l.got);
  const fee = add(lines, (l) => l.fee ?? 0);
  return { month, who: g.who, share: SHARE, lines, got, fee, carry, amount: cents(cents((got - fee) * SHARE) + carry) };
}

// ---------------------------------------------------------------------------
// What is kept
// ---------------------------------------------------------------------------
async function read<T>(env: Env, key: string): Promise<T[]> {
  try { return JSON.parse((await env.KV.get(key)) ?? '[]') as T[]; } catch { return []; }
}
const is = (a: Pick<Statement, 'month' | 'who'>, b: Pick<Statement, 'month' | 'who'>) => a.month === b.month && same(a.who, b.who);
export const paidList = (env: Env) => read<PaidStatement>(env, PAID);

// What waits to be paid, as last worked out: for the menu's number.
export async function waiting(env: Env): Promise<number> {
  const [due, paid] = await Promise.all([read<Statement>(env, DUE), paidList(env)]);
  return due.filter((s) => s.amount > 0 && !paid.some((p) => is(p, s))).length;
}

// Is there anything to show at all? For the menu.
export async function shown(env: Env): Promise<boolean> {
  return hasPupils((await Reg.snapshot(env))?.rows ?? []) || (await paidList(env)).length > 0;
}

export interface View {
  groups: { who: string; pupils: Pupil[]; next: Statement }[];
  next: string;                    // the month being counted now
  due: Statement[];                // closed, not paid, something to pay
  closed: Statement[];             // every month closed, paid or not, for its statement
  paid: PaidStatement[];           // newest first
}

export interface Source { subs: Stripe.Subscription[]; moves: (ids: string[]) => Promise<Move[]>; start?: string }

export async function view(env: Env, src: Source, now = Date.now()): Promise<View | null> {
  const snap = await Reg.snapshot(env);
  const [paid, stored] = await Promise.all([paidList(env), read<Statement>(env, DUE)]);
  const rows = snap?.rows ?? [];
  if (!hasPupils(rows) && !stored.length && !paid.length) return null;
  const start = src.start ?? START;
  const gs = groups(rows, src.subs, await R.all(env), await Reg.links(env), now);
  const ids = [...new Set(gs.flatMap((g) => g.pupils.flatMap((p) => p.subs.map((s) => s.sub.id))))];
  const all = ids.length ? await src.moves(ids) : [];
  const closed = closedMonth(now, start);
  // The month just closed is worked out afresh until it is paid, so that a
  // student marked in the sheet on the 16th is still in it. Earlier ones stay
  // as they were left.
  const kept = stored.filter((s) => s.month !== closed);
  const carryInto = (who: string, month: string, from: Statement[]) =>
    Math.min(0, from.find((s) => s.month === shift(month, -1) && same(s.who, who) && !paid.some((p) => is(p, s)))?.amount ?? 0);
  const fresh = closed ? gs.map((g) => statement(g, closed, all, carryInto(g.who, closed, kept), start)) : [];
  const due = [...kept, ...fresh].filter((s) => s.month >= shift(closed ?? start, -KEEP));
  if (JSON.stringify(due) !== JSON.stringify(stored)) await env.KV.put(DUE, JSON.stringify(due));
  const next = payMonth(now, start);
  return {
    groups: gs.map((g) => ({ who: g.who, pupils: g.pupils, next: statement(g, next, all, carryInto(g.who, next, due), start) })),
    next,
    due: due.filter((s) => s.amount > 0 && !paid.some((p) => is(p, s))).sort((a, b) => a.month.localeCompare(b.month) || a.who.localeCompare(b.who, 'es')),
    paid: [...paid].sort((a, b) => b.month.localeCompare(a.month) || a.who.localeCompare(b.who, 'es')),
    // A paid month is read as it was paid.
    closed: [...paid, ...due.filter((s) => !paid.some((p) => is(p, s)))].sort((a, b) => b.month.localeCompare(a.month))
  };
}

// Pago enviado. `amount` is what the page showed: if it has changed since (a refund,
// a student moved in the sheet), nothing is marked and the page says so.
export async function pay(env: Env, v: View, month: string, who: string, amount: string, by: string, now = Date.now()): Promise<'paid' | 'changed' | 'gone'> {
  const s = v.due.find((x) => is(x, { month, who }));
  if (!s) return 'gone';
  if (s.amount.toFixed(2) !== amount) return 'changed';
  const list = await paidList(env);
  if (list.some((p) => is(p, s))) return 'gone';
  list.push({ ...s, at: now, by });
  await env.KV.put(PAID, JSON.stringify(list.filter((p) => p.month >= shift(month, -KEEP))));
  return 'paid';
}

// Deshacer: the month waits to be paid again, with the amount it was paid at
// if it is no longer the last one closed.
export async function unpay(env: Env, month: string, who: string): Promise<'unpaid' | 'gone'> {
  const list = await paidList(env);
  const s = list.find((p) => is(p, { month, who }));
  if (!s) return 'gone';
  const { at: _at, by: _by, ...back } = s;
  const due = await read<Statement>(env, DUE);
  await env.KV.put(DUE, JSON.stringify([...due.filter((x) => !is(x, s)), back]));
  await env.KV.put(PAID, JSON.stringify(list.filter((p) => p !== s)));
  return 'unpaid';
}

// The daily job, from the 15th: works the month out before anybody opens the
// panel, so that the menu's number is there and a month nobody looked at is
// not forgotten.
export async function daily(env: Env, st: Stripe, now: number) {
  if (!closedMonth(now)) return;
  try {
    const snap = await Reg.snapshot(env);
    if (!hasPupils(snap?.rows ?? [])) return;
    const subs: Stripe.Subscription[] = [];
    for await (const s of st.subscriptions.list({ status: 'all', limit: 100, expand: ['data.customer', 'data.latest_invoice'] })) if (s.metadata?.signup_id) subs.push(s);
    const v = await view(env, { subs, moves: (ids) => moves(st, ids) }, now);
    log({ job: 'instructors', outcome: 'ok', due: v?.due.length ?? 0 });
    if (v?.due.length) await remind(env, v.due, now);
  } catch (e) {
    log({ job: 'instructors', outcome: 'error', error: (e as Error).message?.slice(0, 200) });
  }
}

// The email of the 15th: one a month, with each amount and the way to the
// panel. The button that says it was paid is there, not in the email: it
// writes the amount down, and has to be pressed on what the page shows today.
async function remind(env: Env, due: Statement[], now: number) {
  const key = `ins:mail:${closedMonth(now)}`;
  if (await env.KV.get(key)) return;
  const total = cents(due.reduce((s, d) => s + d.amount, 0));
  await admin(env, due.length === 1 ? 'Día 15: un pago a un instructor por hacer' : `Día 15: ${due.length} pagos a instructores por hacer`, 'Instructores', [
    B.h('Hoy toca pagar a los instructores'),
    B.p(`Haz ${due.length === 1 ? 'la transferencia' : `las transferencias (en total, <b>${money(total, 'es')}</b>)`} desde el banco. Después entra en el panel y pulsa <b>Pago enviado</b>.`),
    todo(due.map((d) => ({ title: `${d.who}: ${money(d.amount, 'es')}`, sub: `Pago del ${date(Date.parse(`${d.month}-${PAY_DAY}T12:00:00Z`), 'es')}`,
      action: { label: 'Abrir el panel', href: `${env.API_ORIGIN}/panel/instructores` } }))),
    B.small('En el panel está el extracto de cada uno, con todos los pagos. Mientras no pulses Pago enviado, sigue saliendo en Pendiente.')
  ], 'instructors');
  await env.KV.put(key, '1', { expirationTtl: 400 * 86400 });
}

// What a student is doing, when nothing was received from them: so that a
// name with no amount beside it is explained, not wondered about.
export function why(p: Pupil, day: (iso: string) => string): string {
  if (p.exempt) return 'exento: no paga cuota';
  if (p.state === 'pausado') return 'cuota en pausa';
  if (p.state === 'baja') return 'baja';
  const now = p.subs.find((s) => isCurrent(s.sub));
  if (now?.fam.status === 'failed' || now?.fam.cashDue) return 'cuota por cobrar';
  if (now) return 'sin cobros en estas fechas';
  return p.until ? `cuota antigua, pagada hasta el ${day(p.until)}: no cuenta` : 'sin cuota en el sistema nuevo';
}
