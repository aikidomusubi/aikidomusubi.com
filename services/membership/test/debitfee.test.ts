// A debit the bank refused: whose cost it is, the button that adds it to the
// next payment, and everything that has to leave it out (src/debitfee.ts).
import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { act, one, quote } from '../src/app-api.ts';
import { overview, type Raw } from '../src/bank.ts';
import { invoicePeriod } from '../src/cash.ts';
import * as D from '../src/debitfee.ts';
import { E } from '../src/data.ts';
import { outbox } from '../src/email/send.ts';
import * as member from '../src/email/member.ts';
import { moves } from '../src/instructors.ts';
import { leaveQuote } from '../src/leave.ts';
import { demoSubscriptions } from '../src/panel/demo.ts';
import { family } from '../src/panel/model.ts';
import { refundFor } from '../src/refund.ts';
import { fakeStripe } from './fake-stripe.ts';
import { testEnv } from './helpers.ts';

const NOW = Date.parse('2027-02-10T10:00:00Z'), DAY = 86400000;
const ROCA = 'sub_demoRoca0001', BOSCH = 'sub_demoBosch001', GIL = 'sub_demoGil00001';
const demo = (id: string) => demoSubscriptions(NOW).find((s) => s.id === id)!;
const sub = (meta: Record<string, string>, o: object = {}) => ({ id: 'sub_x', customer: 'cus_x', status: 'past_due', latest_invoice: 'in_2', metadata: meta, ...o }) as unknown as Stripe.Subscription;
const NEW = { terms_version: '2027-01.3' };
const TWO = 'in_1:2026-06-08::0:,in_2:2027-02-09::0:';

describe('whose cost it is', () => {
  const state = (meta: Record<string, string>, o = {}) => D.debit(sub(meta, o))?.state;
  it('is the dojo\u2019s the first time in twelve months, and asked about from the second', () => {
    expect(state({ ...NEW, debit_fails: 'in_2:2027-02-09::0:' })).toBe('free');
    expect(state({ ...NEW, debit_fails: TWO })).toBe('ask');
    expect(D.debit(sub({ ...NEW, debit_fails: TWO }))).toMatchObject({ n: 2, fee: 3.5, invoice: 'in_2' });
  });
  it('forgets one from more than twelve months before', () => {
    expect(state({ ...NEW, debit_fails: 'in_1:2026-02-09::0:,in_2:2027-02-09::0:' })).toBe('free');
    expect(state({ ...NEW, debit_fails: 'in_1:2026-02-10::0:,in_2:2027-02-09::0:' })).toBe('ask');
  });
  it('is never asked of who joined under older terms, until their notice\u2019s date', () => {
    expect(state({ terms_version: '2027-01.2', debit_fails: TWO })).toBe('free');
    expect(state({ debit_fails: TWO })).toBe('free');
    expect(state({ terms_version: '2027-01.2', debit_from: '2027-02-10', debit_fails: TWO })).toBe('free');
    expect(state({ terms_version: '2027-01.2', debit_from: '2027-02-09', debit_fails: TWO })).toBe('ask');
    expect(D.agreed({ terms_version: '2027-01.10' }, '2027-02-09')).toBe(true);
    expect(D.agreed({ terms_version: '2028-01' }, '2028-02-09')).toBe(true);
  });
  it('is not asked of who is leaving, nor once the next invoice exists', () => {
    expect(state({ ...NEW, debit_fails: TWO }, { cancel_at_period_end: true })).toBe('free');
    expect(D.debit(sub({ ...NEW, debit_fails: TWO }, { latest_invoice: 'in_3' }))).toBeNull();
    expect(D.debit(sub({ ...NEW, debit_fails: TWO }, { status: 'canceled' }))).toBeNull();
  });
});

describe('writing down a failure', () => {
  it('counts each invoice once, however often Stripe retries it', async () => {
    const { st, by } = fakeStripe(demoSubscriptions(NOW), NOW), s = await st.subscriptions.retrieve('sub_demoGarcia01');
    expect(await D.note(st, s, 'in_a', NOW)).toMatchObject({ n: 1, again: false });
    expect(await D.note(st, s, 'in_a', NOW + 5 * DAY)).toMatchObject({ n: 1, again: true });
    expect(await D.note(st, s, 'in_b', NOW + 30 * DAY)).toMatchObject({ n: 2, again: false });
    expect(by.get('sub_demoGarcia01')!.metadata.debit_fails).toBe('in_a:2027-02-10::0:,in_b:2027-03-12::0:');
  });
  it('never outgrows what Stripe can hold', async () => {
    const { st, by } = fakeStripe(demoSubscriptions(NOW), NOW), s = await st.subscriptions.retrieve('sub_demoGarcia01');
    for (let i = 0; i < 14; i++) await D.note(st, s, `in_1UqVyJAYOz5ubL9abVcCc${String(i).padStart(3, '0')}`, NOW + i * DAY);
    expect(by.get('sub_demoGarcia01')!.metadata.debit_fails.length).toBeLessThanOrEqual(500);
  });
});

describe('the button', () => {
  it('adds the line and writes the email in one press, and cannot be pressed twice', async () => {
    const env = testEnv(), f = fakeStripe(demoSubscriptions(NOW), NOW); outbox.length = 0;
    expect((await act(env, f.st, ROCA, 'debit_fee', null, 'Pablo')).ok).toBe(true);
    expect(f.waiting).toHaveLength(1);
    expect(f.waiting[0]).toMatchObject({ amount: 350, currency: 'eur', subscription: ROCA, metadata: { returned_debit: 'in_demoRoca0001', membership: ROCA } });
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe('pere.roca@example.com');
    expect(outbox[0].text).toMatch(/3,50\s€/);
    expect((await act(env, f.st, ROCA, 'debit_fee', null, 'Pablo')).ok).toBe(false);
    expect([f.waiting.length, outbox.length]).toEqual([1, 1]);
  });
  it('is undone with a second email, and can be pressed again after', async () => {
    const env = testEnv(), f = fakeStripe(demoSubscriptions(NOW), NOW); outbox.length = 0;
    await act(env, f.st, ROCA, 'debit_fee', null, 'Pablo');
    expect((await act(env, f.st, ROCA, 'debit_undo', null, 'Pablo')).ok).toBe(true);
    expect(f.waiting).toHaveLength(0);
    expect(outbox).toHaveLength(2);
    expect((await one(env, f.st, ROCA, NOW)).families[0].debit).toMatchObject({ state: 'ask', n: 2 });
    expect((await act(env, f.st, ROCA, 'debit_fee', null, 'Pablo')).ok).toBe(true);
  });
  it('left to the dojo writes to nobody, both ways', async () => {
    const env = testEnv(), f = fakeStripe(demoSubscriptions(NOW), NOW); outbox.length = 0;
    expect((await act(env, f.st, ROCA, 'debit_waive', null, 'Pablo')).ok).toBe(true);
    expect((await one(env, f.st, ROCA, NOW)).families[0].debit!.state).toBe('waived');
    expect((await act(env, f.st, ROCA, 'debit_undo', null, 'Pablo')).ok).toBe(true);
    expect([outbox.length, f.waiting.length]).toEqual([0, 0]);
  });
  it('refuses the first in a year, even asked from outside', async () => {
    const env = testEnv(), f = fakeStripe(demoSubscriptions(NOW), NOW);
    for (const a of ['debit_fee', 'debit_waive']) expect((await act(env, f.st, BOSCH, a, null, 'Pablo')).ok).toBe(false);
    expect(await quote(f.st, BOSCH, 'debit_fee', null)).toEqual({});
    expect(await quote(f.st, ROCA, 'debit_fee', null)).toEqual({ fee: 3.5 });
    expect(f.waiting).toHaveLength(0);
  });
  it('is not undone once it is in an invoice', async () => {
    const f = fakeStripe(demoSubscriptions(NOW), NOW);      // Gil\u2019s has been charged, and nothing is waiting any more
    expect((await act(testEnv(), f.st, GIL, 'debit_undo', null, 'Pablo')).ok).toBe(false);
  });
  it('is taken away when the family leaves', async () => {
    const f = fakeStripe(demoSubscriptions(NOW), NOW), s = await f.st.subscriptions.retrieve(ROCA);
    await D.charge(f.st, s, 'x'); await D.drop(f.st, s);
    expect(f.waiting).toHaveLength(0);
    expect(D.debit(s)!.state).toBe('waived');
  });
});

describe('what Stripe took', () => {
  const st = (fees: number[]) => ({
    invoicePayments: { list: async () => ({ data: [{ payment: { payment_intent: 'pi_1' } }] }) },
    charges: { list: async () => ({ data: fees.length ? [{ payment_method_details: { type: 'sepa_debit' }, balance_transaction: { fee: fees[0] }, failure_balance_transaction: { fee: fees[1] } }] : [] }) }
  }) as unknown as Stripe;
  it('is the debit\u2019s fee and the failure\u2019s, and never more than the published amount', async () => {
    expect(await D.cost(st([35, 315]), 'in_1')).toBe(3.5);
    expect(await D.cost(st([0, 200]), 'in_1')).toBe(2);
    expect(await D.cost(st([35, 900]), 'in_1')).toBe(3.5);
    expect(await D.cost(st([]), 'in_1')).toBe(3.5);
  });
});

describe('it is not a fee', () => {
  const s = (iso: string) => Date.parse(iso) / 1000;
  const inv = { id: 'in_9', status: 'paid', amount_paid: 9350, created: s('2027-01-05T08:00:00Z'), billing_reason: 'subscription_cycle', status_transitions: { paid_at: s('2027-01-05T08:00:00Z') },
    metadata: {}, customer: 'cus_x', payments: { data: [] }, lines: { data: [
      { amount: 9000, metadata: {}, period: { start: s('2027-01-05T08:00:00Z'), end: s('2027-04-05T08:00:00Z') } },
      { amount: 350, metadata: { returned_debit: 'in_2' }, period: { start: s('2026-10-09T08:00:00Z'), end: s('2026-10-09T08:00:00Z') } }] } } as unknown as Stripe.Invoice;
  const none = { list: () => ({ async *[Symbol.asyncIterator]() {} }) };
  const st = { invoices: { list: () => Object.assign(Promise.resolve({ data: [inv] }), { async *[Symbol.asyncIterator]() { yield inv; } }) }, refunds: none, creditNotes: none, disputes: none } as unknown as Stripe;
  it('does not move the period of the invoice it travels in', () => {
    expect(invoicePeriod(inv)).toEqual({ start: Date.parse('2027-01-05T08:00:00Z'), end: Date.parse('2027-04-05T08:00:00Z') });
  });
  it('is not given back with the fee, nor shared with an instructor', async () => {
    const mid = (Date.parse('2027-01-05T08:00:00Z') + Date.parse('2027-04-05T08:00:00Z')) / 2;
    expect((await refundFor(st, 'sub_x', mid)).total).toBe(45);
    expect((await moves(st, ['sub_x'])).map((m) => m.amount)).toEqual([90]);
  });
  it('shows on its own in the month\u2019s money, and the money is what came in', () => {
    const raw: Raw = { tx: [], payouts: [], available: 0, pending: 0, whole: true, rule: { days: [10], keep: 0, known: true }, missing: [], billed: [{ at: NOW, amount: 38.5, extra: 3.5 }], cash: [{ at: NOW, amount: 38.5, extra: 3.5 }] };
    const m = overview(raw, [], null, [], NOW).months.find((x) => x.month === '2027-02')!;
    expect(m.real).toMatchObject({ cash: 38.5, extra: 7 });
  });
  it('is not in the amount an early leave starts from', async () => {
    const q = await leaveQuote(st, { ...demo('sub_demoGarcia01'), id: 'sub_x' } as Stripe.Subscription);
    if (q.applies) expect(q.paid).toBe(90); else expect(q.applies).toBe(false);
  });
});

describe('the emails', () => {
  const env = testEnv(), langs = ['es', 'ca', 'en', 'ja'] as const;
  const ctx = (lang: typeof langs[number]) => ({ env, to: 'x@example.com', toName: 'X', hello: 'Marta', lang });
  it('have every word in four languages and leave no placeholder unfilled', async () => {
    outbox.length = 0;
    for (const l of langs) {
      const c = ctx(l) as never, o = { amount: 39, dueMs: NOW, method: { type: 'sepa_debit', last4: '1234' } };
      await member.paymentFailed(c, { ...o, retry: true, free: true }); await member.paymentFailed(c, { ...o, retry: false, free: false });
      await member.debitFee(c, { fee: 3.5, dueMs: NOW, nextMs: NOW + 25 * DAY, total: 39 }); await member.debitFeeOff(c, { fee: 3.5, dueMs: NOW }); await member.termsNotice(c, NOW + 40 * DAY);
      await member.renewal(c, { chargeMs: NOW, fromMs: NOW, toMs: NOW + 30 * DAY, method: null, people: [], period: 'monthly', extra: 3.5 });
    }
    expect(outbox).toHaveLength(24);
    for (const m of outbox) { expect(m.subject + m.text).not.toMatch(/[{}]|undefined|NaN/); }
    for (const k of ['line', 'body', 'off_body']) for (const l of langs) expect(E.debit_fee[k][l]).toBeTruthy();
  });
  it('say the full amount of the next payment, and in the renewal notice too', async () => {
    outbox.length = 0;
    await member.debitFee(ctx('es') as never, { fee: 3.5, dueMs: NOW, nextMs: NOW + 25 * DAY, total: 39 });
    expect(outbox[0].text).toMatch(/42,50\s€/);
  });
});

describe('the panel\u2019s family', () => {
  it('knows what was decided', () => {
    expect([ROCA, BOSCH, GIL].map((id) => family(demo(id), NOW).debit!.state)).toEqual(['ask', 'free', 'added']);
    expect(family(demo('sub_demoGarcia01'), NOW).debit).toBeNull();
  });
});
