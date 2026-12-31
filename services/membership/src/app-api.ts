// What the members' app may ask of the payment service (24 December 2026).
//
// The app is a Worker of its own, with its own database and its own sign-in.
// It reaches this one through a service binding, which exists only inside our
// Cloudflare account: there is no address on the internet for any of this, so
// there is no key to keep either. src/worker.ts publishes it as `AppApi`.
//
// The app decides WHO may ask (a member for their own fee, the treasurer for
// everyone's); this file decides WHAT can be asked, and it is the panel's own
// list: reading goes through panel/model.ts, and every change through apply()
// in actions.ts, so the app and the panel cannot do the same thing in two ways.
//
// Stripe stays the record. The app keeps a copy to draw its screens from.
// Dates leave here as Madrid dates (YYYY-MM-DD), never as clock times.
import type Stripe from 'stripe';
import type { Env } from './env.ts';
import { isLang, isoDay, money, type Lang } from './data.ts';
import { ACTIONS, WHOLE, activities, activity, apply, history, preview, type ActionKind } from './actions.ts';
import { invoicePeriod, invoiceSub, openInvoices, payBy } from './cash.ts';
import * as Deposit from './deposit.ts';
import { total } from './household.ts';
import { leaveQuote } from './leave.ts';
import { log } from './http.ts';
import { members as metaMembers } from './meta.ts';
import { family, isCurrent, isFormer, recentMarks, type Family, type Mark } from './panel/model.ts';
import { refundFor } from './refund.ts';
import { cost, debit, type DebitState } from './debitfee.ts';
import { appSync, pickLang, type AppMember, type SheetFill } from './register.ts';
import { subscription } from './stripe.ts';
import { pendingPayment, withdrawalAt } from './withdraw.ts';
import { send } from './email/send.ts';

export type { AppMember, SheetFill } from './register.ts';
export interface AppPerson {
  slot: number; name: string; cat: 'adult' | 'youth'; kind: string; venue: string | null; amount: number;
  paper: 'due' | 'done' | 'none'; keikogi: 'none' | 'later' | 'ready' | 'delivered'; keikogiOrdered: boolean; keikogiReceived: boolean; keikogiHere: boolean;
  sc: 'pending' | 'verified' | null; ageFrom: string | null;
}
export interface AppFamily {
  ref: string; holder: string; holderSlot: number | null; email: string; lang: Lang;
  started: boolean;                                // false while its first payment has not been made
  period: string; total: number; next: string; status: Family['status']; endsAt: string | null; since: string;
  method: 'card' | 'cash'; how: string;            // "Visa 4242", "SEPA 1234" or ""
  methodNext: 'cash' | 'card' | null; canLeaveEarly: boolean;
  withdrawal: { at: string; inWindow: boolean } | null;
  ended: string | null; endReason: string | null; refunded: number | null;
  // The newest debit the bank refused, and who pays what it cost (src/debitfee.ts).
  debit: { on: string; n: number; fee: number; state: DebitState } | null;
  people: AppPerson[];
}
export interface AppInvoice {
  ref: string; sub: string; number: string | null; month: string; amount: number; method: 'card' | 'cash';
  status: 'paid' | 'open' | 'failed'; due: string; paidOn: string | null; pdf: string | null;
}
export interface AppRecent { ref: string; slot: number; mark: Mark; at: string }
export interface AppSnapshot { at: number; families: AppFamily[]; invoices: AppInvoice[]; recent: AppRecent[] }

const day = (ms: number | null) => (ms == null || !Number.isFinite(ms) ? null : isoDay(ms));

export function toFamily(sub: Stripe.Subscription, now = Date.now()): AppFamily {
  const f = family(sub, now);
  const pm = sub.default_payment_method;
  const how = f.cash || !pm || typeof pm === 'string' ? ''
    : pm.type === 'card' ? `${(pm.card?.brand ?? 'Tarjeta').replace(/^./, (c) => c.toUpperCase())} ${pm.card?.last4 ?? ''}`.trim()
    : pm.type === 'sepa_debit' ? `SEPA ${pm.sepa_debit?.last4 ?? ''}`.trim() : '';
  return {
    ref: f.id, holder: f.holder, holderSlot: f.holderSlot, email: f.email.trim().toLowerCase(), lang: f.lang,
    started: sub.status !== 'incomplete',
    period: f.period, total: f.total, next: day(f.next)!, status: f.status, endsAt: day(f.endsAt), since: day(f.created)!,
    method: f.cash ? 'cash' : 'card', how, methodNext: f.methodNext, canLeaveEarly: f.canLeaveEarly,
    withdrawal: f.withdrawalAt == null ? null : { at: day(f.withdrawalAt)!, inWindow: f.withdrawalInWindow },
    ended: day(f.ended), endReason: f.endReason, refunded: f.refunded,
    debit: f.debit && { on: day(f.debit.at)!, n: f.debit.n, fee: f.debit.fee, state: f.debit.state },
    people: f.people.map((p) => ({
      slot: p.slot, name: p.name, cat: p.cat, kind: p.kind ?? '', venue: p.venue ?? null, amount: p.amount,
      paper: p.paper, keikogi: p.keikogi === 'later' && f.endsAt ? 'none' : p.keikogi, keikogiOrdered: p.keikogiOrdered, keikogiReceived: p.keikogiReceived, keikogiHere: p.keikogiHere,
      sc: (p.sc as AppPerson['sc']) ?? null, ageFrom: day(p.ageFrom)
    }))
  };
}

export function toInvoice(i: Stripe.Invoice, cash: boolean): AppInvoice | null {
  const sub = invoiceSub(i);
  if (!sub || !i.id || (i.status !== 'paid' && i.status !== 'open')) return null;
  const amount = (i.status === 'paid' ? i.amount_paid : i.amount_remaining) / 100;
  if (amount <= 0) return null;
  const inCash = i.metadata?.cash === 'true' || (cash && i.status === 'open');
  const paid = i.status === 'paid' ? (i.status_transitions?.paid_at ?? i.created) * 1000 : null;
  return {
    ref: i.id, sub, number: i.number ?? null, amount, method: inCash ? 'cash' : 'card',
    month: isoDay(invoicePeriod(i).start).slice(0, 7),
    // An open invoice that is not cash is a charge that did not go through.
    status: paid != null ? 'paid' : inCash ? 'open' : 'failed',
    due: inCash ? payBy(i) : isoDay(i.created * 1000), paidOn: day(paid), pdf: i.invoice_pdf ?? null
  };
}

// Everything the app draws from. `since` (a date) limits the paid invoices:
// a refresh needs only the latest, the first copy needs the whole year.
export async function snapshot(env: Env, st: Stripe, since: string, now = Date.now()): Promise<AppSnapshot> {
  const subs: Stripe.Subscription[] = [];
  const invoices: Stripe.Invoice[] = [];
  const from = Math.floor(Date.parse(`${since}T00:00:00Z`) / 1000);
  if (!Number.isFinite(from)) throw new Error('since must be a date');
  await Promise.all([
    (async () => { for await (const s of st.subscriptions.list({ status: 'all', limit: 100, expand: ['data.customer', 'data.default_payment_method', 'data.latest_invoice'] })) if (isCurrent(s) || isFormer(s)) subs.push(s); })(),
    (async () => { for await (const i of st.invoices.list({ limit: 100, created: { gte: from } })) invoices.push(i); })(),
    // One left unpaid since before `since` still has to be shown.
    (async () => { for await (const i of st.invoices.list({ limit: 100, status: 'open' })) invoices.push(i); })()
  ]);
  const cash = new Map(subs.map((s) => [s.id, s.metadata.method === 'cash']));
  const seen = new Map<string, AppInvoice>();
  for (const i of invoices) { const x = toInvoice(i, cash.get(invoiceSub(i) ?? '') ?? false); if (x && cash.has(x.sub)) seen.set(x.ref, x); }
  return { at: now, families: subs.map((s) => toFamily(s, now)), invoices: [...seen.values()], recent: await marks(env, subs, now) };
}

async function marks(env: Env, subs: Stripe.Subscription[], now: number): Promise<AppRecent[]> {
  return recentMarks(await activities(env), subs.filter(isCurrent).map((s) => family(s, now)), now)
    .map((r) => ({ ref: r.fam.id, slot: r.person.slot, mark: r.mark, at: isoDay(r.t) }));
}

async function load(st: Stripe, ref: string): Promise<Stripe.Subscription> {
  if (!/^sub_[A-Za-z0-9]{6,64}$/.test(ref)) throw new Error('not a membership');
  const s = await subscription(st, ref);
  if (!s.metadata?.signup_id) throw new Error('not a membership');
  return s;
}

// One membership, fresh: what the app replaces its copy with after a change.
export async function one(env: Env, st: Stripe, ref: string, now = Date.now()): Promise<AppSnapshot> {
  await load(st, ref);
  const sub = await st.subscriptions.retrieve(ref, { expand: ['default_payment_method', 'customer', 'latest_invoice'] });
  const inv = await st.invoices.list({ subscription: ref, limit: 24 });
  return { at: now, families: [toFamily(sub, now)], recent: await marks(env, [sub], now),
    invoices: inv.data.map((i) => toInvoice(i, sub.metadata.method === 'cash')).filter((i): i is AppInvoice => !!i) };
}

export type AppAct = { ok: true; text: string; now: AppSnapshot } | { ok: false; why: 'refused' | 'error' };

// `by` is the first name of whoever pressed it, for the history: the same
// place the panel writes the mailbox.
export async function act(env: Env, st: Stripe, ref: string, a: string, slot: number | null, by: string, v = ''): Promise<AppAct> {
  if (!ACTIONS.includes(a as ActionKind)) return { ok: false, why: 'refused' };
  const kind = a as ActionKind;
  try {
    const sub = await load(st, ref);
    const who = slot == null ? null : metaMembers(sub.metadata).find((m) => m.slot === slot) ?? null;
    if (!WHOLE.includes(kind) && !who) return { ok: false, why: 'refused' };
    // The panel shows these only where they apply; asked from outside, they are checked here.
    if (sub.status === 'canceled') return { ok: false, why: 'refused' };
    if (kind === 'withdraw' && (withdrawalAt(sub) == null || sub.metadata.withdrawal_done)) return { ok: false, why: 'refused' };
    const text = await apply(env, st, sub, who, kind, `app:${by.replace(/[^\p{L}\p{M} .'-]/gu, '').slice(0, 40)}`, v);
    log({ route: 'app/act', action: a, sub: ref, outcome: 'done' });
    return { ok: true, text, now: await one(env, st, ref) };
  } catch (e) {
    log({ route: 'app/act', action: a, sub: ref, outcome: 'error', error: (e as Error).message?.slice(0, 200) });
    return { ok: false, why: 'error' };
  }
}

// Somebody chose their language in the app. Their row in the member register
// takes it, and if the membership is theirs (`ref`: they pay it) so do the
// emails about it. Each half is tried whatever happened to the other; false
// asks the app to try again later.
export async function lang(env: Env, st: Stripe, x: { name: string; email: string; lang: string; by: string; ref?: string | null }, now = Date.now()): Promise<boolean> {
  if (!isLang(x.lang) || !x.name.trim()) return true;   // nothing that trying again would mend
  const by = `app:${x.by.replace(/[^\p{L}\p{M} .'-]/gu, '').slice(0, 40)}`;
  let ok = true;
  const half = async (part: string, fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { ok = false; log({ route: 'app/lang', part, outcome: 'error', error: (e as Error).message?.slice(0, 200) }); }
  };
  if (x.ref) {
    await half('membership', async () => {
      const sub = await load(st, x.ref!);
      if (sub.status !== 'canceled' && family(sub, now).lang !== x.lang) await apply(env, st, sub, null, 'lang', by, x.lang);
    });
  }
  await half('register', () => pickLang(env, { name: x.name, email: x.email }, x.lang, by, now));
  return ok;
}

export interface AppQuote { fee?: number; back?: number; keep?: number; pending?: boolean; collect?: number; before?: number; after?: number }
// The amounts shown before a change that costs money, as in the panel's confirmation.
export async function quote(st: Stripe, ref: string, a: string, slot: number | null): Promise<AppQuote> {
  const sub = await load(st, ref);
  if (a === 'cash_paid') return { collect: Math.round((await openInvoices(st, ref)).reduce((s, i) => s + i.amount_remaining, 0)) / 100 };
  if (a === 'leave') { const q = await leaveQuote(st, sub); return q.applies ? { back: q.refund, keep: q.keep } : {}; }
  if (a === 'withdraw') {
    const at = withdrawalAt(sub); if (at == null) return {};
    const r = await refundFor(st, ref, at);
    return { back: r.total, pending: Boolean(pendingPayment(sub)) };
  }
  if (a === 'debit_fee') { const d = debit(sub); return d?.state === 'ask' ? { fee: await cost(st, d.invoice) } : {}; }
  const who = metaMembers(sub.metadata).find((m) => m.slot === slot);
  if (who && (a === 'age' || a === 'sc_no')) { const p = preview(sub, who, a); return { before: total(p.before), after: total(p.after) }; }
  return {};
}

export interface AppEvent { at: string; a: string; slot: number | null; by: string; amount: number | null }
export const events = async (env: Env, ref: string): Promise<AppEvent[]> =>
  (await history(env, ref)).map((e) => ({ at: isoDay(e.t), a: e.a, slot: e.n ?? null, by: e.by.startsWith('app:') ? e.by.slice(4) : e.by.split('@')[0], amount: e.amt ?? null })).reverse();

// The cash in the box: whether it is time to take it to the bank, what is in
// it and from whom, and who still has to pay. The same answer as the panel's.
export interface AppCashbox {
  open: boolean; total: number; items: { name: string; amount: number; at: string }[];
  due: { ref: string; name: string; amount: number; by: string; late: boolean }[];
  recent: { id: string; at: string; by: string; amount: number }[];
}
const who = (by: string) => (by.startsWith('app:') ? by.slice(4) : by.split('@')[0]);
async function cashView(env: Env, st: Stripe, now: number) {
  const subs: Stripe.Subscription[] = [];
  for await (const s of st.subscriptions.list({ status: 'all', limit: 100, expand: ['data.customer', 'data.latest_invoice'] })) if (isCurrent(s) || isFormer(s)) subs.push(s);
  return { subs, v: await Deposit.view(env, Deposit.fromStripe(st, subs, now), now) };
}
export async function cashbox(env: Env, st: Stripe, now = Date.now()): Promise<AppCashbox> {
  const { subs, v } = await cashView(env, st, now), name = Deposit.names(subs, now);
  return {
    open: v.box.open, total: v.box.total, items: v.box.items.map((x) => ({ name: name(x.customer)?.holder ?? '', amount: x.amount, at: isoDay(x.at) })),
    due: v.due.map((d) => ({ ref: d.sub, name: d.holder || d.name, amount: d.amount, by: isoDay(d.by), late: d.late })),
    recent: v.box.deposits.filter((d) => now - d.at < 60 * 86400000).map((d) => ({ id: d.id, at: isoDay(d.at), by: who(d.by), amount: d.amount }))
  };
}
export type AppBanked = 'banked' | 'changed' | 'gone' | 'unbanked';
export async function banked(env: Env, st: Stripe, amount: number, by: string, now = Date.now()): Promise<AppBanked> {
  const { v } = await cashView(env, st, now), me = `app:${by.replace(/[^\p{L}\p{M} .'-]/gu, '').slice(0, 40)}`;
  const r = await Deposit.bank(env, v.box, amount.toFixed(2), me, now);
  if (r === 'banked') await activity(env, { t: now, a: 'cash_bank', by: me, who: money(v.box.total, 'es') });
  log({ route: 'app/banked', outcome: r });
  return r;
}
export async function unbank(env: Env, id: string, by: string, now = Date.now()): Promise<AppBanked> {
  const r = await Deposit.unbank(env, id);
  if (r === 'unbanked') await activity(env, { t: now, a: 'cash_unbank', by: `app:${by.replace(/[^\p{L}\p{M} .'-]/gu, '').slice(0, 40)}` });
  return r;
}

// The app says what it has of each member; the register says what it has for
// the fields the app has empty, and what the two do not say alike waits on the
// Registro page (src/register.ts).
export const register = (env: Env, people: AppMember[]): Promise<SheetFill[]> => appSync(env, people);

// The app's own emails (sign-in codes, invitations) go out through this
// service's sender, so the provider's key lives in one place only. `from:
// 'admin'`: the invitations, which people may answer.
export async function mail(env: Env, m: { to: string; subject: string; html: string; from?: string }): Promise<boolean> {
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(m.to) || !m.subject || m.html.length > 200_000) return false;
  try {
    await send(env, { to: m.to, subject: m.subject.replace(/[\r\n]+/g, ' ').slice(0, 200), html: m.html, text: plain(m.html), tag: 'app', ...(m.from === 'admin' ? { from: 'admin' as const } : {}) });
    return true;
  } catch (e) { log({ route: 'app/mail', outcome: 'error', error: (e as Error).message?.slice(0, 120) }); return false; }
}
const plain = (h: string) => h.replace(/<(style|title|head)[\s\S]*?<\/\1>/gi, '').replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
  .replace(/<br\s*\/?>|<\/(p|h\d|div|tr|li)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

