// The members' app's entrance (src/app-api.ts), against Stripe stood in for by
// the panel's own demo families.
import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { act, events, mail, one, quote, snapshot, toFamily, toInvoice } from '../src/app-api.ts';
import { demoSubscriptions } from '../src/panel/demo.ts';
import { family, isCurrent, tasks } from '../src/panel/model.ts';
import { outbox } from '../src/email/send.ts';
import { testEnv } from './helpers.ts';
import { fakeStripe } from './fake-stripe.ts';

const NOW = Date.parse('2027-02-10T10:00:00Z');
const fake = (subs = demoSubscriptions(NOW)) => fakeStripe(subs, NOW);
const GARCIA = 'sub_demoGarcia01', LATE = 'sub_demoFerrer01';

describe('what the app reads', () => {
  it('has every membership the panel has, with the same amounts and the same work to do', async () => {
    const { st } = fake(), s = await snapshot(testEnv(), st, '2026-01-01', NOW), subs = demoSubscriptions(NOW);
    const fams = subs.filter(isCurrent).map((x) => family(x, NOW));
    expect(s.families.filter((f) => !f.ended).map((f) => [f.ref, f.total])).toEqual(fams.map((f) => [f.id, f.total]));
    const n = (k: string) => tasks(fams).filter((t) => t.kind === k).length, people = s.families.filter((f) => !f.ended && !(f.withdrawal?.inWindow)).flatMap((f) => f.people);
    expect(people.filter((p) => p.paper === 'due').length).toBe(n('paper'));
    expect(people.filter((p) => p.keikogi === 'later' || p.keikogi === 'ready').length).toBe(n('keikogi'));
    expect(people.filter((p) => p.sc === 'pending').length).toBe(n('sc'));
    expect(people.filter((p) => p.ageFrom).length).toBe(n('age'));
    expect(s.invoices.filter((i) => i.status === 'open').length).toBe(n('cash'));
    expect(s.invoices.filter((i) => i.status === 'failed').length).toBe(n('money'));
  });
  it('never carries a date of birth, a phone number or an address', async () => {
    const { st } = fake(), j = JSON.stringify(await snapshot(testEnv(), st, '2026-01-01', NOW));
    expect(j).not.toMatch(/bym|2014-03|phone|address/);
  });
  it('calls an unpaid card invoice failed, and an unpaid cash one open', () => {
    const i = { id: 'in_1', status: 'open', amount_remaining: 3900, amount_paid: 0, created: NOW / 1000, metadata: {}, lines: { data: [] }, parent: { subscription_details: { subscription: 'sub_x' } } } as unknown as Stripe.Invoice;
    expect(toInvoice(i, false)).toMatchObject({ status: 'failed', method: 'card', amount: 39 });
    expect(toInvoice(i, true)).toMatchObject({ status: 'open', method: 'cash' });
    expect(toInvoice({ ...i, status: 'void' } as Stripe.Invoice, true)).toBeNull();
    expect(toInvoice({ ...i, amount_remaining: 0 } as Stripe.Invoice, true)).toBeNull();
  });
  it('refuses a date that is not one', async () => { await expect(snapshot(testEnv(), fake().st, 'ayer', NOW)).rejects.toThrow(); });
});

describe('what the app changes', () => {
  it('goes through the panel\u2019s own actions, and says who did it', async () => {
    const env = testEnv(), { st } = fake();
    const r = await act(env, st, GARCIA, 'paper', 2, 'Tesorera');
    expect(r.ok && r.now.families[0].people.find((p) => p.slot === 2)?.paper).toBe('done');
    expect(await events(env, GARCIA)).toMatchObject([{ a: 'paper', slot: 2, by: 'Tesorera' }]);
    expect(r.ok && r.now.recent).toHaveLength(1);
    const u = await act(env, st, GARCIA, 'paper_undo', 2, 'Tesorera');
    expect(u.ok && u.now.families[0].people.find((p) => p.slot === 2)?.paper).toBe('due');
  });
  it('marks cash received once, with its receipt, and the second press changes nothing', async () => {
    const env = testEnv(), { st, told } = fake(); outbox.length = 0;
    expect((await quote(st, LATE, 'cash_paid', null)).collect).toBeGreaterThan(0);
    const r = await act(env, st, LATE, 'cash_paid', null, 'Tesorera');
    expect(r.ok && r.now.invoices[0].status).toBe('paid');
    expect(outbox).toHaveLength(1);
    expect((await act(env, st, LATE, 'cash_paid', null, 'Tesorera')).ok).toBe(false);
    expect(told.filter((x) => x.startsWith('pay'))).toHaveLength(1);
    expect(outbox).toHaveLength(1);
  });
  it('refuses what is not an action, a person who is not there, and a membership that is not ours', async () => {
    const env = testEnv(), { st, told } = fake();
    for (const [ref, a, n] of [[GARCIA, 'delete', null], [GARCIA, 'paper', 9], [GARCIA, 'paper', null], [GARCIA, 'withdraw', null], ['sub_nobody1234', 'cancel', null], ['../x', 'cancel', null]] as const) {
      expect((await act(env, st, ref, a, n, 'X')).ok).toBe(false);
    }
    expect(told).toHaveLength(0);
  });
  it('leaves nothing but letters in the name it writes down', async () => {
    const env = testEnv(), { st } = fake();
    await act(env, st, GARCIA, 'paper', 2, '<b>Ana</b>@x');
    expect((await events(env, GARCIA))[0].by).toBe('bAnabx');
  });
  it('gives back one membership with only its own invoices', async () => {
    const r = await one(testEnv(), fake().st, LATE, NOW);
    expect(r.families).toHaveLength(1);
    expect(new Set(r.invoices.map((i) => i.sub))).toEqual(new Set([LATE]));
  });
});

describe('the app\u2019s emails', () => {
  it('go to one address, with a plain-text half', async () => {
    outbox.length = 0;
    expect(await mail(testEnv(), { to: 'a@example.com', subject: 'Tu código\r\nBcc: x@y.z', html: '<style>p{}</style><p>Hola &amp; <b>123 456</b></p><a href="https://x.test">abrir</a>' })).toBe(true);
    expect(outbox[0]).toMatchObject({ to: 'a@example.com', subject: 'Tu código Bcc: x@y.z', text: 'Hola & 123 456\nabrir (https://x.test)' });
    for (const to of ['a@b.c,d@e.f', 'a b@c.d', '', 'x <a@b.c>']) expect(await mail(testEnv(), { to, subject: 's', html: 'h' })).toBe(false);
    expect(outbox).toHaveLength(1);
  });
  it('a former member keeps the date it ended', () => {
    const old = demoSubscriptions(NOW).filter((s) => s.status === 'canceled').map((s) => toFamily(s, NOW));
    expect(old.length).toBeGreaterThan(0);
    for (const f of old) expect(f.ended).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
});
