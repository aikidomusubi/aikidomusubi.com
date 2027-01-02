// What each instructor is paid on the 15th (src/instructors.ts). Invented people.
import { beforeEach, describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import worker from '../src/index.ts';
import { testEnv } from './helpers.ts';
import { outbox } from '../src/email/send.ts';
import { extractPage } from '../src/panel/instructors.ts';
import { closedMonth, daily, moves, pay, payMonth, paidList, unpay, view, waiting, why, type Move, type Source } from '../src/instructors.ts';
import { demoSubscriptions } from '../src/panel/demo.ts';
import { fromRows } from '../src/roster.ts';
import type { Env } from '../src/env.ts';
import { HEADER, ROWS } from '../scripts/panel-register-demo.ts';

const at = (s: string) => Date.parse(s);
const NOW = at('2027-01-15T09:00:00Z');
const cell = (row: string[], k: string, v: string) => { const r = [...row]; r[HEADER.indexOf(k)] = v; return r; };

async function env(rows: string[][] = ROWS): Promise<Env> {
  const e = testEnv({ ENVIRONMENT: 'dev', STRIPE_SECRET_KEY: '' } as Partial<Env>);
  await e.KV.put('reg:snap', JSON.stringify({ at: NOW, header: HEADER, problems: [], rows: rows.map((r) => Object.fromEntries(HEADER.map((h, i) => [h, r[i]]))) }));
  return e;
}
const src = (list: Move[], now = NOW): Source => ({ subs: demoSubscriptions(now), moves: async (ids) => list.filter((m) => ids.includes(m.sub)) });
const VIDAL = 'sub_demoVidal001', SERRA = 'sub_demoSerra001', MAS = 'sub_demoMas00001';

describe('which 15th pays for what', () => {
  it('runs from the 15th to the 14th, by the clock in Madrid', () => {
    expect(payMonth(at('2027-02-14T22:59:00Z'))).toBe('2027-02');
    expect(payMonth(at('2027-02-14T23:01:00Z'))).toBe('2027-03');
    expect(payMonth(at('2027-07-14T22:01:00Z'))).toBe('2027-08');   // summer time
    expect(payMonth(at('2027-12-20T10:00:00Z'))).toBe('2028-01');
  });
  it('puts everything before the first payment in the first payment', () => {
    expect(payMonth(at('2026-12-02T10:00:00Z'))).toBe('2027-01');
    expect(closedMonth(at('2026-12-26T10:00:00Z'))).toBeNull();
    expect(closedMonth(at('2027-01-14T22:00:00Z'))).toBeNull();
    expect(closedMonth(at('2027-01-14T23:00:00Z'))).toBe('2027-01');
    expect(closedMonth(at('2027-02-14T12:00:00Z'))).toBe('2027-01');
  });
});

describe('the amounts', () => {
  it('are half of what each instructor’s own students paid, and only theirs', async () => {
    const v = (await view(await env(), src([
      { sub: VIDAL, at: at('2027-01-05T08:00:00Z'), amount: 35 },
      { sub: 'sub_demoGarcia01', at: at('2027-01-05T08:00:00Z'), amount: 250 }
    ]), NOW))!;
    expect(v.due).toHaveLength(1);
    expect(v.due[0]).toMatchObject({ who: 'Rosa Duran', month: '2027-01', got: 35, amount: 17.5 });
    expect(v.groups.map((g) => g.who)).toEqual(['Miquel Sans', 'Rosa Duran']);
  });
  it('count only the student’s part of what a family paid', async () => {
    const subs = demoSubscriptions(NOW);
    const v = (await view(await env(), { subs, moves: async () => [{ sub: SERRA, at: at('2027-01-02T10:00:00Z'), amount: 100 }] }, NOW))!;
    const fam = v.groups.find((g) => g.who === 'Rosa Duran')!.pupils.find((p) => p.name.startsWith('Pol'))!.subs[0].fam;
    const pol = fam.people.find((p) => p.first === 'Pol')!;
    expect(v.due[0].lines).toHaveLength(1);
    expect(v.due[0].lines[0]).toMatchObject({ id: 'A-0013', name: 'Pol Serra Mas', got: Math.round(100 * pol.amount / fam.total * 100) / 100 });
    expect(v.due[0].got).toBeLessThan(100);
  });
  it('leave what arrives on the 15th or later for the next month', async () => {
    const v = (await view(await env(), src([{ sub: VIDAL, at: at('2027-01-15T07:00:00Z'), amount: 35 }]), NOW))!;
    expect(v.due).toEqual([]);
    expect(v.groups.find((g) => g.who === 'Rosa Duran')!.next).toMatchObject({ month: '2027-02', amount: 17.5 });
  });
  it('take Stripe’s commissions off before the half, and list each payment', async () => {
    const v = (await view(await env(), src([
      { sub: VIDAL, at: at('2027-01-05T08:00:00Z'), amount: 35, fee: 1.03 },
      { sub: VIDAL, at: at('2027-01-08T08:00:00Z'), amount: 10, fee: 0 }
    ]), NOW))!;
    expect(v.due[0]).toMatchObject({ got: 45, fee: 1.03, amount: 21.99 });
    expect(v.due[0].lines[0].items).toEqual([{ at: at('2027-01-05T08:00:00Z'), got: 35, fee: 1.03 }, { at: at('2027-01-08T08:00:00Z'), got: 10, fee: 0 }]);
    const page = extractPage(v, '2027-01', 'Rosa Duran')!;
    for (const t of ['Extracto de Rosa Duran', 'Pendiente de pago', '05/01', '08/01', '1,03', '43,97', '21,99', 'data-print']) expect(page).toContain(t);
    expect(extractPage(v, '2027-01', 'Nadie')).toBeNull();
  });
  it('take off money given back, and carry it over when there is more of it than payments', async () => {
    const e = await env();
    const list = [
      { sub: VIDAL, at: at('2027-01-05T08:00:00Z'), amount: 35 },
      { sub: MAS, at: at('2027-01-20T08:00:00Z'), amount: -20 },
      { sub: VIDAL, at: at('2027-02-20T08:00:00Z'), amount: 35 }
    ];
    const jan = (await view(e, src(list), NOW))!;
    expect(await pay(e, jan, '2027-01', 'Rosa Duran', '17.50', 'admin@aikidomusubi.com', NOW)).toBe('paid');
    const feb = (await view(e, src(list), at('2027-02-15T09:00:00Z')))!;
    expect(feb.due).toEqual([]);
    expect(feb.groups.find((g) => g.who === 'Rosa Duran')!.next).toMatchObject({ carry: -10, got: 35, amount: 7.5 });
    const mar = (await view(e, src(list), at('2027-03-15T09:00:00Z')))!;
    expect(mar.due).toHaveLength(1);
    expect(mar.due[0]).toMatchObject({ month: '2027-03', carry: -10, amount: 7.5 });
  });
  it('nobody marked in the sheet: nothing to show, and Stripe is not asked', async () => {
    const e = await env(ROWS.map((r) => cell(r, 'alumno_de', '')));
    let asked = false;
    expect(await view(e, { subs: demoSubscriptions(NOW), moves: async () => { asked = true; return []; } }, NOW)).toBeNull();
    expect(asked).toBe(false);
  });
  it('one student marked is all a new instructor needs', async () => {
    const e = await env(ROWS.map((r) => (r[0] === 'A-0012' ? cell(r, 'alumno_de', ' Núria  Pla ') : r)));
    const v = (await view(e, src([{ sub: SERRA, at: at('2027-01-02T10:00:00Z'), amount: 60 }]), NOW))!;
    expect(v.groups.map((g) => g.who)).toContain('Núria Pla');
    expect(v.due.map((s) => s.who)).toEqual(['Núria Pla', 'Rosa Duran']);
  });
  it('says why a student has no amount', async () => {
    const v = (await view(await env(), src([]), NOW))!;
    const pupil = (n: string) => v.groups.flatMap((g) => g.pupils).find((p) => p.name.startsWith(n))!;
    expect(why(pupil('Xavier'), (x) => x)).toBe('cuota antigua, pagada hasta el 2026-12-31: no cuenta');
    expect(why(pupil('Laia'), (x) => x)).toBe('cuota por cobrar');
    expect(why(pupil('Carla'), (x) => x)).toBe('sin cobros en estas fechas');
  });
});

describe('Pago enviado', () => {
  const list = [{ sub: VIDAL, at: at('2027-01-05T08:00:00Z'), amount: 35 }];
  it('is kept as it was paid, whatever the sheet says later, and can be undone', async () => {
    const e = await env();
    const v = (await view(e, src(list), NOW))!;
    expect(await waiting(e)).toBe(1);
    expect(await pay(e, v, '2027-01', 'Rosa Duran', '17.50', 'admin@aikidomusubi.com', NOW)).toBe('paid');
    expect(await pay(e, v, '2027-01', 'Rosa Duran', '17.50', 'admin@aikidomusubi.com', NOW)).toBe('gone');
    expect(await waiting(e)).toBe(0);
    const again = (await view(e, src([...list, { sub: VIDAL, at: at('2027-01-06T08:00:00Z'), amount: 10 }]), NOW))!;
    expect(again.due).toEqual([]);
    expect(again.paid[0]).toMatchObject({ amount: 17.5, by: 'admin@aikidomusubi.com' });
    expect(await unpay(e, '2027-01', 'Rosa Duran')).toBe('unpaid');
    expect(await paidList(e)).toEqual([]);
    expect(await waiting(e)).toBe(1);
  });
  it('marks nothing when the amount is no longer the one on the page', async () => {
    const e = await env();
    const v = (await view(e, src(list), NOW))!;
    expect(await pay(e, v, '2027-01', 'Rosa Duran', '20.00', 'x', NOW)).toBe('changed');
    expect(await paidList(e)).toEqual([]);
  });
  it('a month nobody paid stays on the list the month after', async () => {
    const e = await env();
    await view(e, src(list), NOW);
    const v = (await view(e, src([...list, { sub: VIDAL, at: at('2027-02-05T08:00:00Z'), amount: 40 }]), at('2027-02-16T09:00:00Z')))!;
    expect(v.due.map((s) => [s.month, s.amount])).toEqual([['2027-01', 17.5], ['2027-02', 20]]);
  });
});

describe('the email of the 15th', () => {
  const list = <T,>(data: T[]) => ({ async *[Symbol.asyncIterator]() { yield* data; } });
  const st = (now: number) => ({
    subscriptions: { list: () => list(demoSubscriptions(now)) },
    invoices: { list: (q: { subscription: string }) => list(q.subscription === VIDAL ? [{ id: 'in_1', amount_paid: 3500, created: 1, status_transitions: { paid_at: at('2027-01-05T08:00:00Z') / 1000 }, payments: { data: [] } }] : []) },
    refunds: { list: () => list([]) }, creditNotes: { list: () => list([]) },
    disputes: { list: () => { throw Object.assign(new Error('no'), { type: 'StripePermissionError', statusCode: 403 }); } }
  }) as unknown as Stripe;
  it('goes once a month, to the treasurer, with each amount', async () => {
    const e = await env();
    outbox.length = 0;
    await daily(e, st(at('2027-01-14T08:00:00Z')), at('2027-01-14T08:00:00Z'));
    expect(outbox).toHaveLength(0);
    await daily(e, st(NOW), NOW);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe('admin@aikidomusubi.com');
    expect(outbox[0].text).toMatch(/Rosa Duran: 17,50/);
    await daily(e, st(NOW), NOW + 86400000);
    expect(outbox).toHaveLength(1);
  });
});

describe('reading the money from Stripe', () => {
  const page = <T,>(data: T[]) => ({ async *[Symbol.asyncIterator]() { yield* data; } });
  it('takes refunds, cash handed back and lost direct debits off, each once', async () => {
    const inv = (id: string, paid: number, pi: string | null) => ({ id, amount_paid: paid, created: 1, status_transitions: { paid_at: 100 }, payments: { data: pi ? [{ payment: { payment_intent: pi } }] : [] } });
    const st = {
      invoices: { list: (q: { subscription: string }) => page(q.subscription === 'sub_a' ? [inv('in_1', 3500, 'pi_1'), inv('in_0', 0, null)] : [inv('in_2', 4000, null)]) },
      refunds: { list: () => page([
        { status: 'succeeded', payment_intent: 'pi_1', charge: null, amount: 566, created: 200 },
        { status: 'failed', payment_intent: 'pi_1', charge: null, amount: 900, created: 200 },
        { status: 'succeeded', payment_intent: 'pi_other', charge: null, amount: 900, created: 200 }]) },
      // The first is the paper for the refund above: the same 5,66 €.
      creditNotes: { list: () => page([
        { invoice: 'in_1', status: 'issued', amount: 566, out_of_band_amount: null, created: 200 },
        { invoice: 'in_2', status: 'issued', amount: 1000, out_of_band_amount: 1000, created: 300 }]) },
      disputes: { list: () => page([{ status: 'lost', payment_intent: 'pi_1', charge: null, amount: 100, created: 400 }, { status: 'won', payment_intent: 'pi_1', charge: null, amount: 200, created: 400 }]) }
    } as unknown as Stripe;
    Object.assign(st, {
      charges: { list: () => page([{ id: 'ch_1', payment_intent: 'pi_1', status: 'succeeded', balance_transaction: 'txn_1', payment_method_details: { type: 'card' } }]) },
      balanceTransactions: { list: () => page([{ id: 'txn_1', fee: 78 }]) }
    });
    const got = await moves(st, ['sub_a', 'sub_b']);
    expect(got.map((m) => [m.sub, m.amount]).sort()).toEqual([['sub_a', -1], ['sub_a', -5.66], ['sub_a', 35], ['sub_b', -10], ['sub_b', 40]].sort());
    // Stripe's own 0,78 € and Billing's 0,25 €. The one paid by hand has none.
    expect(got.filter((m) => m.amount > 0).map((m) => [m.sub, m.fee]).sort()).toEqual([['sub_a', 1.03], ['sub_b', 0]]);
  });
  it('counts the price list when the key may not read the payments', async () => {
    const denied = () => { throw Object.assign(new Error('no'), { type: 'StripePermissionError', statusCode: 403 }); };
    const st = {
      invoices: { list: () => page([{ id: 'in_1', amount_paid: 3500, created: 1, status_transitions: { paid_at: 100 }, payments: { data: [{ payment: { payment_intent: 'pi_1' } }] } }]) },
      refunds: { list: () => page([]) }, creditNotes: { list: () => page([]) }, disputes: { list: () => page([]) },
      charges: { list: denied }, balanceTransactions: { list: denied }
    } as unknown as Stripe;
    const missing: string[] = [];
    expect((await moves(st, ['sub_a'], missing))[0].fee).toBe(1.03);     // 1,5 % + 0,25 € and 0,7 %
    expect(missing.sort()).toEqual(['Balance', 'Charges and Refunds']);
  });
});

describe('the page', () => {
  const API = 'https://api.aikidomusubi.com';
  beforeEach(() => { outbox.length = 0; });
  const form = (path: string, body: Record<string, string>, cookie = '') => new Request(API + path, { method: 'POST',
    headers: { origin: API, cookie, 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.9' }, body: new URLSearchParams(body).toString() });
  async function signIn(e: Env) {
    await worker.fetch(form('/panel/entrar', { email: 'admin@aikidomusubi.com' }), e);
    const code = /(\d{6})/.exec(outbox.at(-1)!.subject)![1];
    const r = await worker.fetch(form('/panel/codigo', { email: 'admin@aikidomusubi.com', code }), e);
    return (r.headers.get('set-cookie') ?? '').split(';')[0];
  }
  it('needs a session, and its token to mark anything', async () => {
    const e = await env();
    expect((await worker.fetch(new Request(`${API}/panel/instructores`), e)).headers.get('location')).toBe('/panel/entrar');
    const cookie = await signIn(e);
    const r = await worker.fetch(form('/panel/instructores', { do: 'paid', month: '2027-01', who: 'Rosa Duran', amount: '17.50', csrf: 'no' }, cookie), e);
    expect(r.status).toBe(403);
    expect(await paidList(e)).toEqual([]);
  });
  it('is under Dinero only while somebody is an instructor’s student', async () => {
    const e = await env();
    expect(await (await worker.fetch(new Request(`${API}/panel/dinero`, { headers: { cookie: await signIn(e) } }), e)).text()).toContain('href="/panel/instructores"');
    const none = await env(ROWS.map((r) => cell(r, 'alumno_de', '')));
    expect(await (await worker.fetch(new Request(`${API}/panel/dinero`, { headers: { cookie: await signIn(none) } }), none)).text()).not.toContain('href="/panel/instructores"');
  });
});

describe('the warnings about the sheet', () => {
  const missing = (rows: string[][]) => fromRows([HEADER, ...rows], NOW).problems.filter((p) => /Falta pagado_hasta/.test(p.text)).map((p) => p.family);
  it('ask for pagado_hasta from who had the old fee, never from who signed up online', () => {
    expect(missing(ROWS)).toEqual(['F06']);
  });
});
