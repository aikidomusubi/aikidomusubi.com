// Invented families for the panel, shown only by a local `wrangler dev` with
// no Stripe key (ENVIRONMENT=dev) and by the tests. The same households as the
// approved mockup, priced by the real engine so every amount is a true one.
import type Stripe from 'stripe';
import { CATALOG } from '../data.ts';
import { encodeMember, type Meta, type MetaMember } from '../meta.ts';
import { Pricing, type Cat, type PeriodId } from '../pricing.ts';
import { free, howOf, sums, type Raw, type Tx } from '../bank.ts';
import { billingOf, feeOf } from '../fees.ts';
import { family } from './model.ts';
import { keikogiGiven, leaveMath, monthlyFee, type Leave } from '../leave.ts';

interface P { name: string; cat: Cat; sc?: 'pending' | 'verified'; venue?: string; bym?: string }
interface F {
  id: string; holder: string; email: string; period: PeriodId; people: P[]; days: number;
  meta?: Meta; status?: Stripe.Subscription.Status; failed?: boolean; ending?: boolean; sepa?: boolean;
  cus?: string; endedDaysAgo?: number; endedBy?: 'cancellation_requested' | 'payment_failed';
  // Pays in cash: `owes` is the open invoice, the first payment after
  // signing up, this month's, or last month's (late whatever the day).
  cash?: { owes?: 'first' | 'this' | 'last' };
}

export function demoSubscriptions(now: number): Stripe.Subscription[] {
  const d = Pricing.madridDate(now);
  // Pol turned seventeen last month, so the new fee is due at the next charge.
  const bornY = d.m === 1 ? d.y - 18 : d.y - 17;
  const bornM = d.m === 1 ? 12 : d.m - 1;
  const pol = `${bornY}-${String(bornM).padStart(2, '0')}`;
  const ago = (days: number) => new Date(now - days * 86400000).toISOString().slice(0, 10);
  const fams: F[] = [
    { id: 'sub_demoGarcia01', holder: 'Ana García López', email: 'ana.garcia@example.com', period: 'quarterly', days: 20, sepa: true,
      people: [{ name: 'Ana García López', cat: 'adult' }, { name: 'Marc García López', cat: 'adult' }, { name: 'Lía García Ruiz', cat: 'youth', bym: '2014-03' }],
      meta: { hello: 'Ana', paper_due: 'm2,m3', keikogi: 'ready', keikogi_due: 'm1', keikogi_for: 'm1,m2,m3' } },
    { id: 'sub_demoPuig0001', holder: 'Joan Puig Ferrer', email: 'joan.puig@example.com', period: 'monthly', days: 13,
      people: [{ name: 'Joan Puig Ferrer', cat: 'adult', sc: 'pending', venue: 'espronceda' }], meta: { hello: 'Joan', paper_due: 'm1' } },
    { id: 'sub_demoRoca0001', holder: 'Pere Roca Serra', email: 'pere.roca@example.com', period: 'monthly', days: 70, failed: true, sepa: true,
      people: [{ name: 'Pere Roca Serra', cat: 'adult' }, { name: 'Laia Roca Vidal', cat: 'adult' }, { name: 'Bru Roca Vidal', cat: 'youth', bym: '2016-05' }],
      meta: { hello: 'Pere', paper_due: '', terms_version: '2027-01.3', debit_fails: `in_demoOld:${ago(80)}::0:,in_demoRoca0001:${ago(3)}::0:` } },
    // The first in a year: the dojo's, with nothing to decide. And one decided yesterday.
    { id: 'sub_demoBosch001', holder: 'Teresa Bosch Gil', email: 'teresa.bosch@example.com', period: 'monthly', days: 150, failed: true, sepa: true,
      people: [{ name: 'Teresa Bosch Gil', cat: 'adult' }], meta: { hello: 'Teresa', paper_due: '', terms_version: '2027-01.3', debit_fails: `in_demoBosch001:${ago(2)}::0:` } },
    { id: 'sub_demoGil00001', holder: 'Oriol Gil Mas', email: 'oriol.gil@example.com', period: 'monthly', days: 180, failed: true, sepa: true,
      people: [{ name: 'Oriol Gil Mas', cat: 'adult' }], meta: { hello: 'Oriol', paper_due: '', terms_version: '2027-01.3', debit_fails: `in_demoOlder:${ago(60)}::0:,in_demoGil00001:${ago(4)}:c:0:350` } },
    { id: 'sub_demoSoler001', holder: 'Nil Soler Vidal', email: 'nil.soler@example.com', period: 'annual', days: 40,
      people: [{ name: 'Nil Soler Vidal', cat: 'adult' }], meta: { hello: 'Nil', paper_due: '', keikogi: 'ready', keikogi_due: 'm1', keikogi_ordered: 'm1' } },
    { id: 'sub_demoVidal001', holder: 'Carla Vidal Puig', email: 'carla.vidal@example.com', period: 'monthly', days: 200, ending: true,
      people: [{ name: 'Carla Vidal Puig', cat: 'adult' }], meta: { hello: 'Carla', paper_due: '' } },
    { id: 'sub_demoSerra001', holder: 'Marta Serra Mas', email: 'marta.serra@example.com', period: 'monthly', days: 300, cash: {},
      people: [{ name: 'Marta Serra Mas', cat: 'adult' }, { name: 'Pol Serra Mas', cat: 'youth', bym: pol }], meta: { hello: 'Marta', paper_due: '' } },
    // Cash: one late from last month, one owing this month, one just signed up.
    { id: 'sub_demoFerrer01', holder: 'Montse Ferrer Gil', email: 'montse.ferrer@example.com', period: 'monthly', days: 120, cash: { owes: 'last' },
      people: [{ name: 'Montse Ferrer Gil', cat: 'adult' }], meta: { hello: 'Montse', paper_due: '' } },
    { id: 'sub_demoVila0001', holder: 'Núria Vila Bosch', email: 'nuria.vila@example.com', period: 'quarterly', days: 95, cash: { owes: 'this' },
      people: [{ name: 'Núria Vila Bosch', cat: 'adult' }], meta: { hello: 'Núria', paper_due: '', keikogi: 'delivered' } },
    { id: 'sub_demoSoler002', holder: 'Laia Puig Soler', email: 'laia.puig@example.com', period: 'monthly', days: 2, cash: { owes: 'first' },
      people: [{ name: 'Laia Puig Soler', cat: 'adult' }], meta: { hello: 'Laia', paper_due: 'm1' } },
    { id: 'sub_demoMas00001', holder: 'Jordi Mas Puig', email: 'jordi.mas@example.com', period: 'monthly', days: 6,
      people: [{ name: 'Jordi Mas Puig', cat: 'adult' }], meta: { hello: 'Jordi', invite_id: 'demo' } },
    // Signed up this week for a quarter: one keikogi still to order, the other
    // ordered and waiting for its day.
    { id: 'sub_demoLlop0001', holder: 'Clara Llop Mir', email: 'clara.llop@example.com', period: 'quarterly', days: 4,
      people: [{ name: 'Clara Llop Mir', cat: 'adult' }, { name: 'Bru Llop Mir', cat: 'youth', bym: '2016-05' }],
      meta: { hello: 'Clara', paper_due: '', keikogi: 'due', keikogi_due: 'm1,m2', keikogi_for: 'm1,m2', keikogi_ordered: 'm2',
        withdraw_by: new Date(now + 10 * 86400000).toISOString().slice(0, 10) } },
    // Asked to withdraw yesterday, within the 14 days.
    { id: 'sub_demoFont0001', holder: 'Laura Font Riera', email: 'laura.font@example.com', period: 'quarterly', days: 5,
      people: [{ name: 'Laura Font Riera', cat: 'adult' }],
      meta: { hello: 'Laura', paper_due: 'm1', keikogi: 'due', keikogi_due: 'm1',
        withdraw_by: new Date(now + 9 * 86400000).toISOString().slice(0, 10), withdrawal_at: new Date(now - 86400000).toISOString() } },
    // Former members: one who left, one who withdrew, and Joan, who was a member before.
    { id: 'sub_demoCosta001', holder: 'Pau Costa Gil', email: 'pau.costa@example.com', period: 'monthly', days: 260, endedDaysAgo: 45,
      people: [{ name: 'Pau Costa Gil', cat: 'adult' }, { name: 'Ona Costa Gil', cat: 'youth', bym: '2015-02' }], meta: { hello: 'Pau', paper_due: '' } },
    { id: 'sub_demoRibas001', holder: 'Marc Ribas Soler', email: 'marc.ribas@example.com', period: 'quarterly', days: 70, endedDaysAgo: 62,
      people: [{ name: 'Marc Ribas Soler', cat: 'adult' }], meta: { hello: 'Marc', withdrawal_at: new Date(now - 63 * 86400000).toISOString(), withdrawal_done: '2026-08-15', withdrawal_refund: '81.40' } },
    { id: 'sub_demoPuigOld1', holder: 'Joan Puig Ferrer', email: 'joan.puig@example.com', period: 'monthly', days: 500, endedDaysAgo: 200, cus: 'cus_demoPuig0001',
      people: [{ name: 'Joan Puig Ferrer', cat: 'adult' }], meta: { hello: 'Joan', keikogi: 'delivered' } }
  ];
  const next5 = Pricing.nextAnchor(now);
  const next1 = Pricing.nextAnchor(now, Pricing.CASH.day);
  const d0 = new Date(now);
  const first = (dm: number) => Math.floor(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + dm, 1, 8) / 1000);
  return fams.map((f) => {
    const next = f.cash ? next1 : next5;
    const members = f.people.map((p) => ({ cat: p.cat, rate: p.sc ? 'sc' as const : 'general' as const, venue: p.venue ?? null }));
    const res = Pricing.price({ period: f.period, members }, CATALOG);
    const meta: Meta = { catalog_version: CATALOG.version, period: f.period, lang: 'es', signup_id: `demo-${f.id}`, withdraw_by: '2026-01-01', ...(f.cash ? { method: 'cash' } : {}), ...f.meta };
    f.people.forEach((p, i) => Object.assign(meta, encodeMember({
      slot: i + 1, name: p.name, cat: p.cat, rate: members[i].rate, kind: res.perMember[i].kind,
      venue: p.venue ?? null, sc: p.sc ?? null, bym: p.bym ?? null
    } satisfies MetaMember)));
    // As Stripe keeps it: a key set to an empty string does not exist.
    for (const k of Object.keys(meta)) if (meta[k] === '') delete meta[k];
    const created = Math.floor((now - f.days * 86400000) / 1000);
    return {
      id: f.id, object: 'subscription', status: f.endedDaysAgo ? 'canceled' : f.failed ? 'past_due' : 'active', created,
      ended_at: f.endedDaysAgo ? Math.floor((now - f.endedDaysAgo * 86400000) / 1000) : null,
      cancellation_details: { reason: f.endedDaysAgo ? f.endedBy ?? 'cancellation_requested' : null },
      billing_cycle_anchor: Math.floor(next / 1000) - 86400 * 30,
      cancel_at: null, cancel_at_period_end: Boolean(f.ending), metadata: meta,
      customer: { id: f.cus ?? `cus_${f.id.slice(4)}`, object: 'customer', name: f.holder, email: f.email, phone: '600 000 000' },
      default_payment_method: f.cash ? null : f.sepa ? { type: 'sepa_debit', sepa_debit: { last4: '1234' } } : { type: 'card', card: { last4: '4242' } },
      latest_invoice: f.cash?.owes ? cashInvoice(f.id, f.cash.owes, res.total, created, first, now)
        : f.failed ? { id: `in_${f.id.slice(4)}`, status: 'open', attempt_count: 2, amount_due: Math.round(res.total * 100) } : { status: 'paid', attempt_count: 1, amount_due: Math.round(res.total * 100) },
      collection_method: f.cash ? 'send_invoice' : 'charge_automatically',
      items: { data: res.lineItems.map((l) => ({ price: { lookup_key: l.lookupKey, unit_amount: Math.round(l.unitAmount * 100) }, quantity: l.quantity, current_period_end: Math.floor(next / 1000) })) }
    } as unknown as Stripe.Subscription;
  });
}

// The open invoice of a demo cash family. The first one runs from the signup
// to the 1st and is a few days' worth; the others are a whole period.
function cashInvoice(id: string, owes: 'first' | 'this' | 'last', total: number, created: number, first: (dm: number) => number, now: number) {
  const DAY = 86400;
  const start = owes === 'first' ? created : first(owes === 'this' ? 0 : -1);
  const end = owes === 'first' ? first(1) : first(owes === 'this' ? 1 : 0);
  const cents = Math.round((owes === 'first' ? Pricing.prorated(total, created * 1000, end * 1000, 1) : total) * 100);
  return {
    id: `in_demo_${id.slice(4)}`, object: 'invoice', number: `DEMO-${id.slice(8, 12).toUpperCase()}-0007`,
    status: 'open', attempt_count: 0, amount_due: cents, amount_remaining: cents, amount_paid: 0,
    billing_reason: owes === 'first' ? 'subscription_create' : 'subscription_cycle',
    created: Math.min(start, Math.floor(now / 1000)), due_date: start + 6 * DAY, metadata: {},
    lines: { data: [{ period: { start, end } }] }
  };
}

// What a withdrawal would give back, for the demo families: one payment, from
// the signup to the next 5th, split at the moment of the request.
export function demoRefund(sub: Stripe.Subscription, at: number) {
  const start = sub.created * 1000;
  const end = (sub.items.data[0] as unknown as { current_period_end: number }).current_period_end * 1000;
  const inv = sub.latest_invoice as unknown as { amount_due: number };
  const paid = inv.amount_due / 100;
  const keep = Math.round(paid * Math.min(Math.max((at - start) / (end - start), 0), 1) * 100) / 100;
  const refund = Math.round((paid - keep) * 100) / 100;
  return { lines: [{ invoice: 'in_demo', paid, start, end, keep, refund }], total: refund };
}

// Leaving early, for the demo families: the current period started a whole
// period before the next 5th, and its invoice is the latest one.
export function demoLeave(sub: Stripe.Subscription, now: number): Leave {
  const months = CATALOG.periods[sub.metadata.period]?.months ?? 1;
  const end = (sub.items.data[0] as unknown as { current_period_end: number }).current_period_end * 1000;
  const start = Pricing.addMonths(end, -months);
  const paid = (sub.latest_invoice as unknown as { amount_due: number }).amount_due / 100;
  const monthly = monthlyFee(sub);
  const k = keikogiGiven(sub.metadata);
  return { applies: months > 1, invoice: 'in_demo', paid, start, end, months, monthly, keikogi: k.cost, keikogiCount: k.count,
    ...leaveMath({ paid, start, months, monthly, now, keikogi: k.cost }) };
}

// What the demo families have paid: each signup, and for the monthly ones the
// 5th of each of the last three months.
export function demoMoves(subs: Stripe.Subscription[], now: number): { sub: string; at: number; amount: number; fee: number }[] {
  const d = Pricing.madridDate(now);
  const fifths = [0, 1, 2, 3].map((k) => Date.UTC(d.y, d.m - 1 - k, 5, 8));
  return subs.filter((s) => s.status === 'active').flatMap((s) => {
    const inv = s.latest_invoice as Stripe.Invoice;
    if (inv.status !== 'paid') return [];
    const amount = inv.amount_due / 100;
    const days = s.metadata.period === 'monthly' ? fifths.filter((t) => t <= now && t > s.created * 1000) : [];
    const how = s.metadata.method === 'cash' ? 'cash' : 'card';
    const fee = Math.round((feeOf(how, amount) + billingOf(how, amount)) * 100) / 100;
    return [s.created * 1000, ...days].map((at) => ({ sub: s.id, at, amount, fee }));
  });
}

// What Stripe would say of the money of the demo families: their payments with
// Stripe's fee, a payout on each of the last 10ths, and one still in Stripe.
export function demoBank(subs: Stripe.Subscription[], now: number): Raw {
  const DAY = 86400000;
  const cents = (n: number) => Math.round(n * 100) / 100;
  const fams = new Map(subs.map((s) => [s.id, family(s)]));
  const how = (id: string) => howOf(fams.get(id)!);
  const moves = demoMoves(subs, now);
  const tx: Tx[] = [];
  const add = (o: Partial<Tx> & { at: number; ready: number }) => tx.push({ id: `txn_demo${tx.length}`, type: 'charge', cat: 'charge', amount: 0, fee: 0,
    net: 0, how: null, customer: null, name: '', text: '', pending: o.ready > now, ...o });
  for (const v of moves) {
    const w = how(v.sub);
    if (w === 'cash') continue;
    const fee = feeOf(w, v.amount), ready = free(v.at, w);
    add({ at: v.at, ready, type: w === 'card' ? 'charge' : 'payment', amount: v.amount, fee, net: cents(v.amount - fee), how: w, customer: fams.get(v.sub)!.customerId, text: 'Subscription update' });
    const b = billingOf(w, v.amount);
    if (b && v.at + DAY <= now) add({ at: v.at + DAY, ready: v.at + DAY, type: 'stripe_fee', cat: 'fee', amount: -b, net: -b, text: 'Billing - Usage Fee' });
  }
  const first = tx.filter((t) => t.how).reduce((a, t) => (t.at < a.at ? t : a));
  add({ at: first.at + DAY, ready: first.ready, type: 'refund', cat: 'refund', amount: -10, net: -10, customer: first.customer, text: 'REFUND FOR CHARGE' });
  tx.sort((a, b) => b.at - a.at);
  const rule = { days: [10], keep: 10, known: true };
  const payouts: Raw['payouts'] = [];
  let rest = tx.filter((t) => !t.pending), kept = 0;
  const cur = Pricing.madridDate(now);
  for (let k = 14; k >= 0; k--) {
    const at = Date.UTC(cur.y, cur.m - 1 - k, 10, 6);
    if (at > now) continue;
    const inside = rest.filter((t) => t.ready <= at);
    const have = cents(kept + inside.reduce((s, t) => s + t.net, 0));
    if (have <= rule.keep) continue;
    const amount = cents(have - rule.keep);
    // The minimum stays behind: in the books it is a line of its own.
    payouts.unshift({ id: `po_demo${k}`, at: at + DAY, made: at, amount, status: 'paid', sums: sums(inside), auto: true, text: '', tx: inside.map((t) => t.id), gap: 0 });
    kept = rule.keep;
    rest = rest.filter((t) => !inside.includes(t));
  }
  for (const p of payouts) tx.push({ id: `txn_${p.id}`, at: p.made, ready: p.made, type: 'payout', cat: 'payout', amount: -p.amount, fee: 0, net: -p.amount, pending: false, how: null, customer: null, name: '', text: 'STRIPE PAYOUT' });
  tx.sort((a, b) => b.at - a.at);
  const net = (l: Tx[]) => cents(l.reduce((s, t) => s + t.net, 0));
  return { tx, payouts, available: net(tx.filter((t) => !t.pending)), pending: net(tx.filter((t) => t.pending)), whole: true, rule, missing: [],
    billed: tx.filter((t) => t.how).map((t) => ({ at: t.at, amount: t.amount })),
    cash: moves.filter((v) => how(v.sub) === 'cash').map((v) => ({ at: v.at, amount: v.amount, customer: fams.get(v.sub)!.customerId })) };
}
