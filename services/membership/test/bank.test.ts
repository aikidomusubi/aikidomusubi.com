// The payouts to the bank, the months and the forecast (src/bank.ts), and the
// email of the 15th. Invented people.
import { beforeEach, describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import worker from '../src/index.ts';
import { testEnv } from './helpers.ts';
import { outbox } from '../src/email/send.ts';
import { firstMonth, forecast, next, overview, payoutDay, read, sums, type Payout, type Raw, type Tx } from '../src/bank.ts';
import { bankPage } from '../src/panel/bank.ts';
import type { Family } from '../src/panel/model.ts';
import type { Env } from '../src/env.ts';

const at = (s: string) => Date.parse(s);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const NOW = at('2027-02-07T09:00:00Z');
const tx = (o: Partial<Tx>): Tx => ({ at: NOW, type: 'charge', amount: 0, fee: 0, net: 0, ready: NOW, pending: false, ...o });
const payout = (o: Partial<Payout>): Payout => ({ id: 'po', at: NOW, made: NOW, amount: 0, status: 'paid', sums: null, ...o });
const raw = (o: Partial<Raw> = {}): Raw => ({ tx: [], payouts: [], available: 0, cash: [], missing: [], ...o });
const fam = (o: Partial<Family>): Family => ({ id: 'sub_x', period: 'monthly', total: 35, next: at('2027-03-05T08:00:00Z'), endsAt: null, ended: null, cash: false, cashDue: null, people: [], ...o } as Family);

describe('the 10th', () => {
  it('is this month’s until it has gone, and then the next one', () => {
    expect(day(payoutDay(at('2027-01-02T10:00:00Z')))).toBe('2027-01-10');
    expect(day(payoutDay(at('2027-01-10T06:00:00Z')))).toBe('2027-01-10');
    expect(day(payoutDay(at('2027-01-10T12:00:00Z'), [payout({ made: at('2027-01-10T07:00:00Z') })]))).toBe('2027-02-10');
    expect(day(payoutDay(at('2027-12-11T10:00:00Z')))).toBe('2028-01-10');
  });
  it('counts as sure only what is free by that day, and says what may still come', () => {
    const r = raw({ available: 20, tx: [
      tx({ net: 34, pending: true, ready: at('2027-02-09T00:00:00Z') }),
      tx({ net: 50, pending: true, ready: at('2027-02-12T00:00:00Z') })] });
    const plan = forecast([fam({ next: at('2027-02-08T08:00:00Z'), total: 40 }), fam({ next: at('2027-02-08T08:00:00Z'), total: 99, cash: true })], NOW);
    expect(next(r, plan, NOW)).toMatchObject({ sure: 54, coming: 40 });
    expect(next(raw({ available: null }), [], NOW).sure).toBeNull();
  });
});

describe('the sums', () => {
  it('keep charges, returns and fees apart, and leave the payout itself out', () => {
    expect(sums([tx({ amount: 35, fee: 0.78 }), tx({ type: 'payment', amount: 40, fee: 0.35 }), tx({ type: 'refund', amount: -5.66 }),
      tx({ type: 'stripe_fee', amount: -1.2 }), tx({ type: 'payout', amount: -60 })]))
      .toEqual({ count: 2, charged: 75, returned: -5.66, fees: 2.33, other: 0 });
  });
});

describe('the forecast', () => {
  it('charges each membership again on its own dates, until it ends', () => {
    const list = forecast([
      fam({ id: 'm', total: 35 }),
      fam({ id: 'q', period: 'quarterly', total: 100, next: at('2027-04-05T08:00:00Z') }),
      fam({ id: 'y', period: 'annual', total: 400, next: at('2027-06-05T08:00:00Z') }),
      fam({ id: 'leaving', next: at('2027-03-05T08:00:00Z'), endsAt: at('2027-03-05T08:00:00Z') }),
      fam({ id: 'gone', ended: at('2027-01-01T00:00:00Z') })
    ], NOW);
    const of = (id: string) => list.filter((p) => p.sub === id).map((p) => day(p.at).slice(0, 7));
    expect(of('m')).toEqual(['2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08']);
    expect(of('q')).toEqual(['2027-04', '2027-07']);
    expect(of('y')).toEqual(['2027-06']);
    expect(of('leaving')).toEqual([]);
    expect(of('gone')).toEqual([]);
  });
});

describe('month by month', () => {
  const v = overview(raw({
    tx: [tx({ at: at('2027-01-05T08:00:00Z'), amount: 100, fee: 2 }), tx({ at: at('2027-01-31T23:30:00Z'), amount: 10, fee: 1 }),
      tx({ at: at('2026-11-30T12:00:00Z'), amount: 999 })],
    cash: [{ at: at('2027-01-03T18:00:00Z'), amount: 40 }, { at: at('2027-01-20T18:00:00Z'), amount: -15 }],
    payouts: [payout({ at: at('2027-01-12T00:00:00Z'), amount: 98 }), payout({ at: at('2027-01-13T00:00:00Z'), amount: 7, status: 'failed' }), payout({ at: at('2026-04-28T00:00:00Z'), amount: 500 })]
  }), [fam({})], null, [{ month: '2027-01', amount: 17.5 } as never], NOW);
  it('goes by the clock in Madrid and starts when the system did', () => {
    expect(v.months[0].month).toBe('2026-12');
    expect(v.months.at(-1)!.month).toBe('2027-08');
    expect(v.months[1].real).toEqual({ bank: 100, cash: 40, returned: -15, fees: 2, ins: 17.5, left: 105.5 });
    expect(v.months[2].real!.bank).toBe(10);
    expect(firstMonth(at('2028-06-01T10:00:00Z'))).toBe('2027-07');
  });
  it('counts a payout in the month it arrives, and never one that failed', () => {
    expect(v.months[1].payout).toBe(98);
    expect(v.year).toEqual({ y: 2027, total: 98 });
  });
  it('invents no fees from a handful of charges', () => {
    expect(v.rate).toBeNull();
    expect(v.months[3].plan).toMatchObject({ bank: 35, fees: 0, left: 35 });
  });
});

describe('a Stripe key without the permission', () => {
  const no = () => { throw Object.assign(new Error('no'), { type: 'StripePermissionError', statusCode: 403 }); };
  const list = <T,>(data: T[]) => ({ async *[Symbol.asyncIterator]() { yield* data; } });
  const st = { balanceTransactions: { list: no }, balance: { retrieve: no }, payouts: { list: no }, disputes: { list: no }, invoices: { list: () => list([]) }, creditNotes: { list: () => list([]) } } as unknown as Stripe;
  it('shows the page and says what is missing, to each in their own words', async () => {
    const r = await read(st, NOW);
    expect([...r.missing].sort()).toEqual(['Balance', 'Disputes', 'Payouts']);
    const v = overview(r, [], null, [], NOW);
    expect(bankPage(v, true, false, false)).toContain('Worker (live)');
    expect(bankPage(v, false, false, false)).not.toContain('Worker (live)');
  });
  it('still fails on any other error', async () => {
    const down = { ...st, payouts: { list: () => { throw new Error('down'); } } } as unknown as Stripe;
    await expect(read(down, NOW)).rejects.toThrow('down');
  });
});

describe('reading the payouts', () => {
  it('asks what is inside only of those Stripe made itself', async () => {
    const asked: string[] = [];
    const list = <T,>(data: T[]) => ({ async *[Symbol.asyncIterator]() { yield* data; } });
    const b = { created: 1, type: 'charge', amount: 3500, fee: 78, net: 3422, available_on: 2, status: 'available', currency: 'eur' };
    const st = {
      balanceTransactions: { list: (q: { payout?: string }) => { if (q.payout) asked.push(q.payout); return list([b]); } },
      balance: { retrieve: async () => ({ available: [{ currency: 'eur', amount: -47 }] }) },
      payouts: { list: () => list([
        { id: 'po_hand', automatic: false, arrival_date: 10, created: 9, amount: 5000, status: 'paid' },
        { id: 'po_auto', automatic: true, arrival_date: 20, created: 19, amount: 3422, status: 'paid' }]) },
      disputes: { list: async () => ({ data: [] }) },
      invoices: { list: () => list([
        { created: 5, amount_paid: 4000, metadata: { cash: 'true' }, status_transitions: { paid_at: 6 } }, { created: 5, amount_paid: 3500, metadata: {} }]) },
      creditNotes: { list: () => list([{ status: 'issued', out_of_band_amount: 1000, created: 7 }, { status: 'issued', out_of_band_amount: null, created: 7 }]) }
    } as unknown as Stripe;
    const r = await read(st, NOW);
    expect(asked).toEqual(['po_auto']);
    expect(r.payouts.map((p) => [p.id, p.amount, p.sums?.charged ?? null])).toEqual([['po_auto', 34.22, 35], ['po_hand', 50, null]]);
    expect(r.available).toBe(-0.47);
    expect(r.cash.map((c) => c.amount).sort((a, z) => a - z)).toEqual([-10, 40]);
    expect(r.missing).toEqual([]);
  });
});

describe('the Dinero page', () => {
  const API = 'https://api.aikidomusubi.com';
  beforeEach(() => { outbox.length = 0; });
  it('needs a session, and is there for the treasurer', async () => {
    const e = testEnv({ ENVIRONMENT: 'dev', STRIPE_SECRET_KEY: '' } as Partial<Env>);
    const form = (path: string, body: Record<string, string>) => new Request(API + path, { method: 'POST',
      headers: { origin: API, 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.8' }, body: new URLSearchParams(body).toString() });
    expect((await worker.fetch(new Request(`${API}/panel/dinero`), e)).headers.get('location')).toBe('/panel/entrar');
    await worker.fetch(form('/panel/entrar', { email: 'admin@aikidomusubi.com' }), e);
    const code = /(\d{6})/.exec(outbox.at(-1)!.subject)![1];
    const cookie = ((await worker.fetch(form('/panel/codigo', { email: 'admin@aikidomusubi.com', code }), e)).headers.get('set-cookie') ?? '').split(';')[0];
    const r = await worker.fetch(new Request(`${API}/panel/dinero`, { headers: { cookie } }), e);
    expect(r.status).toBe(200);
    const page = await r.text();
    expect(page).toContain('Ingresos en el banco');
    expect(page).not.toMatch(/NaN|undefined|Infinity/);
  });
});
