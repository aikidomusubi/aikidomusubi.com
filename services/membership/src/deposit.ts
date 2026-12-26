// Cash, from the dojo to the bank (26 December 2026).
//
// Two things to remember every month, in the panel, in the members' app and by
// email. Both exist only in a month with cash in it:
//
//   collect   from the 1st to the 5th: who has to pay in cash, and how much
//   deposit   from the 5th, once everybody who had to pay that day has, or
//             else from the 6th: the cash received has to be taken to the
//             bank. It stays on the list until somebody presses Ingresado.
//
// What was received is Stripe's own record: every cash payment is an invoice
// marked paid outside Stripe (src/cash.ts), and cash handed back is a credit
// note. KV keeps only the deposits: when, how much, who marked it and WHICH
// payments were in it. Whatever is in no deposit is still in the box, so a
// late payment is never lost and never counted twice: it waits for the next
// month's reminder.
import type Stripe from 'stripe';
import type { Env } from './env.ts';
import { date, esc, isoDay, madrid, money } from './data.ts';
import { log } from './http.ts';
import { Pricing } from './pricing.ts';
import { invoiceSub, isCash, isLate, payByMs } from './cash.ts';
import { admin, B, todo } from './email/admin.ts';
import { family, isCurrent, isFormer, type Family } from './panel/model.ts';

const DEPOSITS = 'cash:bank';
const OPEN = 'cash:task';
const DAY = 86400000;
const WINDOW = 200;          // days of cash payments read from Stripe
const KEEP = 800;            // days of deposits kept: longer than WINDOW, or an old payment would come back

const cents = (n: number) => Math.round(n * 100) / 100;
const monthOf = (ms: number) => isoDay(ms).slice(0, 7);
const idOf = (x: string | { id: string } | null | undefined) => (typeof x === 'string' ? x : x?.id ?? null);

// One cash payment received, or (negative) cash handed back.
export interface Cash { id: string; customer: string | null; at: number; amount: number }
export interface Deposit { id: string; at: number; by: string; amount: number; items: string[] }

// ---------------------------------------------------------------------------
// Who has to pay
// ---------------------------------------------------------------------------
export interface Due { sub: string; name: string; holder: string; amount: number; by: number; late: boolean; first: boolean }

// `open`: the open invoices of every membership. A family that missed a month
// owes both, and Cobrado collects both, so both are in the amount.
//
// On the morning of the 1st Stripe is still making the invoices: a draft
// counts, and so does a membership whose new period is about to begin.
export function due(subs: Stripe.Subscription[], open: Stripe.Invoice[], now: number): Due[] {
  const out: Due[] = [];
  for (const s of subs) {
    if (!isCurrent(s) || !isCash(s)) continue;
    const f = family(s, now);
    const of = (amount: number, inv: Stripe.Invoice | null) => {
      const by = inv ? payByMs(inv) : Date.parse(`${monthOf(now)}-${String(Pricing.CASH.by).padStart(2, '0')}T12:00:00Z`);
      out.push({ sub: s.id, name: f.name, holder: f.holder, amount: cents(amount), by, late: Boolean(inv && isLate(inv, now)), first: inv?.billing_reason === 'subscription_create' });
    };
    const mine = open.filter((i) => invoiceSub(i) === s.id && i.amount_remaining > 0).sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
    const last = s.latest_invoice && typeof s.latest_invoice !== 'string' ? s.latest_invoice : null;
    const draft = last?.status === 'draft' && last.amount_due > 0 ? last : null;
    const coming = !draft && monthOf(f.next) === monthOf(now) && madrid(f.next).d === Pricing.CASH.day && !(f.endsAt != null && f.endsAt <= f.next) ? f.total : 0;
    const more = draft ? draft.amount_due / 100 : coming;
    if (mine.length || more) of(mine.reduce((t, i) => t + i.amount_remaining, 0) / 100 + more, mine[0] ?? draft);
  }
  return out.sort((a, b) => a.by - b.by || a.name.localeCompare(b.name, 'es'));
}

// ---------------------------------------------------------------------------
// What is in the box
// ---------------------------------------------------------------------------
export interface Box {
  open: boolean;             // time to take it to the bank
  total: number;
  items: Cash[];             // in no deposit yet, oldest first
  deposits: Deposit[];       // newest first
}

// `always`: the panel's invented families, which must show it on any date.
export function box(all: Cash[], deposits: Deposit[], dues: Pick<Due, 'by' | 'late'>[], now: number, always = false): Box {
  const done = new Set(deposits.flatMap((d) => d.items));
  const items = all.filter((x) => !done.has(x.id)).sort((a, b) => a.at - b.at);
  const total = cents(items.reduce((s, x) => s + x.amount, 0));
  const d = madrid(now).d, last = Pricing.CASH.by, month = monthOf(now);
  // The day the reminder last began: this month's 5th, or last month's.
  const begun = d >= last ? month : monthOf(Date.parse(`${month}-01T12:00:00Z`) - DAY);
  const since = `${begun}-${String(last).padStart(2, '0')}`;
  const wait = d === last && dues.some((x) => !x.late && isoDay(x.by) === isoDay(now));
  const taken = deposits.some((x) => isoDay(x.at) >= since);
  // From the 1st to the 4th only what last month left behind.
  const old = d >= last || items.some((x) => monthOf(x.at) < month);
  return { open: total > 0 && !taken && (always || (old && !wait)), total, items, deposits: [...deposits].sort((a, b) => b.at - a.at) };
}

export async function deposits(env: Env): Promise<Deposit[]> {
  try { return JSON.parse((await env.KV.get(DEPOSITS)) ?? '[]') as Deposit[]; } catch { return []; }
}

// Ingresado. `amount` is what the page showed: if somebody has paid since, or
// was given money back, nothing is marked and the page says so.
export async function bank(env: Env, b: Box, amount: string, by: string, now = Date.now()): Promise<'banked' | 'changed' | 'gone'> {
  if (!b.open) return 'gone';
  if (b.total.toFixed(2) !== amount) return 'changed';
  const list = await deposits(env);
  const had = new Set(list.flatMap((d) => d.items));
  if (b.items.some((x) => had.has(x.id))) return 'gone';
  list.push({ id: `d${now.toString(36)}`, at: now, by, amount: b.total, items: b.items.map((x) => x.id) });
  await env.KV.put(DEPOSITS, JSON.stringify(list.filter((d) => now - d.at < KEEP * DAY)));
  await env.KV.put(OPEN, '0');
  return 'banked';
}

// Deshacer: its payments are back in the box.
export async function unbank(env: Env, id: string): Promise<'unbanked' | 'gone'> {
  const list = await deposits(env);
  if (!list.some((d) => d.id === id)) return 'gone';
  await env.KV.put(DEPOSITS, JSON.stringify(list.filter((d) => d.id !== id)));
  await env.KV.put(OPEN, '1');
  return 'unbanked';
}

// Is there a deposit to make, as last worked out? For the menu's number.
export const waiting = async (env: Env): Promise<number> => ((await env.KV.get(OPEN)) === '1' ? 1 : 0);

// ---------------------------------------------------------------------------
// Reading Stripe
// ---------------------------------------------------------------------------
export async function openInvoices(st: Stripe): Promise<Stripe.Invoice[]> {
  const out: Stripe.Invoice[] = [];
  for await (const i of st.invoices.list({ status: 'open', limit: 100 })) out.push(i);
  return out;
}

export async function received(st: Stripe, now: number): Promise<Cash[]> {
  const created = { gte: Math.floor((now - WINDOW * DAY) / 1000) };
  const out: Cash[] = [];
  await Promise.all([
    (async () => {
      for await (const i of st.invoices.list({ status: 'paid', created, limit: 100 })) {
        if (i.metadata?.cash !== 'true' || !(i.amount_paid > 0)) continue;
        out.push({ id: i.id!, customer: idOf(i.customer), at: Date.parse(i.metadata.cash_at ?? '') || (i.status_transitions?.paid_at ?? i.created) * 1000, amount: i.amount_paid / 100 });
      }
    })(),
    // Only the part "outside Stripe" is cash (src/instructors.ts, moves).
    (async () => {
      for await (const n of st.creditNotes.list({ created, limit: 100 })) {
        if (n.status !== 'void' && n.out_of_band_amount) out.push({ id: n.id, customer: idOf(n.customer), at: n.created * 1000, amount: -n.out_of_band_amount / 100 });
      }
    })()
  ]);
  return out;
}

export interface Source { subs: Stripe.Subscription[]; open: () => Promise<Stripe.Invoice[]>; cash: () => Promise<Cash[]>; always?: boolean }
export const fromStripe = (st: Stripe, subs: Stripe.Subscription[], now: number): Source => ({ subs, open: () => openInvoices(st), cash: () => received(st, now) });

export interface View { due: Due[]; box: Box }
export async function view(env: Env, src: Source, now = Date.now()): Promise<View> {
  const [open, cash, kept] = await Promise.all([src.open(), src.cash(), deposits(env)]);
  const d = due(src.subs, open, now);
  const b = box(cash, kept, d, now, src.always);
  const flag = b.open ? '1' : '0';
  if (((await env.KV.get(OPEN)) ?? '0') !== flag) await env.KV.put(OPEN, flag);
  return { due: d, box: b };
}

// Whose payment it was. A family that has left still has its name.
export function names(subs: Stripe.Subscription[], now = Date.now()): (customer: string | null) => Pick<Family, 'name' | 'holder' | 'id'> | null {
  const fams = subs.filter((s) => isCurrent(s) || isFormer(s)).map((s) => family(s, now)).sort((a, b) => Number(Boolean(b.ended)) - Number(Boolean(a.ended)));
  const by = new Map(fams.map((f) => [f.customerId, f]));
  return (c) => (c ? by.get(c) ?? null : null);
}

// ---------------------------------------------------------------------------
// The emails, one of each a month
// ---------------------------------------------------------------------------
const m = (n: number) => money(n, 'es');
const short = (ms: number) => date(ms, 'es', false);

export async function daily(env: Env, st: Stripe, now: number) {
  try {
    const subs: Stripe.Subscription[] = [];
    for await (const s of st.subscriptions.list({ status: 'all', limit: 100, expand: ['data.customer', 'data.latest_invoice'] })) if (s.metadata?.signup_id) subs.push(s);
    const v = await view(env, fromStripe(st, subs, now), now);
    const month = monthOf(now);
    const once = async (kind: string, send: () => Promise<void>) => {
      const key = `cash:mail:${kind}:${month}`;
      if (await env.KV.get(key)) return;
      await send();
      await env.KV.put(key, '1', { expirationTtl: 60 * 86400 });
      log({ job: 'cashbox', outcome: kind });
    };
    if (madrid(now).d <= Pricing.CASH.by && v.due.length) await once('collect', () => collectMail(env, v.due));
    // From the 1st to the 4th it is last month's, already told; this month's email is still to come.
    if (v.box.open && madrid(now).d >= Pricing.CASH.by) await once('deposit', () => depositMail(env, v, names(subs, now)));
  } catch (e) {
    log({ job: 'cashbox', outcome: 'error', error: (e as Error).message?.slice(0, 200) });
  }
}

async function collectMail(env: Env, list: Due[]) {
  const total = cents(list.reduce((s, d) => s + d.amount, 0));
  await admin(env, `Efectivo por cobrar hasta el día ${Pricing.CASH.by}: ${m(total)}`, 'Efectivo', [
    B.h('Cuotas en efectivo de este mes'),
    B.p(`${list.length === 1 ? 'Una familia paga' : `${list.length} familias pagan`} en el dojo del día 1 al ${Pricing.CASH.by}. En total, <b>${m(total)}</b>. Cuando te paguen, pulsa <b>Cobrado</b> en el panel.`),
    todo(list.map((d) => ({ title: `${d.name}: ${m(d.amount)}`, sub: `${d.late ? 'Con retraso: tocaba hasta el' : 'Hasta el'} ${short(d.by)}`,
      action: { label: 'Abrir', href: `${env.API_ORIGIN}/panel/miembros?id=${d.sub}` } }))),
    B.small('Cuando esté todo cobrado te avisaremos para que lleves el dinero al banco.')
  ], 'cash_collect');
}

async function depositMail(env: Env, v: View, who: ReturnType<typeof names>) {
  const b = v.box;
  await admin(env, `Ingresar efectivo en el banco: ${m(b.total)}`, 'Efectivo', [
    B.h('Toca llevar el efectivo al banco'),
    B.p(`Ingresa <b>${m(b.total)}</b> en la cuenta de la asociación. Después entra en el panel y pulsa <b>Ingresado</b>.`),
    todo([{ title: `Ingresar efectivo: ${m(b.total)}`, sub: b.items.map((x) => `${who(x.customer)?.name ?? 'Sin nombre'}, ${m(x.amount)}`).join(' · '),
      action: { label: 'Abrir el panel', href: `${env.API_ORIGIN}/panel/` } }]),
    ...(v.due.length ? [B.p(`Todavía no han pagado: ${v.due.map((d) => `${esc(d.name)}, ${m(d.amount)}`).join('; ')}. Lo que llegue después va en el ingreso del mes que viene.`)] : []),
    B.small('Mientras no pulses Ingresado, sigue saliendo en Pendiente.')
  ], 'cash_deposit');
}
