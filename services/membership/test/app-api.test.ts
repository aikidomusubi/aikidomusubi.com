// The members' app's entrance (src/app-api.ts), against Stripe stood in for by
// the panel's own demo families.
import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { act, events, lang, mail, one, quote, snapshot, toFamily, toInvoice } from '../src/app-api.ts';
import { demoSubscriptions } from '../src/panel/demo.ts';
import { family, isCurrent, tasks } from '../src/panel/model.ts';
import { outbox, sender } from '../src/email/send.ts';
import { ops } from '../src/register.ts';
import * as R from '../src/roster.ts';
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

describe('the language somebody picks in the app', () => {
  const HEADER = ['id', 'estado', 'nombre', 'apellidos', 'familia', 'email_de_quien_paga', 'idioma'];
  const sheet = async (rows: string[][]) => {
    const env = testEnv();
    await env.KV.put('reg:snap', JSON.stringify({ at: NOW, header: HEADER, problems: [], rows: rows.map((r) => Object.fromEntries(HEADER.map((h, i) => [h, r[i] ?? '']))) }));
    return env;
  };
  const cells = async (env: ReturnType<typeof testEnv>) => (await ops(env)).map((o) => o.op === 'set' && [o.id, o.col, o.value]);
  const ROWS = [['A-0001', 'activo', 'Marta', 'Vidal Serra', 'F1', 'marta@example.com', 'español'], ['A-0002', 'activo', 'J\u00falia', 'Coll Vidal', 'F1', '', ''],
    ['A-0003', 'baja', 'Marta', 'Vidal Serra', 'F9', '', '']];
  const marta = { name: 'marta vidal  serra', email: 'Marta@example.com', by: 'Marta' };

  it('goes on their own row at once, and their membership\u2019s emails follow', async () => {
    const env = await sheet(ROWS), { st, told } = fake();
    expect(await lang(env, st, { ...marta, lang: 'ca', ref: GARCIA }, NOW)).toBe(true);
    // Stripe's own pages have no Catalan
    expect(told.find((x) => x.startsWith('customer'))).toContain('"preferred_locales":["es"]');
    expect(await cells(env)).toEqual([['A-0001', 'idioma', 'catal\u00e0']]);
    expect((await one(env, st, GARCIA, NOW)).families[0].lang).toBe('ca');
    expect(await events(env, GARCIA)).toMatchObject([{ a: 'lang', by: 'Marta' }]);
    // the same again writes nothing; another one replaces what the sheet has not yet taken
    const before = await env.KV.get('reg:out');
    await lang(env, st, { ...marta, lang: 'ca', ref: GARCIA }, NOW);
    expect(await env.KV.get('reg:out')).toBe(before);
    expect(await events(env, GARCIA)).toHaveLength(1);
    await lang(env, st, { ...marta, lang: 'en' }, NOW);
    expect(await cells(env)).toEqual([['A-0001', 'idioma', 'english']]);
  });
  it('somebody on pause still has a language', async () => {
    const env = await sheet([ROWS[2], ['A-0004', 'pausado', 'Pol', 'Riba Soler', 'F4', 'pol@example.com', '']]), { st } = fake();
    expect(await lang(env, st, { name: 'Pol Riba Soler', email: 'pol@example.com', by: 'Pol', lang: 'en' }, NOW)).toBe(true);
    expect(await cells(env)).toEqual([['A-0004', 'idioma', 'english']]);
  });
  it('somebody who does not pay changes their own row and nobody\u2019s emails', async () => {
    const env = await sheet(ROWS), { st } = fake(), was = (await one(env, st, GARCIA, NOW)).families[0].lang;
    expect(await lang(env, st, { name: 'J\u00falia Coll Vidal', email: '', by: 'J\u00falia', lang: 'ja' }, NOW)).toBe(true);
    expect(await cells(env)).toEqual([['A-0002', 'idioma', '\u65e5\u672c\u8a9e']]);
    expect((await one(env, st, GARCIA, NOW)).families[0].lang).toBe(was);
  });
  it('a family still in the transition is written to in it, only when it is the payer\u2019s choice', async () => {
    for (const [who, want] of [[marta, 'en'], [{ name: 'J\u00falia Coll Vidal', email: '', by: 'J\u00falia' }, 'es']] as const) {
      const env = await sheet(ROWS), { st } = fake();
      await R.put(env, { id: 'house1', key: 'F1', status: 'pending', email: 'marta@example.com', name: 'Marta', lang: 'es', people: [], notes: [], log: [], sent: {}, old: {} } as unknown as R.Household);
      await env.KV.put('roster:index', JSON.stringify(['house1']));
      await lang(env, st, { ...who, lang: 'en' }, NOW);
      expect((await R.get(env, 'house1'))?.lang).toBe(want);
    }
  });
  it('guesses nobody, refuses what is not a language, and says when to try again', async () => {
    const env = await sheet(ROWS), { st } = fake();
    expect(await lang(env, st, { name: 'Marta Vidal', email: '', by: 'x', lang: 'ca' }, NOW)).toBe(true);
    expect(await lang(env, st, { ...marta, lang: 'fr' }, NOW)).toBe(true);
    expect(await cells(env)).toEqual([]);
    // a membership that cannot be read does not stop the sheet
    expect(await lang(env, st, { ...marta, lang: 'ca', ref: 'nonsense' }, NOW)).toBe(false);
    expect(await cells(env)).toHaveLength(1);
  });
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
  it('the invitations leave from the treasury\u2019s mailbox, and nothing else can choose a sender', async () => {
    outbox.length = 0;
    await mail(testEnv(), { to: 'a@example.com', subject: 's', html: 'h', from: 'admin' });
    await mail(testEnv(), { to: 'a@example.com', subject: 's', html: 'h', from: 'ceo@example.com' });
    expect(outbox.map((m) => sender(testEnv(), m))).toEqual(['admin@aikidomusubi.com', 'no-reply@aikidomusubi.com']);
  });
  it('a former member keeps the date it ended', () => {
    const old = demoSubscriptions(NOW).filter((s) => s.status === 'canceled').map((s) => toFamily(s, NOW));
    expect(old.length).toBeGreaterThan(0);
    for (const f of old) expect(f.ended).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
});
