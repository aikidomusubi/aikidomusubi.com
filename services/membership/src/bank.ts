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
// The forecast is arithmetic, not a guess about people: the memberships there
// are today, each charged again on its own dates, stopping where one is ending.
import type Stripe from 'stripe';
import { CATALOG, madrid } from './data.ts';
import { log } from './http.ts';
import { Pricing } from './pricing.ts';
import { permit } from './stripe.ts';
import { shift, statement, type Move, type PaidStatement, type View as InsView } from './instructors.ts';
import type { Family } from './panel/model.ts';

export const BANK_DAY = 10;
// The month the new system opened. What went through Stripe before it was not
// a membership fee: its payouts are listed, its money is in no month's sums.
export const SINCE = '2026-12';
export const AHEAD = 6;            // months of forecast after this one
const BACK = 11;                   // months of history before this one
const DETAIL = 12;                 // payouts whose content is read

const cents = (n: number) => Math.round(n * 100) / 100;
export const monthOf = (ms: number) => { const d = madrid(ms); return `${d.y}-${String(d.m).padStart(2, '0')}`; };
const later = (a: string, b: string) => (a > b ? a : b);

// One line of Stripe's balance, in euros.
export interface Tx { at: number; type: string; amount: number; fee: number; net: number; ready: number; pending: boolean }
export interface Sums { count: number; charged: number; returned: number; fees: number; other: number }
export interface Payout { id: string; at: number; made: number; amount: number; status: string; sums: Sums | null }
export interface Raw {
  tx: Tx[];
  payouts: Payout[];               // newest first
  available: number | null;        // in Stripe now, ready to be sent; null: not allowed to read it
  cash: { at: number; amount: number }[];   // paid by hand; negative: handed back
  missing: string[];               // permissions the Stripe key lacks
}

const CHARGE = ['charge', 'payment'];
const RETURN = ['refund', 'payment_refund', 'payment_failure_refund', 'payment_reversal', 'refund_failure'];
const FEE = ['stripe_fee', 'tax_fee', 'network_cost'];
const isPayout = (t: string) => t.startsWith('payout');

export function sums(list: Tx[]): Sums {
  const s: Sums = { count: 0, charged: 0, returned: 0, fees: 0, other: 0 };
  for (const t of list) {
    if (isPayout(t.type)) continue;
    if (CHARGE.includes(t.type)) { s.count++; s.charged += t.amount; }
    else if (RETURN.includes(t.type)) s.returned += t.amount;
    else if (FEE.includes(t.type)) s.fees -= t.amount;
    else s.other += t.amount;
    s.fees += t.fee;
  }
  return { count: s.count, charged: cents(s.charged), returned: cents(s.returned), fees: cents(s.fees), other: cents(s.other) };
}

const tx = (b: Stripe.BalanceTransaction): Tx => ({
  at: b.created * 1000, type: b.type, amount: b.amount / 100, fee: b.fee / 100, net: b.net / 100,
  ready: b.available_on * 1000, pending: b.status === 'pending'
});

export const firstMonth = (now: number, since = SINCE) => later(since, shift(monthOf(now), -BACK));

export async function read(st: Stripe, now: number): Promise<Raw> {
  const missing: string[] = [];
  // A day early: the month begins in Madrid, not in UTC.
  const from = Math.floor(Date.parse(`${firstMonth(now)}-01T00:00:00Z`) / 1000) - 86400;
  const [list, available, payouts, cash] = await Promise.all([
    permit(missing, 'Balance', async () => {
      const out: Tx[] = [];
      for await (const b of st.balanceTransactions.list({ created: { gte: from }, limit: 100 })) if (b.currency === 'eur') out.push(tx(b));
      return out;
    }),
    permit(missing, 'Balance', async () => cents((await st.balance.retrieve()).available.filter((b) => b.currency === 'eur').reduce((s, b) => s + b.amount, 0) / 100)),
    permit(missing, 'Payouts', async () => {
      const out: Stripe.Payout[] = [];
      for await (const p of st.payouts.list({ limit: 100 })) out.push(p);
      out.sort((a, b) => b.arrival_date - a.arrival_date);
      // Stripe can say what is in a payout only when it made it itself, on its
      // date. One sent by hand is an amount and nothing more.
      const read = out.filter((p) => p.automatic).slice(0, DETAIL);
      const inside = new Map(await Promise.all(read.map(async (p) => {
        const s = await permit(missing, 'Balance', async () => {
          const l: Tx[] = [];
          for await (const b of st.balanceTransactions.list({ payout: p.id, limit: 100 })) l.push(tx(b));
          return sums(l);
        });
        return [p.id, s] as const;
      })));
      return out.map((p): Payout => ({ id: p.id, at: p.arrival_date * 1000, made: p.created * 1000, amount: p.amount / 100, status: p.status, sums: inside.get(p.id) ?? null }));
    }),
    (async () => {
      const out: Raw['cash'] = [];
      const paid = async () => {
        for await (const i of st.invoices.list({ status: 'paid', created: { gte: from - 60 * 86400 }, limit: 100 })) {
          if (i.metadata?.cash === 'true' && i.amount_paid > 0) out.push({ at: (i.status_transitions?.paid_at ?? i.created) * 1000, amount: i.amount_paid / 100 });
        }
      };
      const back = async () => {
        for await (const n of st.creditNotes.list({ created: { gte: from }, limit: 100 })) {
          if (n.status !== 'void' && n.out_of_band_amount) out.push({ at: n.created * 1000, amount: -n.out_of_band_amount / 100 });
        }
      };
      await Promise.all([paid(), back()]);
      return out;
    })(),
    // Asked for here only so that this page can say when the instructors' sums
    // cannot see a direct debit the bank took back.
    permit(missing, 'Disputes', () => st.disputes.list({ limit: 1 }))
  ]);
  if (missing.length) log({ job: 'bank', outcome: 'missing_permission', missing: missing.join(',') });
  return { tx: list ?? [], payouts: payouts ?? [], available, cash, missing };
}

// ---------------------------------------------------------------------------
// The next payout
// ---------------------------------------------------------------------------
export interface Next { at: number; sure: number | null; coming: number }

export function payoutDay(now: number, payouts: Payout[] = []): number {
  const d = madrid(now);
  const done = d.d === BANK_DAY && payouts.some((p) => now - p.made < 86400000);
  return Date.UTC(d.y, d.m - 1 + (d.d > BANK_DAY || done ? 1 : 0), BANK_DAY, 12);
}

// `sure`: already in Stripe and free by that day. `coming`: fees charged
// before it, which arrive with it if the bank confirms them in time.
export function next(raw: Raw, plan: Planned[], now: number): Next {
  const at = payoutDay(now, raw.payouts);
  const sure = raw.available == null ? null
    : cents(raw.available + raw.tx.filter((t) => t.pending && t.ready <= at).reduce((s, t) => s + t.net, 0));
  return { at, sure, coming: cents(plan.filter((p) => !p.cash && p.at < at).reduce((s, p) => s + p.amount, 0)) };
}

// ---------------------------------------------------------------------------
// The forecast
// ---------------------------------------------------------------------------
export interface Planned extends Move { cash: boolean }

export function forecast(fams: Family[], now: number, ahead = AHEAD): Planned[] {
  const last = shift(monthOf(now), ahead);
  const out: Planned[] = [];
  for (const f of fams) {
    if (f.ended) continue;
    // What a cash family owes today is expected now.
    if (f.cashDue) out.push({ sub: f.id, at: now, amount: f.cashDue.amount, cash: true });
    const step = CATALOG.periods[f.period]?.months ?? 1;
    for (let k = 0; k <= ahead + 1; k++) {
      const at = Pricing.addMonths(f.next, k * step);
      if (monthOf(at) > last || (f.endsAt != null && at >= f.endsAt)) break;
      if (at > now) out.push({ sub: f.id, at, amount: f.total, cash: f.cash });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Month by month
// ---------------------------------------------------------------------------
export interface Money { bank: number; cash: number; returned: number; fees: number; ins: number; left: number }
export interface Month {
  month: string;
  real: Money | null;              // null in a month that has not begun
  plan: Money | null;              // null in a month that is over
  payout: number;                  // what reached the bank in it
}
export interface Overview { months: Month[]; now: string; next: Next; rate: number | null; plan: Planned[]; payouts: Payout[]; missing: string[]; year: { y: number; total: number } }

const left = (m: Omit<Money, 'left'>): Money => ({ ...m, left: cents(m.bank + m.cash + m.returned - m.fees - m.ins) });
const sent = (p: Payout) => p.status !== 'failed' && p.status !== 'canceled';

export function overview(raw: Raw, fams: Family[], ins: InsView | null, paid: PaidStatement[], now: number, since = SINCE): Overview {
  const cur = monthOf(now);
  const plan = forecast(fams, now);
  const all = sums(raw.tx.filter((t) => monthOf(t.at) >= since));
  // Stripe's share, as it has really been. With fewer than five charges it
  // would be a number made of nothing, so there is none.
  const rate = all.count >= 5 && all.charged > 0 ? all.fees / all.charged : null;
  const total = (l: { amount: number }[]) => cents(l.reduce((s, x) => s + x.amount, 0));
  const months: Month[] = [];
  for (let m = firstMonth(now, since); m <= shift(cur, AHEAD); m = shift(m, 1)) {
    const s = sums(raw.tx.filter((t) => monthOf(t.at) === m));
    const cash = raw.cash.filter((c) => monthOf(c.at) === m);
    const real = m > cur ? null : left({
      bank: cents(s.charged + s.other), cash: total(cash.filter((c) => c.amount > 0)),
      returned: cents(s.returned + total(cash.filter((c) => c.amount < 0))), fees: s.fees,
      ins: total(paid.filter((p) => p.month === m))
    });
    const mine = plan.filter((p) => monthOf(p.at) === m);
    const bank = total(mine.filter((p) => !p.cash));
    const planned = m < cur ? null : left({
      bank, cash: total(mine.filter((p) => p.cash)), returned: 0, fees: cents(bank * (rate ?? 0)), ins: owed(ins, plan, m, cur)
    });
    months.push({ month: m, real, plan: planned, payout: total(raw.payouts.filter((p) => sent(p) && monthOf(p.at) === m)) });
  }
  const y = madrid(now).y;
  return { months, now: cur, next: next(raw, plan, now), rate, plan, payouts: raw.payouts, missing: raw.missing,
    year: { y, total: total(raw.payouts.filter((p) => sent(p) && madrid(p.at).y === y)) } };
}

// What the instructors will be paid in a month: what is already owed, and
// their part of what their students are due to pay.
function owed(ins: InsView | null, plan: Planned[], month: string, cur: string): number {
  if (!ins) return 0;
  const due = month === cur ? ins.due.reduce((s, d) => s + d.amount, 0) : 0;
  if (month < ins.next) return cents(due);
  return cents(due + ins.groups.reduce((s, g) => {
    const more = statement(g, month, plan).amount;
    return s + Math.max(0, more + (month === ins.next ? g.next.amount : 0));
  }, 0));
}
