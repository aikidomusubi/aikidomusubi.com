// The payouts to the bank, the months and the forecast (src/bank.ts), and the
// email of the 15th. Invented people.
import { beforeEach, describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import worker from '../src/index.ts';
import { testEnv } from './helpers.ts';
import { outbox } from '../src/email/send.ts';
import { checks, coming, feesOf, feeTotal, firstMonth, forecast, free, overview, payoutDays, read, RULE, sums, type Payout, type Planned, type Raw, type Tx } from '../src/bank.ts';
import { billingOf, feeOf } from '../src/fees.ts';
import { bankPage, feesPage, movesPage } from '../src/panel/bank.ts';
import type { Family } from '../src/panel/model.ts';
import type { Env } from '../src/env.ts';

const at = (s: string) => Date.parse(s);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const NOW = at('2027-02-07T09:00:00Z');
const tx = (o: Partial<Tx>): Tx => ({ id: 'txn', cat: '', how: null, customer: null, name: '', text: '', at: NOW, type: 'charge', amount: 0, fee: 0, net: 0, ready: NOW, pending: false, ...o });
const payout = (o: Partial<Payout>): Payout => ({ id: 'po', at: NOW, made: NOW, amount: 0, status: 'paid', sums: null, auto: true, text: '', tx: [], gap: null, ...o });
const raw = (o: Partial<Raw> = {}): Raw => ({ tx: [], payouts: [], available: 0, pending: 0, whole: true, rule: RULE, billed: [], cash: [], missing: [], ...o });
const fam = (o: Partial<Family>): Family => ({ id: 'sub_x', period: 'monthly', total: 35, next: at('2027-03-05T08:00:00Z'), endsAt: null, ended: null, cash: false, method: 'Tarjeta', cashDue: null, people: [], ...o } as Family);

describe('the payout days', () => {
  it('are this month’s until it has gone, and then the next ones', () => {
    const first = (now: string, days = [10], l: Payout[] = []) => day(payoutDays(at(now), days, l, '2028-06')[0]);
    expect(first('2027-01-02T10:00:00Z')).toBe('2027-01-10');
    expect(first('2027-01-10T06:00:00Z')).toBe('2027-01-10');
    expect(first('2027-01-10T12:00:00Z', [10], [payout({ made: at('2027-01-10T07:00:00Z') })])).toBe('2027-02-10');
    expect(first('2027-12-11T10:00:00Z')).toBe('2028-01-10');
    expect(payoutDays(at('2027-02-12T10:00:00Z'), [10, 20, 31], [], '2027-03').map(day)).toEqual(['2027-02-20', '2027-02-28', '2027-03-10', '2027-03-20', '2027-03-31']);
  });
});

describe('when money is free', () => {
  // Stripe's own dates, of charges there have been.
  it('is three working days after a card, by the banks’ calendar', () => {
    for (const [paid, ready] of [['2026-12-16', '2026-12-21'], ['2026-12-22', '2026-12-28'], ['2026-04-05', '2026-04-10'], ['2027-01-05', '2027-01-08']]) {
      expect(day(free(at(`${paid}T10:00:00Z`), 'card'))).toBe(ready);
    }
  });
  it('is six after a direct debit, so one of the 5th is never in the payout of the 10th', () => {
    expect(day(free(at('2027-01-05T08:00:00Z'), 'sepa'))).toBe('2027-01-13');
    for (let m = 1; m <= 12; m++) expect(new Date(free(Date.UTC(2027, m - 1, 5, 8), 'sepa')).getUTCDate()).toBeGreaterThan(10);
  });
});

describe('the coming payouts', () => {
  const jan = at('2026-12-26T10:00:00Z');
  const plan: Planned[] = [{ sub: 'a', at: at('2027-01-05T08:00:00Z'), amount: 99, how: 'card' }, { sub: 'b', at: at('2027-01-05T08:00:00Z'), amount: 360, how: 'sepa' }, { sub: 'c', at: at('2027-01-01T08:00:00Z'), amount: 75, how: 'cash' }];
  const r = raw({ available: -0.47, pending: 14.39, rule: { days: [10], keep: 10, known: true }, tx: [tx({ pending: true, net: 14.39, ready: at('2026-12-28T00:00:00Z') })] });
  it('carry the cards, leave the debits for the next, and keep the minimum behind once', () => {
    const [a, b] = coming(r, plan, payoutDays(jan, [10], [], '2027-02'));
    expect(a).toMatchObject({ held: 3.92, card: 99, sepa: 0, fees: 2.43, total: 100.49 });
    expect(b).toMatchObject({ held: 0, card: 0, sepa: 360, fees: 2.87, total: 357.13 });
  });
  it('carry the debits the same month with a second day', () => {
    expect(coming(r, plan, payoutDays(jan, [10, 20], [], '2027-01')).map((c) => c.total)).toEqual([100.49, 357.13]);
  });
  it('are never less than nothing', () => {
    expect(coming(raw({ available: -5 }), [], [at('2027-01-10T12:00:00Z')])[0].total).toBe(0);
  });
});

describe('the fees', () => {
  it('are what Stripe has really taken', () => {
    expect([feeOf('card', 5.66), feeOf('card', 14.86), feeOf('card', 60), feeOf('sepa', 549), feeOf('cash', 99)]).toEqual([0.33, 0.47, 1.15, 0.35, 0]);
    expect([billingOf('card', 14.86), billingOf('card', 5.66), billingOf('cash', 99)]).toEqual([0.1, 0.04, 0]);
  });
  it('are told apart by what they were for, and none is lost', () => {
    const list = [tx({ how: 'card', amount: 99, fee: 1.74 }), tx({ type: 'payment', how: 'sepa', amount: 39, fee: 0.35 }), tx({ type: 'stripe_fee', amount: -0.69, text: 'Billing - Usage Fee (2027-01-05)' }),
      tx({ type: 'stripe_fee', amount: -0.1, text: 'Terminal (2026-04-25): Tap on Mobile- Per Auth Fee' }), tx({ type: 'adjustment', cat: 'dispute', amount: -39, fee: 15 }), tx({ type: 'refund', amount: -10 }), tx({ type: 'payout', amount: -50 })];
    const f = feesOf(list);
    expect([f.card.fee, f.sepa.fee, f.billing.fee, f.terminal.fee, f.problem.fee, f.payout.fee]).toEqual([1.74, 0.35, 0.69, 0.1, 15, 0]);
    expect(f.card).toEqual({ n: 1, base: 99, fee: 1.74 });
    expect(feeTotal(f)).toBe(sums(list).fees);
    expect(sums(list).returned).toBe(-49);
  });
});

describe('the comparison with Stripe', () => {
  const list = [tx({ how: 'card', amount: 35, fee: 0.78, net: 34.22 }), tx({ type: 'payout', amount: -20, net: -20 })];
  const base = { tx: list, available: 14.22, billed: [{ at: NOW, amount: 35 }], payouts: [payout({ amount: 20, gap: 0 })] };
  const of = (o: Partial<Raw>) => Object.fromEntries(checks(raw({ ...base, ...o })).map((c) => [c.k, c.ok]));
  it('agrees when it does, and says where it does not', () => {
    expect(of({})).toEqual({ balance: true, payouts: true, fees: true });
    expect(of({ available: 14.23 }).balance).toBe(false);
    expect(of({ payouts: [payout({ amount: 20, gap: 0.01 })] }).payouts).toBe(false);
    expect(of({ billed: [{ at: NOW, amount: 70 }] }).fees).toBe(false);
  });
  it('does not claim what it cannot tell', () => {
    expect(of({ whole: false }).balance).toBeNull();
    expect(of({ payouts: [payout({ auto: false })] }).payouts).toBeNull();
    expect(checks(raw({ available: null }))).toEqual([]);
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
    tx: [tx({ at: at('2027-01-05T08:00:00Z'), how: 'card', amount: 100, fee: 2 }), tx({ at: at('2027-01-31T23:30:00Z'), type: 'payment', how: 'sepa', amount: 10, fee: 1 }),
      tx({ at: at('2026-11-30T12:00:00Z'), amount: 999 })],
    cash: [{ at: at('2027-01-03T18:00:00Z'), amount: 40 }, { at: at('2027-01-20T18:00:00Z'), amount: -15 }],
    payouts: [payout({ at: at('2027-01-12T00:00:00Z'), amount: 98 }), payout({ at: at('2027-01-13T00:00:00Z'), amount: 7, status: 'failed' }), payout({ at: at('2026-04-28T00:00:00Z'), amount: 500 })]
  }), [fam({})], null, [{ month: '2027-01', amount: 17.5 } as never], NOW);
  it('goes by the clock in Madrid and starts when the system did', () => {
    expect(v.months[0].month).toBe('2026-12');
    expect(v.months.at(-1)!.month).toBe('2027-08');
    expect(v.months[1].real).toMatchObject({ bank: 100, card: 100, sepa: 0, cash: 40, returned: -15, fees: 2, ins: 17.5, left: 105.5 });
    expect(v.months[2].real!.bank).toBe(10);
    expect(firstMonth(at('2028-06-01T10:00:00Z'))).toBe('2027-07');
  });
  it('counts a payout in the month it arrives, and never one that failed', () => {
    expect(v.months[1].payout).toBe(98);
    expect(v.year).toEqual({ y: 2027, total: 98 });
  });
  it('takes the fees off the forecast by how each one pays', () => {
    expect(v.months[3].plan).toMatchObject({ bank: 35, card: 35, fees: 1.03, left: 33.97 });
    expect(v.months[3].plan!.by).toMatchObject({ card: 0.78, billing: 0.25, sepa: 0 });
  });
  it('counts a debit still on its way as money to come this month', () => {
    const w = overview(raw(), [], null, [], NOW, '2026-12', [{ sub: 's', at: at('2027-01-29T08:00:00Z'), amount: 39, how: 'sepa', flying: true }]);
    expect(w.months.find((x) => x.month === '2027-02')!.plan).toMatchObject({ sepa: 39 });
  });
});

describe('a Stripe key without the permission', () => {
  const no = () => { throw Object.assign(new Error('no'), { type: 'StripePermissionError', statusCode: 403 }); };
  const list = <T,>(data: T[]) => ({ async *[Symbol.asyncIterator]() { yield* data; } });
  const st = { balanceTransactions: { list: no }, charges: { list: no }, balance: { retrieve: no }, payouts: { list: no }, disputes: { list: no }, balanceSettings: { retrieve: no }, invoices: { list: () => list([]) }, creditNotes: { list: () => list([]) } } as unknown as Stripe;
  it('shows the page and says what is missing, to each in their own words', async () => {
    const r = await read(st, NOW);
    expect(r.rule).toEqual(RULE);
    expect([...r.missing].sort()).toEqual(['Balance', 'Charges and Refunds', 'Disputes', 'Payouts']);
    const v = overview(r, [], null, [], NOW);
    const o = { sup: true, instructors: false, transition: false };
    expect(bankPage(v, o)).toContain('Worker (live)');
    for (const page of [bankPage(v, { ...o, sup: false }), feesPage(v, { ...o, sup: false }), movesPage(v, { ...o, sup: false }, new Map())]) {
      expect(page).not.toContain('Worker (live)');
      expect(page).not.toMatch(/NaN|undefined|Infinity/);
    }
  });
  it('still fails on any other error', async () => {
    const down = { ...st, payouts: { list: () => { throw new Error('down'); } } } as unknown as Stripe;
    await expect(read(down, NOW)).rejects.toThrow('down');
  });
});

describe('reading the payouts', () => {
  it('asks what is inside only of those Stripe made itself', async () => {
    const asked: string[] = [];
    let may = false;
    const list = <T,>(data: T[]) => ({ async *[Symbol.asyncIterator]() { yield* data; } });
    const b = { id: 'txn_1', created: 1, type: 'charge', reporting_category: 'charge', source: 'ch_1', description: null, amount: 3500, fee: 78, net: 3422, available_on: 2, status: 'available', currency: 'eur' };
    const st = {
      balanceTransactions: { list: (q: { payout?: string; expand?: string[] }) => {
        if (q.payout) asked.push(q.payout);
        // Never: it needs leave to read everything a line can come from.
        else if (q.expand) throw new Error('expand');
        return list([b]);
      } },
      charges: { list: () => {
        if (!may) throw Object.assign(new Error('no'), { type: 'StripePermissionError', statusCode: 403 });
        return list([{ id: 'ch_1', created: 1, customer: 'cus_1', billing_details: { name: 'Ana García' }, payment_method_details: { type: 'link' } }, { id: 'ch_failed', created: 1, customer: 'cus_2' }]);
      } },
      balance: { retrieve: async () => ({ available: [{ currency: 'eur', amount: -47 }], pending: [{ currency: 'eur', amount: 1439 }] }) },
      balanceSettings: { retrieve: async () => ({ payments: { payouts: { schedule: { interval: 'monthly', monthly_payout_days: [20, 10] }, minimum_balance_by_currency: { eur: 1000 } } } }) },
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
    expect(r.payouts.map((p) => p.gap)).toEqual([0, null]);
    expect([r.available, r.pending]).toEqual([-0.47, 14.39]);
    expect(r.rule).toEqual({ days: [10, 20], keep: 10, known: true });
    expect(r.billed.map((i) => i.amount)).toEqual([35]);
    // Without leave to read who paid, the way is told by Stripe's own words.
    expect(r.tx.map((t) => t.how)).toEqual(['card']);
    expect(r.cash.map((c) => c.amount).sort((a, z) => a - z)).toEqual([-10, 40]);
    expect(r.missing).toEqual(['Charges and Refunds']);
    may = true;
    const s = await read(st, NOW);
    expect(s.missing).toEqual([]);
    expect(s.tx.map((t) => [t.customer, t.name, t.how])).toEqual([['cus_1', 'Ana García', 'card']]);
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
    for (const [path, want] of [['', 'Próximos ingresos'], ['?ver=nada&mes=1999-01', 'Próximos ingresos'], ['/comisiones', 'Qué cobra Stripe, y por qué'], ['/comisiones?per=2026', 'Qué cobra Stripe, y por qué'], ['/movimientos', 'movimiento'], ['/movimientos?mes=todo&tipo=comisiones&medio=x', 'movimiento']]) {
      const r = await worker.fetch(new Request(`${API}/panel/dinero${path}`, { headers: { cookie } }), e);
      expect(r.status).toBe(200);
      const page = await r.text();
      expect(page).toContain(want);
      expect(page).not.toMatch(/NaN|undefined|Infinity/);
    }
  });
});
