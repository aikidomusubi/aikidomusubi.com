// The buttons in the admin emails (decided 14 October 2026, fix 6).
//
// The spec has the dojo mark keikogi handed over, sports-centre cards checked
// and the move to the 17-and-over price by editing Stripe metadata by hand.
// Instead, each of those is a button in the email that announces it. The
// button opens a confirmation page here; the change happens only when that
// page's own button is pressed (a POST), because mail scanners open every link
// in an email and a GET that changed something would be pressed by a robot.
//
// The link is signed (ADMIN_ACTION_KEY), expires, and works once. It carries a
// subscription id and a slot, nothing about the person.
//
// The panel (src/panel/) calls the same apply() for the same changes, plus the
// ones only it offers: undo for the everyday marks, at any time, and a cancellation
// at the end of the paid period. Every change is written to a short history
// in KV, with which mailbox made it, so the panel can say who did what.
import type Stripe from 'stripe';
import type { Env } from './env.ts';
import { flag } from './env.ts';
import { CATALOG, E, LANG_LABEL, M, date, esc, isLang, money, periodUnit, t, venueName, type Lang } from './data.ts';
import { randomId, sign, verify } from './crypto.ts';
import { page } from './http.ts';
import { members as metaMembers, encodeMember, slots, type MetaMember, type Meta } from './meta.ts';
import { asMembers, itemAmounts, priced, total } from './household.ts';
import { Pricing } from './pricing.ts';
import { periodEnd, priceIds, stripe, subscription } from './stripe.ts';
import { ctxFor } from './context.ts';
import { settle } from './withdraw.ts';
import { settleLeave } from './leave.ts';
import * as member from './email/member.ts';
import { collect, resend } from './cash.ts';
import { sendCardLink } from './cardlink.ts';
import * as Debit from './debitfee.ts';
import { admin, B } from './email/admin.ts';

export type ActionKind =
  | 'paper' | 'keikogi' | 'sc_ok' | 'sc_no' | 'age'          // the email buttons and the panel
  | 'keikogi_ordered' | 'keikogi_received'                    // bought, then arrived; not handed over yet
  | 'paper_undo' | 'keikogi_undo' | 'keikogi_ordered_undo' | 'keikogi_received_undo' | 'sc_undo'  // the panel's Deshacer
  | 'cancel' | 'resume'                                       // the panel only; no person
  | 'withdraw' | 'withdraw_dismiss'                           // settle a withdrawal, or drop it
  | 'leave'                                                   // end now, months not started refunded
  | 'cash_paid' | 'cash_receipt'                              // cash: Cobrado, and the receipt again
  | 'to_cash' | 'to_card' | 'method_keep'                     // change how a family pays, or not
  | 'debit_fee' | 'debit_waive' | 'debit_undo'                // a debit the bank refused: who pays its cost
  | 'lang';                                                   // the language of our emails to them
export const ACTIONS: ActionKind[] = ['paper', 'keikogi_ordered', 'keikogi_received', 'keikogi', 'sc_ok', 'sc_no', 'age', 'paper_undo', 'keikogi_ordered_undo', 'keikogi_received_undo', 'keikogi_undo', 'sc_undo', 'cancel', 'resume', 'withdraw', 'withdraw_dismiss', 'leave',
  'cash_paid', 'cash_receipt', 'to_cash', 'to_card', 'method_keep', 'debit_fee', 'debit_waive', 'debit_undo', 'lang'];
// The ones that change what a family pays, or whether it stays, or record
// money: the panel asks before doing them, and they cannot be undone with one
// press. A cash payment marked in Stripe cannot be unmarked at all.
export const ASKS_FIRST: ActionKind[] = ['sc_no', 'age', 'cancel', 'resume', 'withdraw', 'withdraw_dismiss', 'leave', 'cash_paid', 'to_cash', 'to_card', 'debit_fee'];
export const WHOLE: ActionKind[] = ['cancel', 'resume', 'withdraw', 'withdraw_dismiss', 'leave', 'cash_paid', 'cash_receipt', 'to_cash', 'to_card', 'method_keep', 'debit_fee', 'debit_waive', 'debit_undo', 'lang'];
// The everyday marks and what takes each one back.
export const UNDO: Partial<Record<ActionKind, ActionKind>> = { paper: 'paper_undo', keikogi_ordered: 'keikogi_ordered_undo', keikogi_received: 'keikogi_received_undo', keikogi: 'keikogi_undo', sc_ok: 'sc_undo', debit_fee: 'debit_undo', debit_waive: 'debit_undo' };
interface ActionPayload { a: ActionKind; s: string; n: number; x: number; id: string }

const LABEL: Partial<Record<ActionKind, string>> = {
  paper: 'Hoja de inscripción recibida',
  keikogi_ordered: 'Keikogi pedido',
  keikogi_received: 'Keikogi recibido',
  keikogi: 'Keikogi entregado',
  sc_ok: 'Abono comprobado',
  sc_no: 'Abono no válido: pasar a la cuota general',
  age: 'Pasar a la cuota de 17 años o más'
};

export async function actionUrl(env: Env, a: ActionKind, sub: string, slot: number): Promise<string> {
  const token = await sign({ a, s: sub, n: slot, x: Date.now() + 45 * 86400000, id: randomId(9) }, env.ADMIN_ACTION_KEY);
  return `${env.API_ORIGIN}/admin/a?t=${encodeURIComponent(token)}`;
}

async function read(env: Env, token: string): Promise<ActionPayload | string> {
  const p = await verify<ActionPayload>(token, env.ADMIN_ACTION_KEY);
  if (!p || !p.a || !p.s || !p.id) return 'Este enlace no es válido.';
  if (p.x < Date.now()) return 'Este enlace ha caducado. Hazlo desde Stripe o espera al próximo aviso.';
  if (await env.KV.get(`act:${p.id}`)) return 'Este enlace ya se ha usado.';
  return p;
}

export async function actionPage(req: Request, env: Env): Promise<Response> {
  const u = new URL(req.url);
  const token = req.method === 'POST' ? new URLSearchParams(await req.text()).get('t') ?? '' : u.searchParams.get('t') ?? '';
  const p = await read(env, token);
  if (typeof p === 'string') return page('es', 'Aviso', `<h1>Aviso</h1><p>${esc(p)}</p>`, 400);

  const st = stripe(env);
  const sub = await subscription(st, p.s);
  const who = metaMembers(sub.metadata).find((m) => m.slot === p.n);
  if (!who) return page('es', 'Aviso', '<h1>Aviso</h1><p>Esa persona ya no está en la cuota.</p>', 404);

  const label = LABEL[p.a];
  if (!label) return page('es', 'Aviso', '<h1>Aviso</h1><p>Este enlace no es válido.</p>', 400);
  if (req.method !== 'POST') {
    return page('es', label, `<h1>${esc(label)}</h1>
<p><b>${esc(who.name)}</b>${who.venue ? ` · ${esc(venueName(who.venue, 'es'))}` : ''}</p>
<p>${esc(explain(p.a))}</p>
<form method="post"><input type="hidden" name="t" value="${esc(token)}"><button type="submit">Confirmar</button></form>`);
  }

  await env.KV.put(`act:${p.id}`, '1', { expirationTtl: 50 * 86400 });
  const done = await apply(env, st, sub, who, p.a, 'email');
  const undo = UNDO[p.a] ? `<p>¿Te has equivocado? Puedes deshacerlo en el <a href="${esc(env.API_ORIGIN)}/panel/">panel</a>, en «Hecho hace poco».</p>` : '';
  return page('es', 'Hecho', `<h1>Hecho</h1><p class="ok">${esc(done)}</p>${undo}`);
}

function explain(a: ActionKind): string {
  switch (a) {
    case 'paper': return 'Marca la hoja de inscripción en papel de esta persona como recibida y firmada.';
    case 'keikogi_ordered': return 'Marca el keikogi de esta persona como pedido a la tienda. Sigue en Pendiente hasta que se le entregue.';
    case 'keikogi_received': return 'Marca que el keikogi de esta persona ha llegado de la tienda. Sigue en Pendiente hasta que se le entregue.';
    case 'keikogi': return 'Marca el keikogi de esta persona como entregado.';
    case 'sc_ok': return 'Marca el abono municipal como comprobado. La cuota no cambia.';
    case 'sc_no': return 'Pasa a esta persona a la cuota general desde el próximo cobro, recalcula el descuento familiar y avisa a la familia por correo.';
    case 'age': return 'Pasa a esta persona a la cuota de 17 años o más desde el próximo cobro, recalcula el descuento familiar, borra su fecha de nacimiento y avisa a la familia por correo.';
    default: return '';
  }
}

// The history the panel shows beside Stripe's own payments. Slots and dates
// only: names are resolved when it is read, so nothing personal is kept here.
export interface LogEntry { t: number; a: ActionKind; n?: number; by: string; amt?: number }
const LOG_TTL = 730 * 86400;

export async function history(env: Env, subId: string): Promise<LogEntry[]> {
  try { return JSON.parse((await env.KV.get(`log:${subId}`)) ?? '[]') as LogEntry[]; } catch { return []; }
}

async function record(env: Env, subId: string, e: LogEntry) {
  const all = (await history(env, subId)).slice(-49);
  all.push(e);
  await env.KV.put(`log:${subId}`, JSON.stringify(all), { expirationTtl: LOG_TTL });
  // The email buttons too: a mark made from an email can be a mistake as well,
  // and Pendiente's "Hecho hace poco" is where it is undone.
  if (e.by.includes('@') || e.by === 'email' || e.by.startsWith('app:')) await activity(env, { t: e.t, a: e.a, by: e.by, s: subId, n: e.n });
}

// Everything pressed in the panel or in an admin email, newest last: one list
// across every membership and the transition, for the maintainer's Actividad
// and for the marks Pendiente offers to undo.
export interface Activity { t: number; a: string; by: string; s?: string; h?: string; n?: number; who?: string }
const ACT = 'act:all';
export async function activities(env: Env): Promise<Activity[]> {
  try { return JSON.parse((await env.KV.get(ACT)) ?? '[]') as Activity[]; } catch { return []; }
}
export async function activity(env: Env, e: Activity) {
  const list = (await activities(env)).slice(-299);
  list.push(e);
  await env.KV.put(ACT, JSON.stringify(list), { expirationTtl: LOG_TTL });
}

const addSlot = (list: string | undefined, slot: number) =>
  [...new Set([...slots(list), `m${slot}`])].sort().join(',');
const dropSlot = (list: string | undefined, slot: number) =>
  slots(list).filter((s) => s !== `m${slot}`).join(',');

// `who` is the person the change is about; null for the two that are about
// the whole membership. `by` is the mailbox that made it, for the history.
export async function apply(env: Env, st: Stripe, sub: Stripe.Subscription, who: MetaMember | null, a: ActionKind, by = 'email', v = ''): Promise<string> {
  if (a === 'cash_paid') {
    const r = await collect(env, st, sub, by);
    await record(env, sub.id, { t: Date.now(), a, by, amt: r.total });
    return `Cobro en efectivo apuntado: ${money(r.total, 'es')}. La familia tiene el recibo.`;
  }
  // One press: the 3,50 € in the next payment, and the email that says so.
  if (a === 'debit_fee' || a === 'debit_undo') {
    const ctx = ctxFor(env, sub), was = Debit.debit(sub);
    const fee = a === 'debit_fee' ? await Debit.charge(st, sub, t(E.debit_fee.line, isLang(sub.metadata.lang) ? sub.metadata.lang : 'es')) : await Debit.undo(st, sub);
    await record(env, sub.id, { t: Date.now(), a, by, ...(fee ? { amt: fee } : {}) });
    if (ctx && fee && was) {
      const people = priced(sub.metadata, itemAmounts(sub));
      await (a === 'debit_fee' ? member.debitFee(ctx, { fee, dueMs: was.at, nextMs: periodEnd(sub), total: total(people) }) : member.debitFeeOff(ctx, { fee, dueMs: was.at }));
    }
    return a === 'debit_fee' ? `${money(fee, 'es')} en su próximo pago. La familia ya tiene el correo.`
      : fee ? `Quitados los ${money(fee, 'es')}. La familia ya tiene el correo.` : 'Deshecho: vuelve a estar por decidir.';
  }
  if (a === 'lang' && !isLang(v)) throw new Error('no such language');
  const done = a === 'lang' ? await setLang(st, sub, v as Lang) : await change(env, st, sub, who, a);
  await record(env, sub.id, { t: Date.now(), a, ...(who ? { n: who.slot } : {}), by });
  return done;
}

// The language a family is written to in. Every email of ours reads the
// membership's `lang` (src/context.ts); Stripe's own receipts and the page
// where they manage the fee read the customer's `preferred_locales`, which has
// no Catalan, so those are in Spanish for a Catalan family.
export async function setLang(st: Stripe, sub: Stripe.Subscription, lang: Lang): Promise<string> {
  // The membership last: it is the one read to know whether this was done, so
  // a failure half way is mended by asking again.
  const cust = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
  await st.customers.update(cust, { preferred_locales: [t(M.stripe_locale, lang)], metadata: { lang } });
  await st.subscriptions.update(sub.id, { metadata: { lang } });
  return `Correos en ${LANG_LABEL[lang]} desde ahora.`;
}

async function change(env: Env, st: Stripe, sub: Stripe.Subscription, who: MetaMember | null, a: ActionKind): Promise<string> {
  const meta: Meta = { ...sub.metadata };
  if (a === 'cash_receipt') {
    await resend(env, st, sub);
    return 'Recibo enviado otra vez.';
  }
  // Changing how a family pays takes effect on the day that method's month
  // starts, and the daily job does it (src/cron.ts): to cash on the 1st; to
  // card on the 5th, once the family has given the card on Stripe's page.
  if (a === 'to_cash') {
    await st.subscriptions.update(sub.id, { metadata: { method_next: 'cash' } });
    return 'Pasa a efectivo desde el próximo día 1.';
  }
  if (a === 'to_card') {
    await sendCardLink(env, sub);
    return 'Enlace enviado a la familia para dar la tarjeta o la cuenta.';
  }
  if (a === 'method_keep') {
    await st.subscriptions.update(sub.id, { metadata: { method_next: '' } });
    return 'Cambio de forma de pago anulado.';
  }
  if (a === 'debit_waive') {
    await Debit.waive(st, sub);
    return 'Lo asume el dojo. La familia no paga nada de más.';
  }
  if (a === 'withdraw') {
    const r = await settle(env, st, sub);
    return `Desistimiento resuelto: devueltos ${money(r.total, 'es')}.`;
  }
  if (a === 'leave') {
    const q = await settleLeave(env, st, sub);
    return `Baja hecha: devueltos ${money(q.refund, 'es')}.`;
  }
  if (a === 'withdraw_dismiss') {
    await st.subscriptions.update(sub.id, { metadata: { withdrawal_at: '' } });
    return 'Desistimiento quitado de la lista.';
  }
  if (a === 'cancel' || a === 'resume') {
    // The family's own email comes from the webhook (customer.subscription
    // .updated), the same one a cancellation in Stripe's portal sends.
    await st.subscriptions.update(sub.id, { cancel_at_period_end: a === 'cancel' });
    return a === 'cancel' ? `Baja hecha: la cuota termina el ${date(periodEnd(sub), 'es')}.` : 'Baja anulada: la cuota sigue.';
  }
  if (!who) throw new Error(`${a} needs a person`);
  if (a === 'paper' || a === 'paper_undo') {
    const list = a === 'paper' ? dropSlot(meta.paper_due, who.slot) : addSlot(meta.paper_due, who.slot);
    await st.subscriptions.update(sub.id, { metadata: { paper_due: list } });
    return a === 'paper' ? `Hoja de ${who.name}: recibida.` : `Hoja de ${who.name}: otra vez por recoger.`;
  }
  // Bought from the shop, still to be handed over. Kept in its own list, which
  // handing it over leaves alone: undoing the handover brings back "ordered".
  if (a === 'keikogi_ordered' || a === 'keikogi_ordered_undo') {
    if (!slots(meta.keikogi_due).includes(`m${who.slot}`)) throw new Error('no keikogi due');
    const list = a === 'keikogi_ordered' ? addSlot(meta.keikogi_ordered, who.slot) : dropSlot(meta.keikogi_ordered, who.slot);
    // back to "to be ordered", it cannot have arrived
    await st.subscriptions.update(sub.id, { metadata: { keikogi_ordered: list, ...(a === 'keikogi_ordered' ? {} : { keikogi_received: dropSlot(meta.keikogi_received, who.slot) }) } });
    return a === 'keikogi_ordered' ? `Keikogi de ${who.name}: pedido.` : `Keikogi de ${who.name}: otra vez por pedir.`;
  }
  if (a === 'keikogi_received' || a === 'keikogi_received_undo') {
    if (!slots(meta.keikogi_due).includes(`m${who.slot}`)) throw new Error('no keikogi due');
    const got = a === 'keikogi_received';
    await st.subscriptions.update(sub.id, { metadata: {
      keikogi_received: got ? addSlot(meta.keikogi_received, who.slot) : dropSlot(meta.keikogi_received, who.slot),
      // what arrived was ordered, whether or not anybody pressed it
      ...(got ? { keikogi_ordered: addSlot(meta.keikogi_ordered, who.slot) } : {})
    } });
    return got ? `Keikogi de ${who.name}: recibido.` : `Keikogi de ${who.name}: otra vez por recibir.`;
  }
  if (a === 'keikogi_undo') {
    // Somebody this membership gives none to (they had theirs before) reads as
    // delivered; undoing that would promise them a second one.
    if ('keikogi_for' in meta && !slots(meta.keikogi_for).includes(`m${who.slot}`)) throw new Error('no keikogi to undo');
    await st.subscriptions.update(sub.id, { metadata: { keikogi_due: addSlot(meta.keikogi_due, who.slot),
      keikogi: meta.keikogi === 'delivered' ? meta.keikogi_was || 'ready' : meta.keikogi ?? 'ready', keikogi_was: '' } });
    return `Keikogi de ${who.name}: otra vez por entregar.`;
  }
  if (a === 'sc_undo') {
    await st.subscriptions.update(sub.id, { metadata: encodeMember({ ...who, sc: 'pending' }) });
    return `Abono de ${who.name}: otra vez por comprobar.`;
  }
  if (a === 'keikogi') {
    const left = slots(meta.keikogi_due).filter((s) => s !== `m${who.slot}`);
    await st.subscriptions.update(sub.id, { metadata: { keikogi_due: left.join(','), keikogi: left.length ? meta.keikogi : 'delivered',
      ...(left.length ? {} : { keikogi_was: meta.keikogi ?? '' }) } });
    return `Keikogi de ${who.name}: entregado.${left.length ? ` Quedan ${left.length}.` : ' No queda ninguno.'}`;
  }
  if (a === 'sc_ok') {
    await st.subscriptions.update(sub.id, { metadata: encodeMember({ ...who, sc: 'verified' }) });
    return `Abono de ${who.name}: comprobado.`;
  }
  // The two that change the price: recompute the household with the shared
  // engine, swap the items from the next charge, and tell the family.
  const people = metaMembers(meta).map((m) => (m.slot !== who.slot ? m
    : a === 'age' ? { ...m, cat: 'adult' as const, bym: null }
    : { ...m, rate: 'general' as const, venue: null, sc: null }));
  const { before, after } = await rehouse(env, st, sub, people);
  return told(env, sub, meta, who, a, before, after);
}

async function told(env: Env, sub: Stripe.Subscription, meta: Meta, who: MetaMember, a: ActionKind,
  before: ReturnType<typeof priced>, after: ReturnType<typeof priced>): Promise<string> {
  const ctx = ctxFor(env, sub);
  if (ctx) {
    if (a === 'age') {
      const b = before.find((x) => x.slot === who.slot)!;
      const n = after.find((x) => x.slot === who.slot)!;
      await member.ageChange(ctx, {
        person: who.name.split(' ')[0], fromMs: periodEnd(sub), before: b.amount, after: n.amount,
        totalBefore: total(before), totalAfter: total(after), period: meta.period as never
      });
    } else {
      await member.planChange(ctx, {
        fromMs: periodEnd(sub), before: { people: before, period: meta.period as never },
        after: { people: after, period: meta.period as never }, keikogiNote: false
      });
    }
  }
  const unit = periodUnit(meta.period, 'es');
  return `${who.name}: ${a === 'age' ? 'cuota de 17 o más' : 'cuota general'} desde el próximo cobro. Total ${money(total(before), 'es')} → ${money(total(after), 'es')} ${unit}. La familia ya tiene el correo.`;
}

// What a price change would do, without doing it: for the panel's
// confirmation, which shows the amounts before anybody presses anything.
export function preview(sub: Stripe.Subscription, who: MetaMember, a: 'age' | 'sc_no') {
  const meta = sub.metadata;
  const before = priced(meta, itemAmounts(sub));
  const people = metaMembers(meta).map((m) => (m.slot !== who.slot ? m
    : a === 'age' ? { ...m, cat: 'adult' as const, bym: null }
    : { ...m, rate: 'general' as const, venue: null, sc: null }));
  const res = Pricing.price({ period: meta.period, members: asMembers(people) }, CATALOG);
  const after = people.map((p, i) => ({ ...p, kind: res.perMember[i].kind, amount: res.perMember[i].amount }));
  return { before, after };
}

// Re-price a household on the same billing period and replace the
// subscription's items from the next charge on, with no proration: the period
// already paid stays as it was. Used by the admin buttons, the plan CLI and
// the automatic age change.
export async function rehouse(_env: Env, st: Stripe, sub: Stripe.Subscription, people: MetaMember[]) {
  const meta = sub.metadata;
  const before = priced(meta, itemAmounts(sub));
  const res = Pricing.price({ period: meta.period, members: asMembers(people) }, CATALOG);
  const ids = await priceIds(st, res.lineItems.map((l) => l.lookupKey));
  const newMeta: Meta = { catalog_version: CATALOG.version };
  people.forEach((p, i) => Object.assign(newMeta, encodeMember({ ...p, kind: res.perMember[i].kind })));
  await st.subscriptions.update(sub.id, {
    items: [
      ...sub.items.data.map((it) => ({ id: it.id, deleted: true as const })),
      ...res.lineItems.map((l) => ({ price: ids[l.lookupKey], quantity: l.quantity }))
    ],
    proration_behavior: 'none',
    metadata: newMeta
  });
  const after = people.map((p, i) => ({ ...p, kind: res.perMember[i].kind, amount: res.perMember[i].amount }));
  return { before, after };
}

// Spec 8.3's optional mode: AUTO_AGE_UPGRADE=true makes the monthly job do
// what the "age" button does, unattended.
export const autoAge = (env: Env) => flag(env.AUTO_AGE_UPGRADE);

// The next of the three steps for one person: ordered, received, handed over.
export function nextKeikogi(meta: Stripe.Metadata, slot: number): { a: ActionKind; label: string; say: string } {
  const has = (list: string | undefined) => slots(list).includes(`m${slot}`);
  if (has(meta.keikogi_received)) return { a: 'keikogi', label: 'Entregado', say: 'Ya está en el dojo: dáselo.' };
  if (has(meta.keikogi_ordered)) return { a: 'keikogi_received', label: 'Recibido', say: 'Pedido: márcalo cuando llegue.' };
  return { a: 'keikogi_ordered', label: 'Pedido', say: 'Por pedir. La altura está en el correo de su inscripción.' };
}

export async function notifyKeikogiReady(env: Env, st: Stripe, sub: Stripe.Subscription) {
  const people = metaMembers(sub.metadata);
  const due = slots(sub.metadata.keikogi_due);
  const who = people.filter((p) => due.includes(`m${p.slot}`));
  if (!who.length) return;
  const ctx = ctxFor(env, sub);
  if (ctx) await member.keikogiReady(ctx, who.map((p) => p.name.split(' ')[0]));
  // Each one's next step: to be ordered, or ordered already and to be handed over.
  const items = await Promise.all(who.map(async (p) => {
    const n = nextKeikogi(sub.metadata, p.slot);
    return { title: `Keikogi para ${p.name}`, sub: n.say, action: { label: n.label, href: await actionUrl(env, n.a, sub.id, p.slot) } };
  }));
  const { todo, dashboard } = await import('./email/admin.ts');
  await admin(env, `Keikogi: ya toca el de ${who.map((p) => p.name.split(' ')[0]).join(', ')}`, 'Keikogi', [
    B.h('Ya toca el keikogi'),
    B.p('Se ha cobrado el primer periodo completo y han pasado los 14 días para desistir. La familia ya tiene un correo que lo dice. Márcalo según avance: Pedido, Recibido y Entregado.'),
    todo(items),
    B.button('Abrir en el panel', `${env.API_ORIGIN}/panel/miembros?id=${sub.id}`),
    B.small(`O <a href="${dashboard(env, `subscriptions/${sub.id}`)}">en Stripe</a>.`)
  ], 'keikogi');
  await st.subscriptions.update(sub.id, { metadata: { keikogi: 'ready' } });
}
