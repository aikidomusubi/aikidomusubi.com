// /panel/ — the dojo's back office (approved in docs/mockups/panel-cuotas.html,
// 15 October 2026). For the volunteer who looks after the memberships: what is
// to do, who our members are, and one family in detail. It replaces editing
// Stripe metadata by hand; money itself stays in Stripe, one button away.
//
//   GET  /panel/              Pendiente: the to-do list
//   GET  /panel/miembros      the members, search, filters; ?id= opens one
//   GET/POST /panel/instructores  what each instructor is paid (../instructors.ts)
//   GET /panel/instructores/extracto  one month's statement, to print
//   POST /panel/efectivo      the cash is in the bank, or Deshacer (../deposit.ts)
//   GET  /panel/dinero        payouts to the bank, month by month, forecast (../bank.ts)
//   GET  /panel/dinero/comisiones, /panel/dinero/movimientos   Stripe's fees; every movement
//   GET  /panel/ayuda         questions and answers
//   GET  /panel/confirmar     the confirmation for a change that costs money
//   POST /panel/accion        do it, then back to where it was pressed
//   GET/POST /panel/entrar    the email form; POST /panel/codigo the code
//   POST /panel/salir         sign out
//   GET/POST /panel/transicion  current members moving over (./transition.ts)
//   GET  /panel/registro      the maintainer only: the member register, its sync, the activity
//
// Nothing is stored here but sessions, login codes and a short history of who
// pressed what. The members are read from Stripe on every page.
import type Stripe from 'stripe';
import type { Env } from '../env.ts';
import { isLive } from '../env.ts';
import { money } from '../data.ts';
import { log, readBody } from '../http.ts';
import { members as metaMembers } from '../meta.ts';
import { ACTIONS, ASKS_FIRST, WHOLE, activities, activity, apply, history, preview, type ActionKind } from '../actions.ts';
import { total } from '../household.ts';
import { stripe, subscription } from '../stripe.ts';
import { checkCode, endSession, isSuper, sameOrigin, sendCode, session, startSession, users, type Session } from './auth.ts';
import { RECENT_DAYS, family, isCurrent, isFormer, linkReturning, recentMarks, tasks, toDo, type Family } from './model.ts';
import { refundFor } from '../refund.ts';
import { pendingPayment, withdrawalAt } from '../withdraw.ts';
import { demoBank, demoLeave, demoMoves, demoRefund } from './demo.ts';
import { leaveQuote } from '../leave.ts';
import { cost } from '../debitfee.ts';
import { invoicePeriod, openInvoices } from '../cash.ts';
import { APP_JS, FILTERS, peopleIn, type Nav, confirmPage, helpPage, loginPage, membersPage, messagePage, pendingPage, registerPage, setStripeBase, shell, vistaOf, type Filter, type Flash } from './views.ts';
import { demoSubscriptions } from './demo.ts';
import { font } from './fonts.ts';
import { transitionAct, transitionPage } from './transition.ts';
import { ids as rosterIds } from '../roster.ts';
import * as Reg from '../register.ts';
import * as Ins from '../instructors.ts';
import * as Bank from '../bank.ts';
import * as Deposit from '../deposit.ts';
import { depositGroup, depositRow, depositToast } from './deposit.ts';
import { bankPage, feesPage, movesPage } from './bank.ts';
import { dueGroup, extractPage, insToast, instructorsPage } from './instructors.ts';

const HEADERS = {
  'x-content-type-options': 'nosniff',
  // same-origin, not no-referrer: see sameOrigin() in auth.ts.
  'referrer-policy': 'same-origin',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; img-src 'self' data:; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
};

const html = (body: string, status = 200, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...HEADERS, ...extra } });
// What a refused POST shows: never a bare "Forbidden" to a volunteer.
const refused = (test: boolean) => html(shell({ title: 'Aviso', tab: null, user: null, test,
  body: messagePage('No se ha podido hacer', 'La página había caducado, o el envío no venía del panel. Vuelve a empezar desde el panel.') }), 403);
const go = (to: string, extra: Record<string, string> = {}) =>
  new Response(null, { status: 303, headers: { location: to, ...HEADERS, ...extra } });

// Without a Stripe key on a local `wrangler dev`, the panel shows invented
// families, so it can be looked at and checked without an account.
const demo = (env: Env) => env.ENVIRONMENT === 'dev' && !env.STRIPE_SECRET_KEY;

async function load(env: Env): Promise<Stripe.Subscription[]> {
  if (demo(env)) return demoSubscriptions(Date.now());
  const st = stripe(env);
  const out: Stripe.Subscription[] = [];
  for await (const s of st.subscriptions.list({ status: 'all', limit: 100, expand: ['data.customer', 'data.default_payment_method', 'data.latest_invoice'] })) {
    if (isCurrent(s) || isFormer(s)) out.push(s);
  }
  return out;
}

// What the instructors are owed, from the same memberships the page has read.
const insView = (env: Env, subs: Stripe.Subscription[], missing: string[]) => Ins.view(env, demo(env)
  ? { subs, moves: async (ids) => demoMoves(subs, Date.now()).filter((v) => ids.includes(v.sub)), start: '2020-01' }
  : { subs, moves: (ids) => Ins.moves(stripe(env), ids, missing) });

// The cash: who has to pay, and what is to be taken to the bank.
const cashView = (env: Env, subs: Stripe.Subscription[], now: number) => Deposit.view(env, demo(env) ? {
  subs, always: true,
  open: async () => subs.map((s) => ({ ...(s.latest_invoice as Stripe.Invoice), subscription: s.id }) as unknown as Stripe.Invoice).filter((i) => i.status === 'open'),
  cash: async () => {
    const cash = new Map(subs.filter((s) => s.metadata.method === 'cash').map((s) => [s.id, (s.customer as Stripe.Customer).id]));
    return demoMoves(subs, now).filter((v) => cash.has(v.sub) && now - v.at < 35 * 86400000).map((v) => ({ id: `in_${v.sub}_${v.at}`, customer: cash.get(v.sub)!, at: v.at, amount: v.amount }));
  }
} : Deposit.fromStripe(stripe(env), subs, now), now);

async function one(env: Env, id: string): Promise<Stripe.Subscription | null> {
  if (!/^sub_[A-Za-z0-9]{6,64}$/.test(id)) return null;
  if (demo(env)) return demoSubscriptions(Date.now()).find((s) => s.id === id) ?? null;
  try {
    const s = await subscription(stripe(env), id);
    return s.metadata?.signup_id ? s : null;
  } catch { return null; }
}

function flashFrom(u: URL, fams: Family[]): Flash | null {
  if (u.searchParams.get('error')) return { a: 'error', error: true };
  const a = u.searchParams.get('hecho');
  if (!a) return null;
  const fam = fams.find((f) => f.id === (u.searchParams.get('s') ?? u.searchParams.get('id')));
  const n = Number(u.searchParams.get('n'));
  return { a, fam, person: fam?.people.find((p) => p.slot === n) ?? null };
}

export async function panel(req: Request, env: Env): Promise<Response> {
  const u = new URL(req.url);
  const path = u.pathname.replace(/\/+$/, '') || '/panel';
  setStripeBase(isLive(env));
  const test = !isLive(env);

  if (path === '/panel/app.js') {
    return new Response(APP_JS, { headers: { 'content-type': 'text/javascript; charset=utf-8', ...HEADERS } });
  }

  const face = /^\/panel\/f\/([a-z-]+)\.woff2$/.exec(path);
  const bytes = face && font(face[1]!);
  if (bytes) return new Response(bytes, { headers: { ...HEADERS, 'content-type': 'font/woff2', 'cache-control': 'public, max-age=604800' } });

  // ---- signing in ---------------------------------------------------------
  if (path === '/panel/entrar') {
    if (req.method === 'POST') {
      if (!sameOrigin(req)) return refused(test);
      const body = await readBody(req);
      const email = (body?.email ?? '').trim();
      if (!email.includes('@')) return html(shell({ title: 'Entrar', tab: null, user: null, test, body: loginPage('email', { email, error: 'Escribe un correo completo.' }) }), 422);
      try { await sendCode(req, env, email); } catch (e) { log({ route: 'panel/entrar', outcome: 'send_error', error: (e as Error).message?.slice(0, 200) }); }
      return html(shell({ title: 'Código', tab: null, user: null, test, body: loginPage('code', { email }) }));
    }
    if (await session(req, env)) return go('/panel/');
    return html(shell({ title: 'Entrar', tab: null, user: null, test, body: loginPage('email') }));
  }
  if (path === '/panel/codigo' && req.method === 'POST') {
    if (!sameOrigin(req)) return refused(test);
    const body = await readBody(req);
    const email = body?.email ?? '';
    if (await checkCode(req, env, email, body?.code ?? '')) {
      log({ route: 'panel/codigo', outcome: 'signed_in' });
      const by = email.trim().toLowerCase();
      const cookie = await startSession(env, by);
      // On the maintainer's Actividad list, so a sign-in nobody recognises is
      // seen. Losing the line must not keep anybody out.
      try { await activity(env, { t: Date.now(), a: 'signed_in', by }); } catch { log({ route: 'panel/codigo', outcome: 'activity_error' }); }
      return go('/panel/', { 'set-cookie': cookie });
    }
    log({ route: 'panel/codigo', outcome: 'refused' });
    return html(shell({ title: 'Código', tab: null, user: null, test,
      body: loginPage('code', { email, error: 'Ese código no es correcto o ha caducado. Revísalo, o vuelve a empezar para recibir otro.' }) }), 401);
  }

  const user = await session(req, env);
  if (path === '/panel/salir' && req.method === 'POST') {
    if (!sameOrigin(req)) return refused(test);
    return go('/panel/entrar', { 'set-cookie': await endSession(env, user) });
  }
  if (!user) return go('/panel/entrar');

  // ---- doing something ----------------------------------------------------
  if (path === '/panel/accion' && req.method === 'POST') return act(req, env, user);

  // ---- the transition: KV only, no Stripe ----------------------------------
  const transition = (await rosterIds(env)).length > 0;
  const sheet = isSuper(user) && env.REGISTER_SHEET_ID ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(env.REGISTER_SHEET_ID)}/edit` : null;
  // The menu, the same way on every signed-in page.
  const navOf = async (fams: Family[] | null, review?: number): Promise<Nav> => ({
    counts: fams ? { pending: toDo(tasks(fams)).length + await Ins.waiting(env) + await Deposit.waiting(env), members: peopleIn(fams) } : null,
    instructors: await Ins.shown(env),
    review: review ?? (isSuper(user) ? await Reg.waiting(env) : 0),
    transition, sheet
  });
  if (path === '/panel/transicion') {
    if (req.method === 'POST') {
      if (!sameOrigin(req)) return refused(test);
      return go((await transitionAct(req, env, user)).to);
    }
    // The page itself needs only KV; the menu's numbers need Stripe, and a
    // Stripe that does not answer costs the badges, never the page.
    let current: Family[] | null = null;
    try { current = (await load(env)).filter(isCurrent).map((s) => family(s)); } catch { current = null; }
    return html(shell({ title: 'Transición', tab: 't', user, test, nav: await navOf(current),
      body: await transitionPage(env, user, Date.now(), u.searchParams.get('r'), u.searchParams.get('h')) }));
  }

  // ---- pages --------------------------------------------------------------
  let subs: Stripe.Subscription[];
  try {
    subs = await load(env);
  } catch (e) {
    log({ route: path, outcome: 'stripe_error', error: (e as Error).message?.slice(0, 200) });
    return html(shell({ title: 'Aviso', tab: null, user, test, nav: await navOf(null),
      body: messagePage('Stripe no contesta', 'No se han podido leer las cuotas. Vuelve a cargar la página en un momento.') }), 502);
  }
  const fams = subs.filter(isCurrent).map((s) => family(s));
  const former = subs.filter(isFormer).map((s) => family(s));
  linkReturning(fams, former);
  const all = [...fams, ...former];
  // ---- the cash ------------------------------------------------------------
  // Read where it is shown. A Stripe that fails here costs Pendiente its
  // reminder for one load, never the page.
  let cashbox: Deposit.View | null = null;
  if (path === '/panel' || path === '/panel/efectivo' || path === '/panel/miembros') {
    try { cashbox = await cashView(env, subs, Date.now()); } catch (e) {
      log({ route: path, outcome: 'cash_error', error: (e as Error).message?.slice(0, 200) });
    }
    // A family that missed a month owes both, and Cobrado collects both.
    for (const f of fams) {
      const d = cashbox?.due.find((x) => x.sub === f.id);
      if (f.cashDue && d) f.cashDue = { ...f.cashDue, amount: d.amount, by: d.by, late: d.late };
    }
  }
  if (path === '/panel/efectivo') {
    if (req.method !== 'POST') return go('/panel/');
    const body = await readBody(req);
    if (!sameOrigin(req) || !body || body.csrf !== user.csrf) return refused(test);
    let r = 'bad';
    try {
      if (body.do === 'banked' && cashbox) r = await Deposit.bank(env, cashbox.box, body.amount ?? '', user.email);
      else if (body.do === 'undo') r = await Deposit.unbank(env, body.id ?? '');
      if (r === 'banked' || r === 'unbanked') await activity(env, { t: Date.now(), a: r === 'banked' ? 'cash_bank' : 'cash_unbank', by: user.email, ...(r === 'banked' ? { who: money(cashbox!.box.total, 'es') } : {}) });
    } catch (e) { log({ route: path, outcome: 'error', error: (e as Error).message?.slice(0, 200) }); }
    log({ route: path, outcome: r });
    return go(`/panel/?ingreso=${r}`);
  }

  const list = tasks(fams);
  const nav = await navOf(fams);

  // ---- the instructors' payments --------------------------------------------
  // Worked out on the three pages that show them. Stripe failing here costs
  // Pendiente its reminder for one load, never the page.
  let ins: Ins.View | null = null;
  const missing: string[] = [];
  const dinero = ['/panel/dinero', '/panel/dinero/comisiones', '/panel/dinero/movimientos'].includes(path);
  const extract = path === '/panel/instructores/extracto';
  if (path === '/panel' || path === '/panel/instructores' || extract || dinero) {
    try { ins = await insView(env, subs, missing); } catch (e) {
      log({ route: path, outcome: 'instructors_error', error: (e as Error).message?.slice(0, 200) });
      if (path !== '/panel') return html(shell({ title: 'Aviso', tab: 'd', user, test, nav,
        body: messagePage('Stripe no contesta', 'No se han podido leer los cobros. Vuelve a cargar la página en un momento.') }), 502);
    }
    if (ins && nav.counts) nav.counts.pending = toDo(list).length + ins.due.length + await Deposit.waiting(env);
  }
  const page = (title: string, tab: 'p' | 'm' | 'd' | 'h' | 'r' | null, body: string, script = false) =>
    html(shell({ title, tab, user, test, nav, body, script }));

  if (path === '/panel/registro') {
    if (!isSuper(user)) return page('No encontrado', null, messagePage('No encontrado', 'Esta página del panel no existe.'));
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (!sameOrigin(req) || !body || body.csrf !== user.csrf) return refused(test);
      const choice = body.choice as Reg.Decision['choice'];
      if (!['sheet', 'panel', 'edit', 'link', 'ignore', 'restore', 'all_fees', 'all_langs', 'all_app'].includes(choice)) return go('/panel/registro?r=bad');
      let r: Reg.Outcome;
      try {
        r = await Reg.decide(env, { email: user.email, name: user.name }, { d: body.d ?? '', choice, v: body.v, nombre: body.nombre, apellidos: body.apellidos, row: body.row }, Date.now(), subs);
      } catch (e) {
        log({ route: 'panel/registro', outcome: 'error', error: (e as Error).message?.slice(0, 200) });
        r = 'bad';
      }
      log({ route: 'panel/registro', outcome: r, choice });
      return go(`/panel/registro?r=${r}`);
    }
    const review = await Reg.review(env, subs);
    return html(shell({ title: 'Registro', tab: 'r', user, test, nav: { ...nav, review: review.diffs.length }, body: registerPage({
      sheet, csrf: user.csrf, review, groups: Reg.GROUPS, venues: Reg.VENUE_LABEL, langs: Reg.LANG_LABEL, split: Reg.split,
      activity: await activities(env), fams: all, names: users(env), flash: u.searchParams.get('r'), now: Date.now()
    }) }));
  }

  if (path === '/panel/instructores') {
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (!sameOrigin(req) || !body || body.csrf !== user.csrf) return refused(test);
      const month = body.month ?? '', who = body.who ?? '';
      let r: string = 'bad';
      try {
        if (body.do === 'paid') r = ins ? await Ins.pay(env, ins, month, who, body.amount ?? '', user.email) : 'gone';
        else if (body.do === 'undo') r = await Ins.unpay(env, month, who);
        if (r === 'paid' || r === 'unpaid') await activity(env, { t: Date.now(), a: r === 'paid' ? 'ins_paid' : 'ins_undo', by: user.email, who });
      } catch (e) { log({ route: 'panel/instructores', outcome: 'error', error: (e as Error).message?.slice(0, 200) }); }
      log({ route: 'panel/instructores', outcome: r, month });
      return go(`${body.back === 'p' ? '/panel/' : '/panel/instructores'}?${new URLSearchParams({ pago: r, m: month, w: who })}`);
    }
    if (!ins) return page('Instructores', 'd', messagePage('Ningún instructor con alumnos', 'Cuando en el Registro de socios la columna alumno_de diga de quién es alumno alguien, ese instructor aparecerá aquí.'));
    return page('Instructores', 'd', instructorsPage(user, ins, u, users(env), missing));
  }

  if (extract) {
    const body = ins && extractPage(ins, u.searchParams.get('m') ?? '', u.searchParams.get('who') ?? '', missing, isSuper(user));
    return page('Extracto', 'd', body || messagePage('No hay extracto', 'No hay ningún extracto de ese mes para ese instructor.'), true);
  }

  if (dinero) {
    const now = Date.now();
    try {
      const raw = demo(env) ? demoBank(subs, now) : await Bank.read(stripe(env), now);
      // A direct debit already asked for and not yet confirmed is in no
      // balance and is no future charge either: its invoice says it.
      const flying = subs.filter((s) => isCurrent(s) && pendingPayment(s)).flatMap((s): Bank.Planned[] => {
        const inv = s.latest_invoice as Stripe.Invoice, how = Bank.howOf(family(s));
        return how === 'sepa' && now - inv.created * 1000 < 20 * 86400000 ? [{ sub: s.id, at: inv.created * 1000, amount: inv.amount_remaining / 100, how, flying: true }] : [];
      });
      const v = Bank.overview(raw, fams, ins, await Ins.paidList(env), now, demo(env) ? '2020-01' : Bank.SINCE, flying);
      const o = { sup: isSuper(user), instructors: nav.instructors, transition };
      const who = new Map(all.map((f) => [f.customerId, { id: f.id, name: f.name }]));
      return page('Dinero', 'd', path === '/panel/dinero' ? bankPage(v, o, u.searchParams)
        : path.endsWith('comisiones') ? feesPage(v, o, u.searchParams) : movesPage(v, o, who, u.searchParams), true);
    } catch (e) {
      log({ route: path, outcome: 'bank_error', error: (e as Error).message?.slice(0, 200) });
      return html(shell({ title: 'Aviso', tab: 'd', user, test, nav,
        body: messagePage('Stripe no contesta', 'No se han podido leer los ingresos. Vuelve a cargar la página en un momento.') }), 502);
    }
  }

  if (path === '/panel') {
    const recent = recentMarks(await activities(env), fams), now = Date.now();
    const bank = cashbox?.box.open ? 1 : 0;
    const asked = vistaOf(u.searchParams.get('vista'));
    const vista = asked ?? vistaOf(/(?:^|;\s*)vista=(\w+)/.exec(req.headers.get('cookie') ?? '')?.[1]) ?? 'lugar';
    const res = page('Pendiente', 'p', pendingPage(user, fams, list, now, flashFrom(u, all), recent, users(env), {
      n: (ins?.due.length ?? 0) + bank,
      deposit: depositGroup(user, cashbox, Deposit.names(subs, now)), pay: dueGroup(user, ins?.due ?? [], 'p'),
      toast: depositToast(user, u.searchParams.get('ingreso'), cashbox?.box.deposits ?? []) + insToast(user, u, ins, 'p'),
      recent: (cashbox?.box.deposits ?? []).filter((d) => now - d.at < RECENT_DAYS * 86400000).map((d) => ({ t: d.at, html: depositRow(user, d, users(env), now) }))
    }, vista));
    if (asked) res.headers.append('set-cookie', `vista=${asked}; Path=/panel; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`);
    return res;
  }
  if (path === '/panel/ayuda') return page('Ayuda', 'h', helpPage(isSuper(user)));
  if (path === '/panel/miembros') {
    const f = (u.searchParams.get('f') ?? 'todos') as Filter;
    const filter: Filter = FILTERS.some(([k]) => k === f) ? f : 'todos';
    const q = (u.searchParams.get('q') ?? '').slice(0, 100);
    const id = u.searchParams.get('id');
    let detail = null;
    const fam = id ? all.find((x) => x.id === id) : null;
    if (fam) {
      const invoices = demo(env) ? [] : (await stripe(env).invoices.list({ subscription: fam.id, limit: 24 }).catch(() => ({ data: [] }))).data;
      detail = { fam, log: await history(env, fam.id), invoices, names: users(env) };
    }
    // A former membership opened from a link lists among the former ones.
    const shownFilter: Filter = fam?.ended && filter === 'todos' ? 'antiguos' : filter;
    return page(fam ? fam.name : 'Miembros', 'm', membersPage(user, fams, former, list, q, shownFilter, detail, flashFrom(u, all)), true);
  }
  if (path === '/panel/confirmar') {
    const a = u.searchParams.get('a') as ActionKind;
    const back = u.searchParams.get('back') === 'm' ? 'm' : 'p';
    const fam = fams.find((x) => x.id === u.searchParams.get('s'));
    if (!ASKS_FIRST.includes(a) || !fam) return page('Aviso', null, messagePage('No encontrado', 'Esa cuota ya no está, o el enlace no es correcto.'));
    const person = fam.people.find((p) => p.slot === Number(u.searchParams.get('n'))) ?? null;
    if ((a === 'age' || a === 'sc_no') && !person) return page('Aviso', null, messagePage('No encontrado', 'Esa persona ya no está en la cuota.'));
    let amounts = {};
    if (a === 'withdraw' || a === 'withdraw_dismiss') {
      const sub = subs.find((s) => s.id === fam.id)!;
      const at = withdrawalAt(sub);
      if (at == null || sub.metadata.withdrawal_done) return page('Aviso', null, messagePage('Nada que resolver', 'Esta cuota no tiene ningún desistimiento pendiente.'));
      if (a === 'withdraw') {
        const r = demo(env) ? demoRefund(sub, at) : await refundFor(stripe(env), sub.id, at);
        amounts = { refund: { ...r, pending: pendingPayment(sub) } };
      }
    }
    if (a === 'debit_fee') {
      if (fam.debit?.state !== 'ask') return page('Aviso', null, messagePage('Nada que decidir', 'Este recibo devuelto ya está decidido, o ya se ha hecho el pago siguiente.'));
      if (!demo(env)) amounts = { fee: await cost(stripe(env), fam.debit.invoice) };
    }
    if (a === 'cash_paid') {
      const sub = subs.find((s) => s.id === fam.id)!;
      // What Cobrado will mark: every open invoice of the membership. The
      // demo has only the one its family carries.
      const open = demo(env)
        ? (fam.cashDue ? [sub.latest_invoice as Stripe.Invoice] : [])
        : await openInvoices(stripe(env), sub.id);
      const lines = open.map((i) => ({ number: i.number ?? null, amount: i.amount_remaining / 100, ...invoicePeriod(i), first: i.billing_reason === 'subscription_create' }));
      amounts = { cash: { lines, total: Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100 } };
    }
    if (a === 'leave') {
      const sub = subs.find((s) => s.id === fam.id)!;
      amounts = { leave: demo(env) ? demoLeave(sub, Date.now()) : await leaveQuote(stripe(env), sub) };
    }
    if (person && (a === 'age' || a === 'sc_no')) {
      const sub = subs.find((s) => s.id === fam.id)!;
      const who = metaMembers(sub.metadata).find((x) => x.slot === person.slot)!;
      const { before, after } = preview(sub, who, a);
      amounts = { before: before.find((x) => x.slot === who.slot)!.amount, after: after.find((x) => x.slot === who.slot)!.amount,
        totalBefore: total(before), totalAfter: total(after) };
    }
    return page('Confirmar', null, confirmPage({ csrf: user.csrf, back }, { a, fam, person, ...amounts }));
  }
  return page('No encontrado', null, messagePage('No encontrado', 'Esta página del panel no existe.'));
}

async function act(req: Request, env: Env, user: Session): Promise<Response> {
  const test = !isLive(env);
  const body = await readBody(req);
  if (!sameOrigin(req) || !body || body.csrf !== user.csrf) return refused(test);
  const a = body.a as ActionKind;
  const back = body.back === 'm' ? 'm' : 'p';
  const id = body.s ?? '';
  const where = (extra: Record<string, string>) => {
    const q = new URLSearchParams(back === 'm' ? { id, ...extra } : { ...extra, s: id });
    return go(back === 'm' ? `/panel/miembros?${q}` : `/panel/?${q}`);
  };
  if (!ACTIONS.includes(a)) return where({ error: '1' });
  if (demo(env)) return where({ hecho: a, n: body.n ?? '' });
  const sub = await one(env, id);
  if (!sub) return where({ error: '1' });
  const who = body.n ? metaMembers(sub.metadata).find((x) => x.slot === Number(body.n)) ?? null : null;
  if (!WHOLE.includes(a) && !who) return where({ error: '1' });
  try {
    await apply(env, stripe(env), sub, who, a, user.email, body.v);
    log({ route: 'panel/accion', action: a, sub: sub.id, outcome: 'done' });
    return where({ hecho: a, n: who ? String(who.slot) : '' });
  } catch (e) {
    log({ route: 'panel/accion', action: a, sub: sub.id, outcome: 'error', error: (e as Error).message?.slice(0, 200) });
    return where({ error: '1' });
  }
}
