// What Stripe pays into the association's bank account, and what is expected
// (26 December 2026). The panel's Dinero page.
//
// Stripe sends the money of cards and direct debits to the bank on the 10th of
// every month (Settings → Payouts, set by Juanma). Every payout is Stripe's own
// record, so nothing is written down here and nobody has to mark anything: the
// page is read from Stripe each time it is opened.
//
// Two different months must not be mixed up. A fee is COLLECTED the day it is
// paid (the month rows, the chart); it REACHES THE BANK in the payout of a
// 10th, and a direct debit from the 5th is often still on its way that day and
// goes in the next one. Cash never goes through Stripe's payouts.
//
// A payout takes only what is FREE in Stripe when it is made: a card payment is
// free three working days later, a direct debit six or more. A debit of the 5th
// is therefore never in the payout of the 10th. And Stripe keeps a minimum
// (10 € today, Settings → Payouts) that never leaves.
//
// The forecast is arithmetic, not a guess about people: the memberships there
// are today, each charged again on its own dates, stopping where one is ending.
import type Stripe from 'stripe';
import { CATALOG, madrid } from './data.ts';
import { log } from './http.ts';
import { Pricing } from './pricing.ts';
import { billingOf, feeOf, FEE_KINDS, type FeeKind, type How } from './fees.ts';
import { permit } from './stripe.ts';
import { extraIn } from './debitfee.ts';
import { shift, statement, type Move, type PaidStatement, type View as InsView } from './instructors.ts';
import type { Family } from './panel/model.ts';

export const BANK_DAY = 10;
// The month the new system opened. What went through Stripe before it was not
// a membership fee: its payouts are listed, its money is in no month's sums.
export const SINCE = '2026-12';
export const AHEAD = 6;            // months of forecast after this one
const BACK = 11;                   // months of history before this one
const DETAIL = 12;                 // payouts whose content is read
const WHOLE = 1500;                // how much history is read to check the balance

const cents = (n: number) => Math.round(n * 100) / 100;
export const monthOf = (ms: number) => { const d = madrid(ms); return `${d.y}-${String(d.m).padStart(2, '0')}`; };
const later = (a: string, b: string) => (a > b ? a : b);

// One line of Stripe's balance, in euros.
export interface Tx {
  id: string; at: number; type: string; cat: string; amount: number; fee: number; net: number; ready: number; pending: boolean;
  how: How | null;                 // null: not a payment
  customer: string | null; name: string; text: string;
}
export interface Sums { count: number; charged: number; returned: number; fees: number; other: number }
export interface Payout {
  id: string; at: number; made: number; amount: number; status: string; sums: Sums | null;
  auto: boolean; text: string;
  tx: string[];                    // what is in it, when Stripe says so
  gap: number | null;              // its content less its amount: 0, or something is wrong
}
// How Stripe is set to pay out. `known`: read from Stripe, not assumed.
export interface Rule { days: number[]; keep: number; known: boolean }
export const RULE: Rule = { days: [BANK_DAY], keep: 10, known: false };
export interface Raw {
  tx: Tx[];
  payouts: Payout[];               // newest first
  available: number | null;        // in Stripe now, ready to be sent; null: not allowed to read it
  pending: number;                 // in Stripe, not free yet
  whole: boolean;                  // `tx` reaches back to the first movement there was
  rule: Rule;
  billed: { at: number; amount: number; extra?: number }[];   // invoices paid by card or direct debit
  cash: { at: number; amount: number; customer?: string | null; extra?: number }[];   // paid by hand; negative: handed back
  missing: string[];               // permissions the Stripe key lacks
}

const CHARGE = ['charge', 'payment'];
const RETURN = ['refund', 'payment_refund', 'payment_failure_refund', 'payment_reversal', 'refund_failure'];
const FEE = ['stripe_fee', 'tax_fee', 'network_cost'];
const isPayout = (t: string) => ['payout', 'payout_cancel', 'payout_failure'].includes(t);

export type Kind = 'charge' | 'return' | 'fee' | 'payout' | 'hold' | 'other';
// `hold`: the minimum Stripe keeps back in a payout, or lets go in the next.
// It is our money either way, so it is in no sum.
export const kindOf = (t: Pick<Tx, 'type' | 'cat'>): Kind =>
  isPayout(t.type) ? 'payout' : t.type.startsWith('payout_minimum') ? 'hold' : CHARGE.includes(t.type) ? 'charge' : RETURN.includes(t.type) || t.cat.startsWith('dispute') ? 'return' : FEE.includes(t.type) ? 'fee' : 'other';

export function sums(list: Tx[]): Sums {
  const s: Sums = { count: 0, charged: 0, returned: 0, fees: 0, other: 0 };
  for (const t of list) {
    const k = kindOf(t);
    s.fees += t.fee;
    if (k === 'charge') { s.count++; s.charged += t.amount; }
    else if (k === 'return') s.returned += t.amount;
    else if (k === 'fee') s.fees -= t.amount;
    else if (k === 'other') s.other += t.amount;
  }
  return { count: s.count, charged: cents(s.charged), returned: cents(s.returned), fees: cents(s.fees), other: cents(s.other) };
}

// What each fee was for: how many, on how much, and what it came to.
export interface Fee { n: number; base: number; fee: number }
export type Fees = Record<FeeKind, Fee>;
const noFees = () => Object.fromEntries(FEE_KINDS.map((k) => [k, { n: 0, base: 0, fee: 0 }])) as Fees;
export function feeKind(t: Tx): FeeKind {
  const k = kindOf(t);
  if (k === 'charge') return t.how === 'card' || t.how === 'sepa' ? t.how : 'other';
  if (k === 'return') return 'problem';
  if (k === 'payout') return 'payout';
  if (/terminal|tap (on|to)/i.test(t.text)) return 'terminal';
  return /billing|invoicing/i.test(t.text) ? 'billing' : 'rest';
}
export const feeIn = (t: Tx) => cents(t.fee - (kindOf(t) === 'fee' ? t.amount : 0));
export function feesOf(list: Tx[]): Fees {
  const out = noFees();
  for (const t of list) {
    const fee = feeIn(t), kind = kindOf(t);
    // A refund or a payout that cost nothing is not a fee of nothing.
    if (!fee && kind !== 'charge') continue;
    const f = out[feeKind(t)];
    f.n++; f.fee = cents(f.fee + fee);
    if (kind === 'charge') f.base = cents(f.base + t.amount);
  }
  return out;
}
export const feeTotal = (f: Fees) => cents(FEE_KINDS.reduce((s, k) => s + f[k].fee, 0));

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === 'string' ? x : x?.id ?? null);
const CARDS = ['card', 'card_present', 'link'];
type Charges = Map<string, Stripe.Charge>;
function tx(b: Stripe.BalanceTransaction, charges: Charges = new Map()): Tx {
  // The payment itself, when the key may read it. Without it, Stripe's two
  // names for a payment still tell them apart: a card is a `charge`; what is
  // not is a `payment`, and a direct debit is the one that costs 0,35 €.
  const charge = charges.get(idOf(b.source) ?? '');
  const way = charge?.payment_method_details?.type;
  const how: How | null = !CHARGE.includes(b.type) ? null
    : way ? (CARDS.includes(way) ? 'card' : way === 'sepa_debit' ? 'sepa' : 'other')
      : b.type === 'charge' ? 'card' : b.fee === 35 ? 'sepa' : 'other';
  return {
    id: b.id, at: b.created * 1000, type: b.type, cat: b.reporting_category ?? '', amount: b.amount / 100, fee: b.fee / 100, net: b.net / 100,
    ready: b.available_on * 1000, pending: b.status === 'pending', how,
    customer: idOf(charge?.customer), name: charge?.billing_details?.name ?? '', text: b.description ?? ''
  };
}

// Newest first. Everything the page's months need, and the older ones too
// while they are few: with all of them the balance can be checked.
async function ledger(st: Stripe, missing: string[], from: number): Promise<{ tx: Tx[]; whole: boolean } | null> {
  // Two lists, joined here. Asking for each line's source inside the first
  // needs leave to read every kind of thing a line can come from, and one that
  // is missing refuses it all: that was the warning of 26 December 2026, which
  // no single permission could settle. The payments on their own need only
  // "Charges and Refunds", which the key has for the refunds.
  const all = async <T extends { created: number }>(l: AsyncIterable<T>) => {
    const out: T[] = [];
    for await (const x of l) {
      if (x.created < from && out.length >= WHOLE) return { out, whole: false };
      out.push(x);
    }
    return { out, whole: true };
  };
  const [lines, paid] = await Promise.all([
    permit(missing, 'Balance', () => all(st.balanceTransactions.list({ limit: 100 }))),
    permit(missing, 'Charges and Refunds', () => all(st.charges.list({ limit: 100 })))
  ]);
  if (!lines) return null;
  const charges: Charges = new Map((paid?.out ?? []).map((c) => [c.id, c]));
  return { tx: lines.out.filter((b) => b.currency === 'eur').map((b) => tx(b, charges)), whole: lines.whole };
}

// The days it pays out and what it always keeps. Not worth a warning when the
// key may not read it: the page then says that it assumes them.
async function rule(st: Stripe): Promise<Rule> {
  try {
    const p = (await st.balanceSettings.retrieve()).payments?.payouts;
    const s = p?.schedule;
    if (!s || s.interval !== 'monthly' || !s.monthly_payout_days?.length) return RULE;
    return { days: [...s.monthly_payout_days].sort((a, b) => a - b), keep: (p?.minimum_balance_by_currency?.eur ?? 0) / 100, known: true };
  } catch (e) {
    log({ job: 'bank', outcome: 'rule_unread', error: (e as Error).message?.slice(0, 200) });
    return RULE;
  }
}

export const firstMonth = (now: number, since = SINCE) => later(since, shift(monthOf(now), -BACK));

export async function read(st: Stripe, now: number): Promise<Raw> {
  const missing: string[] = [];
  // A day early: the month begins in Madrid, not in UTC.
  const from = Math.floor(Date.parse(`${firstMonth(now)}-01T00:00:00Z`) / 1000) - 86400;
  const eur = (l: { currency: string; amount: number }[] | undefined) => cents((l ?? []).filter((b) => b.currency === 'eur').reduce((s, b) => s + b.amount, 0) / 100);
  const [list, balance, payouts, invoices, set] = await Promise.all([
    ledger(st, missing, from),
    permit(missing, 'Balance', async () => { const b = await st.balance.retrieve(); return { available: eur(b.available), pending: eur(b.pending) }; }),
    permit(missing, 'Payouts', async () => {
      const out: Stripe.Payout[] = [];
      for await (const p of st.payouts.list({ limit: 100 })) out.push(p);
      out.sort((a, b) => b.arrival_date - a.arrival_date);
      // Stripe can say what is in a payout only when it made it itself, on its
      // date. One sent by hand is an amount and nothing more.
      const read = out.filter((p) => p.automatic).slice(0, DETAIL);
      const inside = new Map(await Promise.all(read.map(async (p) => {
        const l = await permit(missing, 'Balance', async () => {
          const l: Tx[] = [];
          for await (const b of st.balanceTransactions.list({ payout: p.id, limit: 100 })) if (!isPayout(b.type)) l.push(tx(b));
          return l;
        });
        return [p.id, l] as const;
      })));
      return out.map((p): Payout => {
        const l = inside.get(p.id) ?? null;
        return { id: p.id, at: p.arrival_date * 1000, made: p.created * 1000, amount: p.amount / 100, status: p.status, sums: l && sums(l),
          auto: Boolean(p.automatic), text: p.description ?? '', tx: (l ?? []).map((t) => t.id), gap: l && cents(l.reduce((s, t) => s + t.net, 0) - p.amount / 100) };
      });
    }),
    (async () => {
      const out: Raw['cash'] = [], billed: Raw['cash'] = [];
      const paid = async () => {
        for await (const i of st.invoices.list({ status: 'paid', created: { gte: from - 60 * 86400 }, limit: 100 })) {
          if (i.amount_paid > 0) (i.metadata?.cash === 'true' ? out : billed).push({ at: (i.status_transitions?.paid_at ?? i.created) * 1000, amount: i.amount_paid / 100, customer: idOf(i.customer), extra: extraIn(i) });
        }
      };
      const back = async () => {
        for await (const n of st.creditNotes.list({ created: { gte: from }, limit: 100 })) {
          if (n.status !== 'void' && n.out_of_band_amount) out.push({ at: n.created * 1000, amount: -n.out_of_band_amount / 100, customer: idOf(n.customer) });
        }
      };
      await Promise.all([paid(), back()]);
      return { cash: out, billed };
    })(),
    rule(st),
    // Asked for here only so that this page can say when the instructors' sums
    // cannot see a direct debit the bank took back.
    permit(missing, 'Disputes', () => st.disputes.list({ limit: 1 }))
  ]);
  if (missing.length) log({ job: 'bank', outcome: 'missing_permission', missing: missing.join(',') });
  return { tx: list?.tx ?? [], whole: Boolean(list?.whole), payouts: payouts ?? [], available: balance?.available ?? null, pending: balance?.pending ?? 0,
    rule: set, ...invoices, missing };
}

// ---------------------------------------------------------------------------
// When money is free, and when it is sent
// ---------------------------------------------------------------------------
const DAY = 86400000;
const noon = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 12);
function easter(y: number): number {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, n = Math.floor((a + 11 * h + 22 * l) / 451);
  const q = h + l - 7 * n + 114;
  return noon(y, Math.floor(q / 31), (q % 31) + 1);
}
// The days on which European banks move no money. It is what Stripe goes by:
// its real dates over Easter and Christmas 2026 fit it.
export function workday(ms: number): boolean {
  const d = new Date(ms), y = d.getUTCFullYear(), md = `${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
  if (d.getUTCDay() % 6 === 0 || ['1-1', '5-1', '12-25', '12-26'].includes(md)) return false;
  const from = Math.round((noon(y, d.getUTCMonth() + 1, d.getUTCDate()) - easter(y)) / DAY);
  return from !== -2 && from !== 1;
}
const onward = (ms: number) => { let t = ms; while (!workday(t)) t += DAY; return t; };
const WAIT: Record<How, number> = { card: 3, sepa: 6, other: 3, cash: 0 };
export function free(at: number, how: How): number {
  const d = madrid(at);
  let t = onward(noon(d.y, d.m, d.d));
  for (let n = 0; n < WAIT[how]; n++) t = onward(t + DAY);
  return t;
}

// The coming payout days, to the end of `last` (a month).
export function payoutDays(now: number, days: number[], payouts: Payout[], last: string): number[] {
  const d = madrid(now);
  const made = payouts.some((p) => p.auto && now - p.made < DAY);
  const out: number[] = [];
  for (let k = 0; k <= 24; k++) {
    const m = shift(monthOf(now), k);
    if (m > last) break;
    const [y, mo] = m.split('-').map(Number);
    const end = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    for (const day of days) {
      const x = Math.min(day, end);
      if (k > 0 || x > d.d || (x === d.d && !made)) out.push(noon(y, mo, x));
    }
  }
  return out;
}

export interface Coming {
  at: number;
  held: number;                    // of it, what is in Stripe already (net)
  card: number; sepa: number;      // still to be collected, before fees
  fees: number;                    // of what is still to be collected
  total: number;                   // what should be sent
}

// What each coming payout should carry. Each one takes all that is free that
// day and leaves the minimum behind.
export function coming(raw: Raw, plan: Planned[], days: number[]): Coming[] {
  let rest = plan.filter((p) => p.how !== 'cash').map((p) => ({ ...p, free: free(p.at, p.how) }));
  let held = raw.tx.filter((t) => t.pending);
  let base = raw.available ?? 0;
  return days.map((at) => {
    const day = at + DAY / 2;
    const now = held.filter((t) => t.ready <= day), then = rest.filter((p) => p.free <= day);
    held = held.filter((t) => t.ready > day); rest = rest.filter((p) => p.free > day);
    const have = cents(base + now.reduce((s, t) => s + t.net, 0));
    const of = (how: How[]) => cents(then.filter((p) => how.includes(p.how)).reduce((s, p) => s + p.amount, 0));
    const fees = cents(then.reduce((s, p) => s + feeOf(p.how, p.amount) + billingOf(p.how, p.amount), 0));
    const card = of(['card', 'other']), sepa = of(['sepa']);
    const all = cents(have + card + sepa - fees);
    const total = Math.max(0, cents(all - raw.rule.keep));
    base = cents(all - total);
    return { at, held: Math.min(total, Math.max(0, cents(have - raw.rule.keep))), card, sepa, fees, total };
  });
}

// ---------------------------------------------------------------------------
// The forecast
// ---------------------------------------------------------------------------
// `flying`: a direct debit already asked for, which the bank has not confirmed.
export interface Planned extends Move { how: How; flying?: boolean }
export const howOf = (f: Pick<Family, 'cash' | 'method'>): How => (f.cash ? 'cash' : /SEPA/.test(f.method ?? '') ? 'sepa' : 'card');

export function forecast(fams: Family[], now: number, ahead = AHEAD): Planned[] {
  const last = shift(monthOf(now), ahead);
  const out: Planned[] = [];
  for (const f of fams) {
    if (f.ended) continue;
    const how = howOf(f);
    // What a cash family owes today is expected now.
    if (f.cashDue) out.push({ sub: f.id, at: now, amount: f.cashDue.amount, how: 'cash' });
    const step = CATALOG.periods[f.period]?.months ?? 1;
    for (let k = 0; k <= ahead + 1; k++) {
      const at = Pricing.addMonths(f.next, k * step);
      if (monthOf(at) > last || (f.endsAt != null && at >= f.endsAt)) break;
      if (at > now) out.push({ sub: f.id, at, amount: f.total, how });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Does it agree with Stripe?
// ---------------------------------------------------------------------------
// `a` is what this page adds up, `b` what Stripe says on its own. Null in
// `ok`: it cannot be told, and `why` says so.
export interface Check { k: 'balance' | 'payouts' | 'fees'; a: number; b: number; ok: boolean | null }

export function checks(raw: Raw, since = SINCE): Check[] {
  if (raw.available == null) return [];
  const all = cents(raw.tx.reduce((s, t) => s + t.net, 0));
  const have = cents(raw.available + raw.pending);
  const read = raw.payouts.filter((p) => p.gap != null);
  const sent = cents(read.reduce((s, p) => s + p.amount, 0));
  const month = (l: { at: number }) => monthOf(l.at) >= since;
  const charged = sums(raw.tx.filter(month)).charged;
  const billed = cents(raw.billed.filter(month).reduce((s, i) => s + i.amount, 0));
  return [
    { k: 'balance', a: all, b: have, ok: raw.whole ? all === have : null },
    { k: 'payouts', a: cents(sent + read.reduce((s, p) => s + p.gap!, 0)), b: sent, ok: read.length ? read.every((p) => p.gap === 0) : null },
    // Money with no fee behind it (a seminar, say) is not an error; a fee paid
    // with no money behind it is.
    { k: 'fees', a: charged, b: billed, ok: charged >= billed }
  ];
}

// ---------------------------------------------------------------------------
// Month by month
// ---------------------------------------------------------------------------
export interface Money {
  bank: number;                    // card, direct debit and anything else through Stripe
  card: number; sepa: number; other: number;
  cash: number; returned: number; fees: number; ins: number; left: number;
  extra: number;                   // of all that, returned debits' cost paid back by the family
  by: Record<FeeKind, number>;     // the fees, by what they were for
}
export interface Month {
  month: string;
  real: Money | null;              // null in a month that has not begun
  plan: Money | null;              // null in a month that is over
  payout: number;                  // what reached the bank in it
  soon: number;                    // what is still to be sent in it
  payouts: Payout[];
}
export interface Overview {
  months: Month[]; now: string; coming: Coming[]; fees: Fees; plan: Planned[]; payouts: Payout[]; missing: string[]; rule: Rule;
  checks: Check[]; tx: Tx[]; cash: Raw['cash']; held: { available: number | null; pending: number };
  since: string; year: { y: number; total: number };
}

type Bare = Omit<Money, 'left' | 'bank'>;
const left = (m: Bare): Money => {
  const bank = cents(m.card + m.sepa + m.other);
  return { ...m, bank, left: cents(bank + m.cash + m.returned - m.fees - m.ins) };
};
const sent = (p: Payout) => p.status !== 'failed' && p.status !== 'canceled';
const feesBy = (f: Fees) => Object.fromEntries(FEE_KINDS.map((k) => [k, f[k].fee])) as Record<FeeKind, number>;

export function overview(raw: Raw, fams: Family[], ins: InsView | null, paid: PaidStatement[], now: number, since = SINCE, flying: Planned[] = []): Overview {
  const cur = monthOf(now);
  const last = shift(cur, AHEAD);
  const plan = [...flying, ...forecast(fams, now)];
  const total = (l: { amount: number }[]) => cents(l.reduce((s, x) => s + x.amount, 0));
  const soon = coming(raw, plan, payoutDays(now, raw.rule.days, raw.payouts, last));
  const months: Month[] = [];
  for (let m = firstMonth(now, since); m <= last; m = shift(m, 1)) {
    const list = raw.tx.filter((t) => monthOf(t.at) === m);
    const s = sums(list);
    const way = (how: How) => total(list.filter((t) => t.how === how));
    const cash = raw.cash.filter((c) => monthOf(c.at) === m);
    const real = m > cur ? null : left({
      card: way('card'), sepa: way('sepa'), other: cents(way('other') + s.other), cash: total(cash.filter((c) => c.amount > 0)),
      returned: cents(s.returned + total(cash.filter((c) => c.amount < 0))), fees: s.fees, by: feesBy(feesOf(list)),
      ins: total(paid.filter((p) => p.month === m)),
      extra: total([...raw.billed, ...raw.cash].filter((i) => i.extra && monthOf(i.at) === m).map((i) => ({ amount: i.extra! })))
    });
    // A debit on its way from last month is still to come in this one.
    const mine = plan.filter((p) => later(monthOf(p.at), cur) === m);
    const of = (how: How) => mine.filter((p) => p.how === how);
    const by = feesBy(noFees());
    for (const p of mine) if (p.how !== 'cash') { by[p.how] = cents(by[p.how] + feeOf(p.how, p.amount)); by.billing = cents(by.billing + billingOf(p.how, p.amount)); }
    const planned = m < cur ? null : left({
      card: total(of('card')), sepa: total(of('sepa')), other: total(of('other')), cash: total(of('cash')), returned: 0,
      fees: cents(FEE_KINDS.reduce((x, k) => x + by[k], 0)), by, ins: owed(ins, plan, m, cur), extra: 0
    });
    const outs = raw.payouts.filter((p) => sent(p) && monthOf(p.at) === m);
    months.push({ month: m, real, plan: planned, payout: total(outs), payouts: outs, soon: cents(soon.filter((c) => monthOf(c.at) === m).reduce((x, c) => x + c.total, 0)) });
  }
  const y = madrid(now).y;
  return { months, now: cur, coming: soon, fees: feesOf(raw.tx.filter((t) => monthOf(t.at) >= since)), plan, payouts: raw.payouts, missing: raw.missing, rule: raw.rule,
    checks: checks(raw, since), tx: raw.tx, cash: raw.cash, held: { available: raw.available, pending: raw.pending }, since,
    year: { y, total: total(raw.payouts.filter((p) => sent(p) && madrid(p.at).y === y)) } };
}

// What the instructors will be paid in a month: what is already owed, and
// their part of what their students are due to pay.
function owed(ins: InsView | null, plan: Planned[], month: string, cur: string): number {
  if (!ins) return 0;
  const due = month === cur ? ins.due.reduce((s, d) => s + d.amount, 0) : 0;
  if (month < ins.next) return cents(due);
  const net = plan.map((p) => ({ ...p, fee: cents(feeOf(p.how, p.amount) + billingOf(p.how, p.amount)) }));
  return cents(due + ins.groups.reduce((s, g) => {
    const more = statement(g, month, net).amount;
    return s + Math.max(0, more + (month === ins.next ? g.next.amount : 0));
  }, 0));
}
