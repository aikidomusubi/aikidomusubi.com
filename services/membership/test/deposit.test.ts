// The cash: who has to pay from the 1st to the 5th, and taking it to the bank
// from the 5th on (src/deposit.ts). Invented people.
import { beforeEach, describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import worker from '../src/index.ts';
import { testEnv } from './helpers.ts';
import { fakeStripe } from './fake-stripe.ts';
import { outbox } from '../src/email/send.ts';
import { demoSubscriptions } from '../src/panel/demo.ts';
import * as api from '../src/app-api.ts';
import { bank, box, daily, deposits, due, unbank, waiting, type Cash } from '../src/deposit.ts';
import type { Env } from '../src/env.ts';

const at = (s: string) => Date.parse(s);
const FERRER = 'sub_demoFerrer01', VILA = 'sub_demoVila0001', SOLER = 'sub_demoSoler002', SERRA = 'sub_demoSerra001';
const got = (id: string, when: string, amount: number): Cash => ({ id, customer: 'cus_1', at: at(when), amount });
const JAN = [got('in_1', '2027-01-02T18:00:00Z', 105), got('in_2', '2027-01-04T18:00:00Z', 35)];
const by = (iso: string, late = false) => ({ by: at(`${iso}T12:00:00Z`), late });

describe('when the cash has to go to the bank', () => {
  it('is not before the 5th', () => {
    expect(box(JAN, [], [], at('2027-01-04T20:00:00Z')).open).toBe(false);
  });
  it('is the 5th once everybody who had to pay has paid', () => {
    expect(box(JAN, [], [], at('2027-01-05T09:00:00Z'))).toMatchObject({ open: true, total: 140 });
    expect(box(JAN, [], [by('2027-01-05')], at('2027-01-05T09:00:00Z')).open).toBe(false);
    // Somebody from last month, or with days left still, does not hold it up.
    expect(box(JAN, [], [by('2026-12-05', true), by('2027-01-08')], at('2027-01-05T09:00:00Z')).open).toBe(true);
  });
  it('is the 6th at the latest, whoever has not paid', () => {
    expect(box(JAN, [], [by('2027-01-05', true)], at('2027-01-06T09:00:00Z')).open).toBe(true);
  });
  it('is never, in a month with no cash or with all of it handed back', () => {
    expect(box([], [], [], at('2027-01-10T09:00:00Z')).open).toBe(false);
    expect(box([got('in_1', '2027-01-02T18:00:00Z', 35), got('cn_1', '2027-01-03T18:00:00Z', -35)], [], [], at('2027-01-10T09:00:00Z')).open).toBe(false);
  });
  it('goes by the day in Madrid', () => {
    expect(box(JAN, [], [], at('2027-01-04T22:59:00Z')).open).toBe(false);
    expect(box(JAN, [], [], at('2027-01-04T23:01:00Z')).open).toBe(true);
  });
  it('stays from one month to the next until it is done', () => {
    expect(box(JAN, [], [by('2027-02-05')], at('2027-02-02T09:00:00Z'))).toMatchObject({ open: true, total: 140 });
  });
});

describe('Ingresado', () => {
  const env = () => testEnv({ ENVIRONMENT: 'dev', STRIPE_SECRET_KEY: '' } as Partial<Env>);
  it('takes what was on the page off the list, once, and can be undone', async () => {
    const e = env(), now = at('2027-01-05T10:00:00Z'), b = box(JAN, [], [], now);
    expect(await bank(e, b, '99.00', 'x', now)).toBe('changed');
    expect(await bank(e, b, '140.00', 'admin@aikidomusubi.com', now)).toBe('banked');
    expect(await bank(e, b, '140.00', 'admin@aikidomusubi.com', now)).toBe('gone');
    const list = await deposits(e);
    expect(list).toMatchObject([{ amount: 140, by: 'admin@aikidomusubi.com', items: ['in_1', 'in_2'] }]);
    expect(box(JAN, list, [], now)).toMatchObject({ open: false, total: 0 });
    expect(await unbank(e, list[0].id)).toBe('unbanked');
    expect(await unbank(e, list[0].id)).toBe('gone');
    expect(await waiting(e)).toBe(1);
    expect(box(JAN, await deposits(e), [], now).open).toBe(true);
  });
  it('leaves whoever pays later for the next month, and loses nobody', () => {
    const done = [{ id: 'd1', at: at('2027-01-06T10:00:00Z'), by: 'x', amount: 140, items: ['in_1', 'in_2'] }];
    const all = [...JAN, got('in_3', '2027-01-12T18:00:00Z', 50)];
    for (const day of ['2027-01-12T20:00:00Z', '2027-01-31T10:00:00Z', '2027-02-03T10:00:00Z']) expect(box(all, done, [], at(day)).open).toBe(false);
    expect(box(all, done, [], at('2027-02-05T10:00:00Z'))).toMatchObject({ open: true, total: 50 });
  });
  it('a deposit left from last month and made on the 3rd does not hide this month’s', () => {
    const done = [{ id: 'd1', at: at('2027-02-03T10:00:00Z'), by: 'x', amount: 140, items: ['in_1', 'in_2'] }];
    const all = [...JAN, got('in_4', '2027-02-04T18:00:00Z', 35)];
    expect(box(all, done, [], at('2027-02-04T20:00:00Z')).open).toBe(false);
    expect(box(all, done, [], at('2027-02-05T09:00:00Z'))).toMatchObject({ open: true, total: 35 });
  });
});

describe('who has to pay in cash', () => {
  const inv = (s: Stripe.Subscription) => ({ ...(s.latest_invoice as Stripe.Invoice), subscription: s.id }) as unknown as Stripe.Invoice;
  it('adds up a family that owes two months, as Cobrado does', () => {
    const now = at('2027-02-02T10:00:00Z'), subs = demoSubscriptions(now), f = subs.find((s) => s.id === FERRER)!;
    const one = inv(f), two = { ...one, id: 'in_new', created: one.created + 31 * 86400 } as Stripe.Invoice;
    const d = due([f], [two, one], now);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ sub: FERRER, late: true, amount: 2 * one.amount_remaining / 100 });
  });
  it('knows on the morning of the 1st, before Stripe has the invoice ready', () => {
    const now = at('2027-01-01T08:00:30Z'), subs = demoSubscriptions(now), s = subs.find((x) => x.id === SERRA)!;
    const next = (ms: number) => s.items.data.forEach((i) => { (i as unknown as { current_period_end: number }).current_period_end = ms / 1000; });
    next(at('2027-01-01T08:00:00Z'));
    const [d] = due([s], [], now);
    expect(d).toMatchObject({ sub: SERRA, late: false, by: at('2027-01-05T12:00:00Z') });
    // Rolled over, and the invoice still a draft: the same amount, once.
    next(at('2027-02-01T08:00:00Z'));
    s.latest_invoice = { ...inv(subs.find((x) => x.id === VILA)!), status: 'draft', amount_due: Math.round(d.amount * 100), amount_remaining: Math.round(d.amount * 100) } as Stripe.Invoice;
    expect(due([s], [], now).map((x) => x.amount)).toEqual([d.amount]);
    s.latest_invoice = { ...s.latest_invoice, status: 'paid' } as Stripe.Invoice;
    expect(due([s], [], now)).toEqual([]);
    // Nor somebody whose membership ends that day.
    next(at('2027-01-01T08:00:00Z')); s.cancel_at_period_end = true;
    expect(due([s], [], now)).toEqual([]);
  });
});

describe('the emails', () => {
  const list = <T,>(data: T[]) => ({ async *[Symbol.asyncIterator]() { yield* data; } });
  // `paid`: which families have paid this month's cash.
  function st(now: number, paid: string[], none = false) {
    const subs = demoSubscriptions(now).filter((s) => !none || s.metadata.method !== 'cash');
    const cash = subs.filter((s) => [FERRER, VILA, SOLER].includes(s.id)).map((s) => ({ ...(s.latest_invoice as Stripe.Invoice), subscription: s.id, customer: s.customer }) as unknown as Stripe.Invoice & { subscription: string });
    const invoices = cash.map((i) => (paid.includes(i.subscription) ? { ...i, status: 'paid', amount_paid: i.amount_due, amount_remaining: 0, metadata: { cash: 'true', cash_at: new Date(now - 3600000).toISOString() } } : i));
    for (const s of subs) if (paid.includes(s.id)) s.latest_invoice = { ...(s.latest_invoice as Stripe.Invoice), status: 'paid' } as Stripe.Invoice;
    return { subscriptions: { list: () => list(subs) }, invoices: { list: (q: { status: string }) => list(invoices.filter((i) => i.status === q.status)) }, creditNotes: { list: () => list([]) } } as unknown as Stripe;
  }
  const env = () => testEnv({ ENVIRONMENT: 'dev', STRIPE_SECRET_KEY: '' } as Partial<Env>);
  beforeEach(() => { outbox.length = 0; });
  it('on the 1st, once: from whom, how much, and the total', async () => {
    const e = env(), now = at('2027-02-01T09:30:00Z');
    await daily(e, st(now, []), now);
    await daily(e, st(now + 86400000, []), now + 86400000);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe('admin@aikidomusubi.com');
    const amounts = [...outbox[0].text.matchAll(/\[ \] .+?: ([\d,]+)/g)].map((x) => Number(x[1].replace(',', '.')));
    expect(outbox[0].text).toMatch(/Montse Ferrer Gil: /);
    expect(outbox[0].text).toMatch(/Núria Vila Bosch: /);
    const total = Number(/([\d,]+)/.exec(outbox[0].subject.split(': ')[1])![1].replace(',', '.'));
    expect(total).toBeCloseTo(amounts.reduce((a, b) => a + b, 0), 2);
  });
  it('after the 5th, once: what to take to the bank, and who is missing', async () => {
    const e = env(), now = at('2027-02-06T08:00:00Z');
    await daily(e, st(now, [VILA]), now);
    await daily(e, st(now, [VILA]), now + 86400000);
    expect(outbox.map((m) => m.subject)).toEqual([expect.stringMatching(/^Ingresar efectivo en el banco: /)]);
    expect(outbox[0].text).toMatch(/Núria Vila Bosch, /);
    expect(outbox[0].text).toMatch(/Todavía no han pagado: .*Montse Ferrer Gil/);
    expect(await waiting(e)).toBe(1);
  });
  it('neither, in a month with nobody paying in cash', async () => {
    const e = env();
    for (const d of ['01', '05', '06', '20']) await daily(e, st(at(`2027-02-${d}T08:00:00Z`), [], true), at(`2027-02-${d}T08:00:00Z`));
    expect(outbox).toHaveLength(0);
  });
});

describe('from the app', () => {
  it('sees the same box, marks it and undoes it', async () => {
    const now = at('2027-02-07T10:00:00Z'), e = testEnv(), { st } = fakeStripe(demoSubscriptions(now), now);
    expect(await api.cashbox(e, st, now)).toMatchObject({ open: false, total: 0 });
    const a = await api.act(e, st, VILA, 'cash_paid', null, 'Alba');
    expect(a.ok).toBe(true);
    // Collected by the clock of the machine: read it a while later.
    const later = Date.now() > now ? Date.now() : now;
    const b = await api.cashbox(e, st, later);
    expect(b.items.map((x) => x.name)).toEqual(['Núria Vila Bosch']);
    expect(b.due.map((x) => x.name)).toContain('Montse Ferrer Gil');
    const day = at('2027-02-07T10:00:00Z');
    expect(await api.banked(e, st, b.total + 1, 'Alba', day)).toBe('changed');
    expect(await api.banked(e, st, b.total, 'Alba', day)).toBe('banked');
    const c = await api.cashbox(e, st, day);
    expect(c).toMatchObject({ open: false, total: 0, recent: [{ by: 'Alba', amount: b.total }] });
    expect(await api.unbank(e, c.recent[0].id, 'Alba', day)).toBe('unbanked');
    expect((await api.cashbox(e, st, day)).open).toBe(true);
  });
});

describe('the panel', () => {
  const API = 'https://api.aikidomusubi.com';
  beforeEach(() => { outbox.length = 0; });
  const form = (path: string, body: Record<string, string>, cookie = '') => new Request(API + path, { method: 'POST',
    headers: { origin: API, cookie, 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.7' }, body: new URLSearchParams(body).toString() });
  it('needs a session, and its token to mark anything', async () => {
    const e = testEnv({ ENVIRONMENT: 'dev', STRIPE_SECRET_KEY: '' } as Partial<Env>);
    expect((await worker.fetch(form('/panel/efectivo', { do: 'banked', amount: '1.00' }), e)).headers.get('location')).toBe('/panel/entrar');
    await worker.fetch(form('/panel/entrar', { email: 'admin@aikidomusubi.com' }), e);
    const code = /(\d{6})/.exec(outbox.at(-1)!.subject)![1];
    const cookie = ((await worker.fetch(form('/panel/codigo', { email: 'admin@aikidomusubi.com', code }), e)).headers.get('set-cookie') ?? '').split(';')[0];
    const page = async () => (await worker.fetch(new Request(`${API}/panel/`, { headers: { cookie } }), e)).text();
    const html = await page();
    expect(html).toContain('id="g-bank"');
    const amount = /name="do" value="banked"><input type="hidden" name="amount" value="([\d.]+)"/.exec(html)![1], csrf = /name="csrf" value="([^"]+)"/.exec(html)![1];
    expect((await worker.fetch(form('/panel/efectivo', { do: 'banked', amount, csrf: 'no' }, cookie), e)).status).toBe(403);
    expect(await deposits(e)).toEqual([]);
    expect((await worker.fetch(form('/panel/efectivo', { do: 'banked', amount, csrf }, cookie), e)).headers.get('location')).toBe('/panel/?ingreso=banked');
    expect(await page()).not.toContain('id="g-bank"');
    expect((await page())).toContain('Efectivo ingresado');
  });
});
