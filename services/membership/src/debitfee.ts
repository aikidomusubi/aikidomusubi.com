// A direct debit the bank would not pay, and who pays what that costs
// (26 December 2026; the terms, section 5).
//
// Stripe charges us 3,50 € for each debit that fails. The first in twelve
// months is always the dojo's. From the second, the treasurer chooses, in the
// panel or the app: add it to the family's next payment, or let the dojo pay.
// Never by itself, once for each failure, and never more than Stripe took.
//
// Added, it is a pending invoice item of the membership: Stripe puts it in the
// next invoice as a line of its own, and until then it can be taken away. The
// line carries our metadata, which is how every sum about FEES leaves it out
// (refunds, the instructors' part): it is money spent coming back, not a fee.
//
// What has failed is kept in the subscription's metadata, one entry per
// invoice: Stripe retries the same one, and a retry is not a second failure.
//
//   debit_fails   "in_1Abc:2027-01-12:c:0:350,in_1Def:..." oldest first
//                 invoice : day : "" undecided, c charged, w the dojo's :
//                 times undone : cents charged
//   debit_from    for who joined under older terms: the day these apply to
//                 them, written when their notice is sent (npm run terms-notice)
import type Stripe from 'stripe';
import { FEES, isoDay } from './data.ts';
import { log } from './http.ts';
import { Pricing } from './pricing.ts';

export const RULE = FEES.returned_debit as { amount: number; free: number; months: number; terms: string };
const KEEP = 10;                                       // entries: a metadata value holds 500 characters

export interface Fail { invoice: string; day: string; mark: '' | 'c' | 'w'; undone: number; cents: number }
export const fails = (meta: Stripe.Metadata): Fail[] => (meta.debit_fails ?? '').split(',').filter(Boolean).map((x) => {
  const [invoice, day, mark, undone, cents] = x.split(':');
  return { invoice, day, mark: (mark === 'c' || mark === 'w' ? mark : '') as Fail['mark'], undone: Number(undone) || 0, cents: Number(cents) || 0 };
});
const encode = (l: Fail[]) => l.slice(-KEEP).map((f) => [f.invoice, f.day, f.mark, f.undone, f.cents || ''].join(':')).join(',');

// "2027-01.10" is newer than "2027-01.9".
const newer = (a: string, b: string) => {
  const x = a.split(/[-.]/).map(Number), y = b.split(/[-.]/).map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return true;
};
export const agreed = (meta: Stripe.Metadata, day: string) =>
  Boolean(meta.terms_version && newer(meta.terms_version, RULE.terms)) || Boolean(meta.debit_from && day >= meta.debit_from);

// How many had failed in the twelve months up to a failure, itself included.
const count = (l: Fail[], f: Fail) => {
  const from = isoDay(Pricing.addMonths(Date.parse(f.day + 'T12:00:00Z'), -RULE.months));
  return l.filter((x) => x.day > from && x.day <= f.day).length;
};

const latest = (sub: Stripe.Subscription) => (typeof sub.latest_invoice === 'string' ? sub.latest_invoice : sub.latest_invoice?.id ?? null);
const leaving = (sub: Stripe.Subscription) => sub.status === 'canceled' || Boolean(sub.cancel_at_period_end || sub.cancel_at);

// free: the dojo pays it, by the rule. ask: waiting for the treasurer. added
// and waived: decided, and it can still be undone.
export type DebitState = 'free' | 'ask' | 'added' | 'waived';
export interface Debit { invoice: string; at: number; n: number; fee: number; state: DebitState }

// Only while the invoice that failed is still the newest: the next one closes
// the matter. What nobody has decided by then is the dojo's.
export function debit(sub: Stripe.Subscription): Debit | null {
  const l = fails(sub.metadata ?? {}), f = l.at(-1);
  if (!f || f.invoice !== latest(sub) || sub.status === 'canceled') return null;
  const n = count(l, f);
  const state: DebitState = f.mark === 'c' ? 'added' : f.mark === 'w' ? 'waived'
    : n > RULE.free && agreed(sub.metadata, f.day) && !leaving(sub) ? 'ask' : 'free';
  return { invoice: f.invoice, at: Date.parse(f.day + 'T12:00:00Z'), n, fee: f.mark === 'c' ? f.cents / 100 : RULE.amount, state };
}
// What the next payment carries on top of the fee.
export const pendingFee = (sub: Stripe.Subscription) => { const d = debit(sub); return d?.state === 'added' ? d.fee : 0; };

const save = async (st: Stripe, sub: Stripe.Subscription, l: Fail[]) => {
  const debit_fails = encode(l);
  await st.subscriptions.update(sub.id, { metadata: { debit_fails } });
  sub.metadata = { ...sub.metadata, debit_fails };
};

// The webhook's: written down once per invoice, however often Stripe retries it.
export async function note(st: Stripe, sub: Stripe.Subscription, invoice: string, now = Date.now()): Promise<{ n: number; agreed: boolean; again: boolean }> {
  const l = fails(sub.metadata), day = isoDay(now);
  let f = l.find((x) => x.invoice === invoice);
  const again = Boolean(f);
  if (!f) { f = { invoice, day, mark: '', undone: 0, cents: 0 }; l.push(f); await save(st, sub, l); }
  return { n: count(l, f), agreed: agreed(sub.metadata, f.day), again };
}

// What Stripe took for it: the debit's own fee and the failure's. Its own
// retries cost nothing. When it cannot be read, the published price.
export async function cost(st: Stripe, invoice: string): Promise<number> {
  try {
    const pays = await st.invoicePayments.list({ invoice, limit: 10 });
    let cents = 0, seen = 0;
    for (const p of pays.data) {
      const pi = p.payment.payment_intent, id = typeof pi === 'string' ? pi : pi?.id;
      if (!id) continue;
      const list = await st.charges.list({ payment_intent: id, limit: 10, expand: ['data.balance_transaction', 'data.failure_balance_transaction'] });
      for (const c of list.data) {
        if (c.payment_method_details?.type !== 'sepa_debit' || !c.failure_balance_transaction) continue;
        for (const b of [c.balance_transaction, c.failure_balance_transaction]) if (b && typeof b !== 'string') { cents += b.fee; seen++; }
      }
    }
    if (seen) return Math.min(cents / 100, RULE.amount);
  } catch (e) { log({ job: 'debit', outcome: 'cost_unread', error: (e as Error).message?.slice(0, 200) }); }
  return RULE.amount;
}

const customer = (sub: Stripe.Subscription) => (typeof sub.customer === 'string' ? sub.customer : sub.customer.id);
async function items(st: Stripe, sub: Stripe.Subscription, invoice?: string) {
  const l = await st.invoiceItems.list({ customer: customer(sub), pending: true, limit: 100 });
  return l.data.filter((i) => i.metadata?.returned_debit && i.metadata.membership === sub.id && (!invoice || i.metadata.returned_debit === invoice));
}

const last = (sub: Stripe.Subscription, want: DebitState[]) => {
  const d = debit(sub);
  if (!d || !want.includes(d.state)) throw new Error('nothing to decide about a returned debit');
  const l = fails(sub.metadata);
  return { d, l, f: l.at(-1)! };
};

export async function charge(st: Stripe, sub: Stripe.Subscription, text: string): Promise<number> {
  const { l, f } = last(sub, ['ask']);
  const fee = await cost(st, f.invoice);
  if (fee <= 0) throw new Error('Stripe took nothing for this debit');
  f.cents = Math.round(fee * 100);
  if (!(await items(st, sub, f.invoice)).length) {
    // The key changes once it has been undone, or Stripe would answer with the one deleted.
    await st.invoiceItems.create({ customer: customer(sub), subscription: sub.id, amount: f.cents, currency: 'eur', description: text,
      metadata: { returned_debit: f.invoice, membership: sub.id } }, { idempotencyKey: `debit-${f.invoice}-${f.undone}` });
  }
  f.mark = 'c';
  await save(st, sub, l);
  return fee;
}

export async function waive(st: Stripe, sub: Stripe.Subscription) {
  const { l, f } = last(sub, ['ask']);
  f.mark = 'w';
  await save(st, sub, l);
}

// Back to undecided. Returns what had been added, so that the family is told.
export async function undo(st: Stripe, sub: Stripe.Subscription): Promise<number> {
  const { d, l, f } = last(sub, ['added', 'waived']);
  if (d.state === 'added') {
    const mine = await items(st, sub, f.invoice);
    if (!mine.length) throw new Error('already in an invoice');
    for (const i of mine) await st.invoiceItems.del(i.id);
  }
  Object.assign(f, { mark: '', undone: f.undone + 1, cents: 0 });
  await save(st, sub, l);
  return d.state === 'added' ? d.fee : 0;
}

// Somebody who leaves has no next payment, so there is none to add it to:
// Stripe would otherwise send one last invoice for it alone.
export async function drop(st: Stripe, sub: Stripe.Subscription) {
  const l = fails(sub.metadata ?? {}), f = l.at(-1);
  if (f?.mark !== 'c') return;
  const mine = await items(st, sub, f.invoice);
  for (const i of mine) await st.invoiceItems.del(i.id);
  if (mine.length && sub.status !== 'canceled') { f.mark = 'w'; f.cents = 0; await save(st, sub, l); }
}

// ---------------------------------------------------------------------------
// Telling it from the fee, in an invoice
// ---------------------------------------------------------------------------
type Lines = Pick<Stripe.Invoice, 'lines'>;
const isExtra = (l: Stripe.InvoiceLineItem) => Boolean(l.metadata?.returned_debit);
export const extraIn = (i: Lines) => (i.lines?.data ?? []).filter(isExtra).reduce((s, l) => s + l.amount, 0) / 100;
export const feeLines = (i: Lines) => (i.lines?.data ?? []).filter((l) => !isExtra(l));
// What was paid for the membership itself.
export const paidForFee = (i: Lines & Pick<Stripe.Invoice, 'amount_paid'>) => Math.max(0, Math.round(i.amount_paid - extraIn(i) * 100)) / 100;
