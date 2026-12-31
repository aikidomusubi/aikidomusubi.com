// What the panel shows, worked out from Stripe's subscriptions. Pure functions
// of the subscription and the date, so the tests can run them on fixtures and
// the pages never have to know Stripe's shapes.
import type Stripe from 'stripe';
import { CATALOG, date, isLang, venueName, type Lang } from '../data.ts';
import { members as metaMembers, slots, type MetaMember } from '../meta.ts';
import { itemAmounts, priced, total } from '../household.ts';
import { Pricing, type PeriodId } from '../pricing.ts';
import { customerOf, method, periodEnd } from '../stripe.ts';
import { inWindow, withdrawalAt } from '../withdraw.ts';
import { isCash, isLate, payByMs } from '../cash.ts';
import type { Activity } from '../actions.ts';
import { debit, type Debit } from '../debitfee.ts';

export type Keikogi = 'none' | 'later' | 'ready' | 'delivered';

export interface Person extends MetaMember {
  first: string;
  amount: number;
  paper: 'due' | 'done' | 'none';     // none: moved over by invite, the dojo has it
  keikogi: Keikogi;
  keikogiOrdered: boolean;            // bought from the shop; still theirs to receive until 'delivered'
  keikogiReceived: boolean;           // arrived from the shop; still to be handed over
  keikogiHere: boolean;               // this membership gives them one; false when they had theirs before
  ageFrom: number | null;             // the charge from which the 17+ fee applies, when it is due now
}

export type Status = 'ok' | 'failed' | 'ending' | 'ended';
export type EndReason = 'withdrawal' | 'baja' | 'impago';

export interface Family {
  id: string;
  customerId: string;
  name: string;                       // "Familia García", or the one person's name
  holder: string;
  holderSlot: number | null;          // the person who pays, when they train too; null when they do not
  email: string;
  phone: string;
  lang: Lang;                 // our emails to them go in this language
  period: PeriodId;
  total: number;
  next: number;                       // next charge, ms
  method: string;                     // "Domiciliación SEPA" / "Tarjeta"
  status: Status;
  failedAmount: number | null;
  endsAt: number | null;
  created: number;
  invited: boolean;
  withdrawalAt: number | null;        // a withdrawal request waiting to be settled
  withdrawalInWindow: boolean;        // within the 14 days; after them it is a cancellation
  ended: number | null;               // a former membership: when it ended, and why
  endReason: EndReason | null;
  refunded: number | null;            // what a withdrawal or an early leave gave back
  canLeaveEarly: boolean;             // quarterly or annual: months not started can be refunded
  before: { from: number; to: number }[];  // earlier memberships of the same customer
  people: Person[];
  cash: boolean;                      // pays in cash at the dojo (src/cash.ts)
  // What a cash family owes now: the newest open invoice, the last day to pay
  // it by the dojo's rule, and whether that day has gone. Null when nothing
  // is owed. Older unpaid invoices are paid along with it (Cobrado pays all).
  cashDue: { amount: number; by: number; late: boolean; first: boolean } | null;
  methodNext: 'cash' | 'card' | null; // a change of method waiting for its day
  debit: Debit | null;                // the newest debit the bank refused, and who pays what it cost
}

export type TaskKind = 'withdrawal' | 'cash' | 'paper' | 'keikogi' | 'sc' | 'age' | 'debit' | 'money';
// `wait`: on the list to be seen, with nothing to do yet (a keikogi already
// bought whose day to hand it over has not come). It is not counted.
export interface Task { kind: TaskKind; fam: Family; person: Person | null; since: number; wait?: boolean }
export const toDo = (list: Task[]) => list.filter((t) => !t.wait);

const LIVE: Stripe.Subscription.Status[] = ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'];
export const isCurrent = (s: Stripe.Subscription) => Boolean(s.metadata?.signup_id) && LIVE.includes(s.status);
// A membership that was running and has ended. Not incomplete_expired: that is
// a first payment that never went through, which was never a membership.
//
// A customer deleted in Stripe takes its memberships out of the panel: that is
// how a test made against the live account is removed (20 December 2026).
// Stripe keeps the subscription, its invoices and any refund for the books.
const deleted = (s: Stripe.Subscription) => typeof s.customer === 'object' && s.customer !== null && 'deleted' in s.customer && Boolean(s.customer.deleted);
export const isFormer = (s: Stripe.Subscription) => Boolean(s.metadata?.signup_id) && s.status === 'canceled' && !deleted(s);

export function familyName(people: MetaMember[], hello: string, customer: string): string {
  if (people.length < 2) return people[0]?.name || customer;
  // The names are "given family". `hello` is the holder's given name, which
  // is how the surname is found when the given name has two words.
  const holder = people.find((p) => hello && p.name.startsWith(hello + ' ')) ?? people[0];
  const rest = hello && holder.name.startsWith(hello + ' ') ? holder.name.slice(hello.length + 1) : holder.name.split(' ').slice(1).join(' ');
  const surname = rest.split(' ')[0];
  return surname ? `Familia ${surname}` : customer || holder.name;
}

export function family(sub: Stripe.Subscription, now = Date.now()): Family {
  const meta = sub.metadata;
  const cust = customerOf(sub);
  const amounts = priced(meta, itemAmounts(sub));
  const next = periodEnd(sub);
  const paperDue = slots(meta.paper_due);
  const kDue = slots(meta.keikogi_due);
  const k = meta.keikogi ?? '';
  const people: Person[] = metaMembers(meta).map((m, i) => {
    let ageFrom: number | null = null;
    if (m.bym && m.cat === 'youth') {
      const [y, mo] = m.bym.split('-').map(Number);
      // Only the month of birth is known, so the new fee starts with the first
      // charge in a month AFTER the birthday month: never early (as cron.ts).
      const from = Pricing.addMonths(Pricing.turns17(y, mo), 1);
      if (from <= next) ageFrom = next;
    }
    const keikogi: Keikogi = !k ? 'none'
      // handed over before its day, while others of the family still wait
      : k === 'due' || k === 'paid' ? (kDue.includes(`m${m.slot}`) ? 'later' : slots(meta.keikogi_for).includes(`m${m.slot}`) ? 'delivered' : 'none')
      : kDue.includes(`m${m.slot}`) ? 'ready' : 'delivered';
    return {
      ...m, first: m.name.split(' ')[0], amount: amounts[i]?.amount ?? NaN,
      // Stripe DELETES a metadata key set to an empty string. When the last form
      // comes in, paper_due is gone, not empty: absent means nobody owes one. Read
      // as "no forms here" until 24 December 2026, it hid the mark and its Deshacer.
      paper: meta.invite_id ? 'none' : paperDue.includes(`m${m.slot}`) ? 'due' : 'done',
      keikogi, keikogiOrdered: slots(meta.keikogi_ordered).includes(`m${m.slot}`), keikogiReceived: slots(meta.keikogi_received).includes(`m${m.slot}`), keikogiHere: !('keikogi_for' in meta) || slots(meta.keikogi_for).includes(`m${m.slot}`), ageFrom
    };
  });
  // Whoever pays comes first, as the family is read: "María José and Laura",
  // not the order the form was filled in. Display only: the slots in Stripe's
  // metadata stay as they are, since marks and the register's links use them.
  // `holder` says it (m2); without it, the person who has the customer's name.
  const hs = /^m(\d+)$/.exec(meta.holder ?? '');
  const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const holderSlot = hs && people.some((p) => p.slot === Number(hs[1])) ? Number(hs[1])
    : meta.holder === 'other' ? null : people.find((p) => cust?.name && fold(p.name) === fold(cust.name))?.slot ?? null;
  if (holderSlot != null) people.sort((a, b) => Number(b.slot === holderSlot) - Number(a.slot === holderSlot));
  const inv = sub.latest_invoice && typeof sub.latest_invoice !== 'string' ? sub.latest_invoice : null;
  const cash = isCash(sub);
  // A cash invoice waiting to be paid is not a failed payment: it is the
  // ordinary state between the 1st and the 5th, and it has its own group.
  const failed = !cash && (['past_due', 'unpaid', 'incomplete'].includes(sub.status)
    || Boolean(inv && inv.status === 'open' && (inv.attempt_count ?? 0) > 0));
  const owes = cash && sub.status !== 'canceled' && inv && inv.status === 'open' && inv.amount_remaining > 0 ? inv : null;
  const endsAt = sub.cancel_at ? sub.cancel_at * 1000 : sub.cancel_at_period_end ? next : null;
  const pm = method(sub);
  // The keikogi becomes due with the first full charge (the anchor) once the
  // 14 days to withdraw are over too.
  const wd = sub.status === 'canceled' || meta.withdrawal_done ? null : withdrawalAt(sub);
  const ended = sub.status === 'canceled' ? (sub.ended_at ?? sub.canceled_at ?? sub.created) * 1000 : null;
  const endReason: EndReason | null = !ended ? null
    : meta.withdrawal_done ? 'withdrawal'
    : sub.cancellation_details?.reason === 'payment_failed' ? 'impago' : 'baja';
  return {
    id: sub.id,
    customerId: cust?.id ?? (typeof sub.customer === 'string' ? sub.customer : ''),
    name: familyName(metaMembers(meta), meta.hello ?? '', cust?.name ?? ''),
    holder: cust?.name ?? '',
    holderSlot,
    email: cust?.email ?? '',
    phone: cust?.phone ?? '',
    lang: isLang(meta.lang) ? meta.lang : 'es',
    period: (meta.period as PeriodId) || 'monthly',
    total: total(amounts),
    next,
    method: cash ? 'En efectivo, en el dojo' : pm?.type === 'sepa_debit' ? 'Domiciliación SEPA' : pm?.type === 'card' ? 'Tarjeta' : '',
    status: ended ? 'ended' : failed ? 'failed' : endsAt ? 'ending' : 'ok',
    failedAmount: failed && inv ? inv.amount_due / 100 : null,
    endsAt,
    created: sub.created * 1000,
    invited: Boolean(meta.invite_id),
    withdrawalAt: wd,
    withdrawalInWindow: wd != null && inWindow(sub, wd),
    ended,
    endReason,
    refunded: meta.withdrawal_refund ? Number(meta.withdrawal_refund) : meta.early_leave_refund ? Number(meta.early_leave_refund) : null,
    canLeaveEarly: !ended && (meta.period === 'quarterly' || meta.period === 'annual'),
    before: [],
    people,
    cash,
    cashDue: owes ? { amount: owes.amount_remaining / 100, by: payByMs(owes), late: isLate(owes, now), first: owes.billing_reason === 'subscription_create' } : null,
    methodNext: meta.method_next === 'cash' || meta.method_next === 'card' ? meta.method_next : null,
    debit: debit(sub)
  };
}

// Who has been a member before: each current membership learns the earlier
// ones of the same Stripe customer (a returning member signs up with the same
// email, and checkout.ts reuses the customer).
export function linkReturning(current: Family[], former: Family[]) {
  for (const f of current) {
    f.before = former.filter((x) => x.customerId && x.customerId === f.customerId)
      .map((x) => ({ from: x.created, to: x.ended! })).sort((a, b) => a.from - b.from);
  }
}

// The to-do list, in the order the page shows it.
export function tasks(fams: Family[]): Task[] {
  const out: Task[] = [];
  for (const f of fams) {
    if (f.withdrawalAt) out.push({ kind: 'withdrawal', fam: f, person: null, since: f.withdrawalAt });
    // Oldest deadline first, so whoever is late heads the cash group.
    if (f.cashDue) out.push({ kind: 'cash', fam: f, person: null, since: f.cashDue.by });
    // A family that is withdrawing needs no forms collected or keikogi handed over.
    const leaving = f.withdrawalAt != null && f.withdrawalInWindow;
    for (const p of leaving ? [] : f.people) {
      if (p.paper === 'due') out.push({ kind: 'paper', fam: f, person: p, since: f.created });
      // From the day they sign up, not from the day it is due: until 24 December
      // 2026 nobody was told it still had to be bought. Out of the list once
      // handed over; a membership on its way out has none to buy.
      if (p.keikogi === 'ready' || (p.keikogi === 'later' && !f.endsAt)) {
        out.push({ kind: 'keikogi', fam: f, person: p, since: f.created });
      }
      if (p.sc === 'pending') out.push({ kind: 'sc', fam: f, person: p, since: f.created });
      if (p.ageFrom) out.push({ kind: 'age', fam: f, person: p, since: p.ageFrom });
    }
    if (f.debit?.state === 'ask' && !leaving) out.push({ kind: 'debit', fam: f, person: null, since: f.debit.at });
    if (f.status === 'failed') out.push({ kind: 'money', fam: f, person: null, since: f.created });
  }
  // Oldest first within a kind: what has waited longest is the most urgent.
  return out.sort((a, b) => a.since - b.since);
}

// The everyday marks that are done for a person, and so can be undone.
export type Mark = 'paper' | 'keikogi_ordered' | 'keikogi_received' | 'keikogi' | 'sc_ok';
const MARKS: string[] = ['paper', 'keikogi_ordered', 'keikogi_received', 'keikogi', 'sc_ok'] satisfies Mark[];
export function doneMarks(p: Person): Mark[] {
  const out: Mark[] = [];
  if (p.paper === 'done') out.push('paper');
  // only the latest step is taken back
  if (p.keikogiOrdered && (p.keikogi === 'later' || p.keikogi === 'ready')) out.push(p.keikogiReceived ? 'keikogi_received' : 'keikogi_ordered');
  if (p.keikogi === 'delivered' && p.keikogiHere) out.push('keikogi');
  if (p.sc === 'verified') out.push('sc_ok');
  return out;
}

// The marks made in the last two weeks that still stand, newest first. The
// activity list says when and by whom; Stripe says whether it is still so, so
// one that was undone since, here or by hand, is not offered again.
export const RECENT_DAYS = 14;
export interface Recent { mark: Mark; fam: Family; person: Person; t: number; by: string }
export function recentMarks(acts: Activity[], fams: Family[], now = Date.now()): Recent[] {
  const out: Recent[] = [];
  const seen = new Set<string>();
  for (const e of [...acts].reverse()) {
    if (now - e.t > RECENT_DAYS * 86400000) break;
    if (!MARKS.includes(e.a)) continue;
    const mark = e.a as Mark;
    const key = `${e.s}|${e.n}|${e.a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fam = fams.find((f) => f.id === e.s);
    const person = fam?.people.find((p) => p.slot === e.n);
    if (fam && person && doneMarks(person).includes(mark)) out.push({ mark, fam, person, t: e.t, by: e.by });
  }
  return out;
}

// Short descriptions used in more than one place.
export const PERIOD: Record<string, string> = { monthly: 'Mensual', quarterly: 'Trimestral', annual: 'Anual' };
export const UNIT: Record<string, string> = { monthly: 'al mes', quarterly: 'al trimestre', annual: 'al año' };
export const periodWord: Record<string, string> = { monthly: 'mes', quarterly: 'trimestre', annual: 'año' };

export function feeLabel(p: Person): string {
  const age = p.cat === 'adult' ? '17 o más' : 'Hasta 16';
  const kind = p.kind === 'full' ? 'completa' : p.kind === 'family' ? 'familia' : `abono ${venueName(p.venue, 'es')}`;
  return `${age} · ${kind}`;
}

export function ago(ms: number, now = Date.now()): string {
  const days = Math.floor((now - ms) / 86400000);
  if (days <= 0) return 'hoy';
  if (days === 1) return 'ayer';
  if (days < 14) return `hace ${days} días`;
  if (days < 60) return `hace ${Math.round(days / 7)} semanas`;
  return `hace ${Math.round(days / 30)} meses`;
}

export const short = (ms: number) => date(ms, 'es', false);

export function months(period: string) { return CATALOG.periods[period]?.months ?? 1; }
