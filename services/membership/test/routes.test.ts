// The routes, end to end inside the Worker, without Stripe: origin checks,
// unknown fields, the honeypot, validation messages in the right language,
// invite tokens, webhook signatures and repeats, and the emails' rendering.
import { afterEach, describe, expect, it, beforeEach, vi } from 'vitest';
import Stripe from 'stripe';
import worker from '../src/index.ts';
import { FAMILY, post, testEnv } from './helpers.ts';
import * as R from '../src/roster.ts';
import { checkInvite, createInvite, markUsed } from '../src/invite.ts';
import { sign, verify } from '../src/crypto.ts';
import { outbox } from '../src/email/send.ts';
import * as member from '../src/email/member.ts';
import { CATALOG } from '../src/data.ts';
import { Pricing, type Member } from '../src/pricing.ts';
import { refundFor } from '../src/refund.ts';
import { leaveQuote } from '../src/leave.ts';

const FAMILY_MEMBERS = [1, 2, 3].map((slot) => ({ slot, cat: slot === 3 ? 'youth' : 'adult', rate: 'general' })) as unknown as Member[];

beforeEach(() => { outbox.length = 0; });

describe('POST /checkout', () => {
  it('prices a valid signup and, without Stripe, ends at the thank-you page', async () => {
    const res = await worker.fetch(post('/checkout', FAMILY), testEnv());
    expect(res.status).toBe(200);
    const body = await res.json() as { url: string; dev: { total: number } };
    expect(body.url).toBe('https://aikidomusubi.com/inscripcion/gracias/');
    expect(body.dev.total).toBe(221);   // 99 + 69 + 53
  });
  it('refuses another origin', async () => {
    const res = await worker.fetch(post('/checkout', FAMILY, { origin: 'https://evil.example' }), testEnv({ ENVIRONMENT: 'test' }));
    expect(res.status).toBe(403);
  });
  it('refuses unknown fields, such as an amount', async () => {
    const res = await worker.fetch(post('/checkout', { ...FAMILY, amount: '1' }), testEnv());
    expect(res.status).toBe(400);
  });
  it('gives nothing away to a bot that fills the honeypot', async () => {
    const res = await worker.fetch(post('/checkout', { ...FAMILY, website: 'http://spam' }), testEnv());
    expect(res.status).toBe(422);
  });
  it('returns field errors in the page’s language', async () => {
    const res = await worker.fetch(post('/checkout', { ...FAMILY, lang: 'ca', terms: '' }), testEnv());
    expect(res.status).toBe(422);
    const body = await res.json() as { errors: { field: string; message: string }[] };
    expect(body.errors[0]).toMatchObject({ field: 'terms', message: 'Accepta les condicions de la quota.' });
  });
  it('without JavaScript, answers with a page listing the errors', async () => {
    const res = await worker.fetch(post('/checkout', { ...FAMILY, email: 'x' }, { json: false }), testEnv());
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Ese correo no parece válido');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
  });
  it('refuses an oversized body', async () => {
    const res = await worker.fetch(post('/checkout', { ...FAMILY, p1_given: 'x'.repeat(11000) }), testEnv());
    expect(res.status).toBe(400);
  });
});

describe('a member signing up without their link', () => {
  const HEAD = 'familia;nombre;apellidos;email_de_quien_paga;nacimiento_menores;espacio;fecha_alta;cuota_actual;categoria_actual;importe;forma_pago;pagado_desde;pagado_hasta;debe;abono_polideportivo;sigue;notas';
  const member = async (until: string) => {
    const env = testEnv();
    const row = `1;Ana;García López;ana.garcia@example.com;;badalona;2024;anual;adulto;290;efectivo;;${until};0;no;sí;`;
    await R.load(env, R.fromSheet(`${HEAD}\n${row}`, Date.now()).households, 'test', Date.now());
    return env;
  };
  it('is told to wait when they have paid far beyond today', async () => {
    const res = await worker.fetch(post('/checkout', FAMILY), await member('2099-10-31'));
    expect(res.status).toBe(422);
    const body = await res.json() as { errors: { code: string; message: string }[] };
    expect(body.errors[0]).toMatchObject({ code: 'member_early' });
    expect(body.errors[0].message).toContain('te mandaremos tu enlace');
  });
  it('goes through once their fee is due, with an invite of theirs made for them', async () => {
    const env = await member('2026-12-31');
    const res = await worker.fetch(post('/checkout', FAMILY), env);
    expect(res.status).toBe(200);
    expect((await R.all(env))[0].inviteId).toBeTruthy();
  });
});

describe('invites', () => {
  it('work once, for their email, before they expire', async () => {
    const env = testEnv();
    const now = Date.now();
    const { token, id } = await createInvite(env, { email: 'Marta.Vidal@example.com' });
    expect(await checkInvite(env, token, 'marta.vidal@example.com', now)).toMatchObject({ ok: true, proration: 'none' });
    expect(await checkInvite(env, token, 'other@example.com', now)).toEqual({ ok: false, code: 'invite_email' });
    expect(await checkInvite(env, token, 'marta.vidal@example.com', now + 31 * 86400000)).toEqual({ ok: false, code: 'invite_expired' });
    await markUsed(env, id, 'sub_123');
    expect(await checkInvite(env, token, 'marta.vidal@example.com', now)).toEqual({ ok: false, code: 'invite_used' });
  });
  it('reject a tampered token', async () => {
    const env = testEnv();
    const { token } = await createInvite(env, { email: 'a@example.com' });
    const [body, sig] = token.split('.');
    const forged = body.slice(0, -2) + (body.endsWith('A') ? 'B' : 'A') + body.slice(-1) + '.' + sig;
    expect(await checkInvite(env, forged, 'a@example.com', Date.now())).toEqual({ ok: false, code: 'invite_invalid' });
    expect(await checkInvite(env, 'nonsense', 'a@example.com', Date.now())).toEqual({ ok: false, code: 'invite_invalid' });
  });
  it('carry no email in the token', async () => {
    const env = testEnv();
    const { token } = await createInvite(env, { email: 'secret.person@example.com' });
    expect(atob(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).not.toContain('secret');
  });
  it('can fix the 5th of the first charge', async () => {
    const env = testEnv();
    const anchor = Date.parse('2027-02-05T08:00:00Z');
    const { token } = await createInvite(env, { email: 'a@example.com', anchor, days: 400 });
    const r = await checkInvite(env, token, 'a@example.com', Date.parse('2027-01-10T10:00:00Z'));
    expect(r).toMatchObject({ ok: true, anchor });
  });
});

describe('signed tokens', () => {
  it('round-trip and reject the wrong key', async () => {
    const t = await sign({ a: 1 }, 'k'.repeat(32));
    expect(await verify(t, 'k'.repeat(32))).toEqual({ a: 1 });
    expect(await verify(t, 'j'.repeat(32))).toBeNull();
  });
});

describe('POST /stripe/webhook', () => {
  const env = testEnv({ ENVIRONMENT: 'test', STRIPE_SECRET_KEY: 'sk_test_unit' });
  const event = JSON.stringify({ id: 'evt_unit_1', object: 'event', type: 'customer.created', data: { object: {} } });
  const hook = async (payload: string, header: string) => worker.fetch(new Request('https://api.aikidomusubi.com/stripe/webhook', {
    method: 'POST', headers: { 'stripe-signature': header, 'content-type': 'application/json' }, body: payload
  }), env);

  it('refuses a bad signature with 400', async () => {
    expect((await hook(event, 't=1,v1=deadbeef')).status).toBe(400);
  });
  it('handles an event once and acknowledges a repeat without doing it again', async () => {
    const s = new Stripe('sk_test_unit');
    const header = await s.webhooks.generateTestHeaderStringAsync({
      payload: event, secret: env.STRIPE_WEBHOOK_SECRET, cryptoProvider: Stripe.createSubtleCryptoProvider()
    });
    const first = await hook(event, header);
    expect(first.status).toBe(200);
    expect(await first.text()).toBe('ok');
    const again = await hook(event, header);
    expect(await again.text()).toBe('ok (repeat)');
  });
});

describe('emails', () => {
  const env = testEnv();
  it('the confirmation carries every date, the terms and the withdrawal form, and escapes names', async () => {
    await member.confirmation({ env, lang: 'es', to: 'ana@example.com', toName: 'Ana', hello: 'Ana' }, {
      people: [
        { slot: 1, name: '<b>Ana</b> García', cat: 'adult', rate: 'general', kind: 'full', venue: null, sc: null, bym: null, amount: 99 },
        { slot: 2, name: 'Marc García', cat: 'adult', rate: 'general', kind: 'family', venue: null, sc: null, bym: null, amount: 54 },
        { slot: 3, name: 'Lía García', cat: 'youth', rate: 'general', kind: 'family', venue: null, sc: null, bym: '2014-03', amount: 30 }
      ],
      period: 'quarterly', signupMs: Date.parse('2027-01-20T17:04:00Z'), anchorMs: Date.parse('2027-02-05T08:00:00Z'),
      todayAmount: 30.99, method: { type: 'sepa_debit', last4: '3000' }, processing: true, under18: true, keikogi: 3,
      scVenues: [], withdrawBy: Date.parse('2027-02-03T12:00:00Z'), termsVersion: '2027-01'
    });
    const m = outbox[0];
    expect(m.subject).toBe('Inscripción hecha: 3 personas, trimestral');
    expect(m.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(m.html).not.toContain('<b>Ana</b>');
    for (const s of ['30,99', '5 de febrero de 2027', '183', 'mayo, agosto, noviembre y febrero', '3 de febrero de 2027',
      'Formulario de desistimiento', 'Associació Aikido Musubi', 'domiciliación SEPA acabada en 3000', '3 keikogi']) {
      expect(m.html).toContain(s);
    }
    expect(m.text).toContain('Formulario de desistimiento');
    expect(m.text).not.toMatch(/<(p|table|td|a) /);
  });
  it('tells somebody who was a member before that there is no keikogi, in every language', async () => {
    const who = { slot: 1, name: 'Ana <García>', cat: 'adult' as const, rate: 'general' as const, kind: 'full' as const, venue: null, sc: null, bym: null, amount: 135 };
    for (const lang of ['es', 'ca', 'en', 'ja'] as const) {
      outbox.length = 0;
      await member.confirmation({ env, lang, to: 'ana@example.com', toName: 'Ana', hello: 'Ana' }, {
        people: [who], period: 'quarterly', signupMs: Date.parse('2027-01-20T17:04:00Z'), anchorMs: Date.parse('2027-02-05T08:00:00Z'),
        todayAmount: 0, method: { type: 'card', last4: '4242' }, processing: false, under18: false, keikogi: 0, noKeikogi: [who.name],
        scVenues: [], withdrawBy: Date.parse('2027-02-03T12:00:00Z'), termsVersion: '2027-01.4'
      });
      expect(outbox[0].text).toContain({ es: 'por primera vez', ca: 'per primera vegada', en: 'for the first time', ja: '初めて入会される方' }[lang]);
      expect(outbox[0].html).toContain('Ana &lt;García&gt;');
    }
  });
  it('asks a new member for the paper form, and a current member (invite) for nothing', async () => {
    const base = {
      people: [{ slot: 1, name: 'Ana García', cat: 'adult' as const, rate: 'general' as const, kind: 'full' as const, venue: null, sc: null, bym: null, amount: 53 }],
      period: 'monthly' as const, signupMs: Date.parse('2026-12-17T17:04:00Z'), anchorMs: Date.parse('2027-01-05T08:00:00Z'),
      todayAmount: 0, method: { type: 'card' as const, last4: '4242' }, processing: false, under18: true, keikogi: 0,
      scVenues: [], withdrawBy: Date.parse('2026-12-31T12:00:00Z'), termsVersion: '2027-01'
    };
    const ctx = { env, lang: 'es' as const, to: 'ana@example.com', toName: 'Ana', hello: 'Ana' };
    outbox.length = 0;
    await member.confirmation(ctx, base);
    expect(outbox[0].html).toContain('hoja de inscripción firmada');
    await member.confirmation(ctx, { ...base, invited: true });
    expect(outbox[1].html).not.toContain('hoja de inscripción');
    expect(outbox[1].html).not.toContain('autorización para menores');
    expect(outbox[1].html).not.toContain('Lo que queda');
  });
  it('renders in all four languages', async () => {
    for (const lang of ['es', 'ca', 'en', 'ja'] as const) {
      await member.renewal({ env, lang, to: 'x@example.com', toName: 'X', hello: 'X' }, {
        chargeMs: Date.parse('2027-05-05T08:00:00Z'), fromMs: Date.parse('2027-05-05T08:00:00Z'), toMs: Date.parse('2027-08-04T08:00:00Z'),
        method: { type: 'card', last4: '4242' }, period: 'quarterly',
        people: [{ slot: 1, name: 'X Y', cat: 'adult', rate: 'general', kind: 'full', venue: null, sc: null, bym: null, amount: CATALOG.prices.quarterly.adults.fee }]
      });
    }
    expect(outbox.map((m) => m.subject)).toEqual([
      'Tu cuota se renueva el 5 de mayo: 99\u00a0€',
      'La teva quota es renova el 5 de maig: 99\u00a0€',
      'Your membership renews on 5 May: 99\u00a0€',
      '5月5日に会費が更新されます：99ユーロ'
    ]);
    expect(outbox[1].text).toContain("4 d'agost de 2027");
  });
});

describe('POST /withdrawal', () => {
  const REQ = { lang: 'es', name: 'Marta Vidal', email: 'marta.otra@example.com', statement: 'Quiero desistir. Me inscribí con marta@gmail.com.' };
  it('a request that matches no membership still reaches the dojo, and the person gets the acknowledgement', async () => {
    const res = await worker.fetch(post('/withdrawal', REQ), testEnv());
    expect(res.status).toBe(200);
    expect(outbox.map((m) => m.tag).sort()).toEqual(['admin_withdrawal', 'withdrawal']);
  });
  it('a sales pitch with a link, from no member, is answered like any other and sends nothing', async () => {
    const pitch = { lang: 'es', name: 'Katherine', email: 'hello@leads.example', statement: 'Hey team, I wrote this using the contact form on your website. Go to https://leads.example and click the blue phone icon.' };
    const res = await worker.fetch(post('/withdrawal', pitch), testEnv());
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty('receivedAt');
    expect(outbox).toHaveLength(0);
    const www = await worker.fetch(post('/withdrawal', { ...pitch, statement: 'Visit www.leads.example' }, { json: false }), testEnv());
    expect(www.status).toBe(303);
    expect(outbox).toHaveLength(0);
  });
});

// January, for a current member with a link (first charge 5 January 2027): the
// month is paid in full whenever they sign up in it, by card or in cash. Run
// through the real route, with Stripe's answers made up and its requests read.
describe('an invited member who signs up around the first of January', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const FIRST = Date.parse('2027-01-05T08:00:00Z'), day = (s: unknown) => new Date(Number(s) * 1000).toISOString().slice(0, 10);
  async function signup(at: string, method: 'cash' | 'stripe', period = 'monthly', off = 0) {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(at) });
    const env = testEnv({ ENVIRONMENT: 'test', STRIPE_SECRET_KEY: 'sk_test_x' });
    const { token } = await createInvite(env, { email: FAMILY.email, proration: 'none', anchor: FIRST, expires: Date.parse('2027-01-31T22:00:00Z') });
    let sent: URLSearchParams | null = null, n = 0;
    vi.stubGlobal('fetch', async (u: string | URL | Request, o?: RequestInit) => {
      const url = new URL(String(u instanceof Request ? u.url : u)), p = url.pathname, body = new URLSearchParams(String(o?.body ?? ''));
      const say = (x: unknown) => new Response(JSON.stringify(x), { headers: { 'content-type': 'application/json' } });
      if (p === '/v1/prices') return say({ object: 'list', has_more: false, data: [...url.searchParams].filter(([k]) => k.startsWith('lookup_keys')).map(([, k]) => ({ id: `price_${k}`, lookup_key: k })) });
      if (p.startsWith('/v1/prices/')) return say({ id: p.slice(11), product: 'prod_monthly' });
      if (p === '/v1/payment_method_configurations') return say({ object: 'list', has_more: false, data: [{ id: 'pmc_x', name: 'Cuotas: tarjeta y SEPA', active: true }] });
      if (p === '/v1/customers' && o?.method === 'POST') return say({ id: 'cus_x' });
      if (p === '/v1/subscriptions' && o?.method === 'POST') { sent = body; return say({ id: 'sub_x' }); }
      if (p === '/v1/checkout/sessions') {
        // Stripe's own total: what is left of the period, each line rounded, plus the extra line
        sent = body; n++;
        const a = Number(body.get('subscription_data[billing_cycle_anchor]')) * 1000, months = CATALOG.periods[period].months;
        const share = body.get('subscription_data[proration_behavior]') === 'none' ? 0 : (a - Date.now()) / (a - Pricing.addMonths(a, -months));
        const lines = Pricing.price({ period: period as 'monthly', members: FAMILY_MEMBERS }, CATALOG).lineItems;
        const total = lines.reduce((x: number, l) => x + Math.round(l.unitAmount * 100 * l.quantity * share), 0) + extra(body).reduce((x, y) => x + y, 0) + (n === 1 ? off : 0);
        return say({ id: 'cs_x', url: 'https://checkout.stripe.com/x', amount_total: (paid = total) });
      }
      return say({ object: 'list', has_more: false, data: [] });
    });
    const res = await worker.fetch(post('/checkout', { ...FAMILY, invite: token, method, period }), env);
    expect(res.status).toBe(200);
    return sent! as URLSearchParams;
  }
  let paid = 0;
  const extra = (b: URLSearchParams) => [...b].filter(([k]) => /price_data.*unit_amount/.test(k)).map(([, v]) => Number(v));
  const FULL = (period: string) => Math.round(Pricing.price({ period: period as 'monthly', members: FAMILY_MEMBERS }, CATALOG).total * 100);
  it('in cash, before the 1st: from the 1st, and nothing else', async () => {
    const b = await signup('2026-12-30T12:00:00Z', 'cash', 'quarterly');
    expect([day(b.get('billing_cycle_anchor')), b.get('backdate_start_date'), b.get('metadata[grace]')]).toEqual(['2027-01-01', null, null]);
  });
  it.each([['monthly', '2027-02-01'], ['quarterly', '2027-04-01'], ['annual', '2028-01-01']])('in cash, during January, %s: counts from the 1st, next on %s', async (period, next) => {
    for (const at of ['2027-01-01T12:00:00Z', '2027-01-04T12:00:00Z', '2027-01-30T12:00:00Z']) {
      const b = await signup(at, 'cash', period);
      expect([day(b.get('backdate_start_date')), day(b.get('billing_cycle_anchor')), b.get('proration_behavior'), b.get('metadata[grace]')]).toEqual(['2027-01-01', next, 'create_prorations', '2027-01-01']);
    }
  });
  it('by card, before the 5th: nothing that day, whatever the plan', async () => {
    const b = await signup('2027-01-04T12:00:00Z', 'stripe', 'quarterly');
    expect([day(b.get('subscription_data[billing_cycle_anchor]')), b.get('subscription_data[proration_behavior]'), extra(b)]).toEqual(['2027-01-05', 'none', []]);
  });
  it.each([['monthly', '2027-02-05'], ['quarterly', '2027-04-05'], ['annual', '2028-01-05']])('by card, after the 5th, %s: the whole fee that day, next on %s', async (period, next) => {
    // the last two: Stripe rounding a cent or two away from us, corrected
    for (const [at, off] of [['2027-01-05T08:05:00Z', 0], ['2027-01-12T12:00:00Z', 0], ['2027-01-30T20:00:00Z', 1], ['2027-01-30T20:00:00Z', -2]] as const) {
      const b = await signup(at, 'stripe', period, off);
      // Checkout refuses a one-off line without proration
      expect([day(b.get('subscription_data[billing_cycle_anchor]')), b.get('subscription_data[proration_behavior]'), b.get('subscription_data[metadata][grace]')]).toEqual([next, 'create_prorations', '2027-01-05']);
      if (!off) expect(paid).toBe(FULL(period)); else expect(extra(b)).toHaveLength(1);
    }
  });
  it('counts the months from the 5th for whoever leaves early, and the days for a withdrawal', async () => {
    const at = (x: string) => Date.parse(x) / 1000, meta = { signup_id: 's', period: 'quarterly', grace: '2027-01-05', terms_version: '2027-01.3', m1: 'Ana García|adult|general|full' };
    const inv = { id: 'in_1', status: 'paid', amount_paid: 9900, billing_reason: 'subscription_create', parent: { subscription_details: { metadata: meta } }, lines: { data: [
      { amount: 9112, metadata: {}, period: { start: at('2027-01-12T12:00:00Z'), end: at('2027-04-05T08:00:00Z') } }, { amount: 788, metadata: {}, period: { start: at('2027-01-12T12:00:00Z'), end: at('2027-01-12T12:00:00Z') } }] } };
    const st = { invoices: { list: async () => ({ data: [inv] }) } } as unknown as Stripe;
    const sub = { id: 'sub_1', status: 'active', metadata: meta, latest_invoice: { ...inv, status: 'paid' }, items: { data: [{ current_period_start: at('2027-01-12T12:00:00Z'), current_period_end: at('2027-04-05T08:00:00Z') }] } } as unknown as Stripe.Subscription;
    // 7 February: the second month, from 5 February, has begun
    expect(await leaveQuote(st, sub, Date.parse('2027-02-07T12:00:00Z'))).toMatchObject({ applies: true, paid: 99, started: 2, start: FIRST });
    const r = await refundFor(st, 'sub_1', Date.parse('2027-01-20T08:00:00Z'));
    expect(r.lines[0]).toMatchObject({ start: FIRST, keep: 16.5, refund: 82.5 });   // 15 of 90 days
  });
  it('says so in the email, in the four languages, with the next charges', async () => {
    for (const lang of ['es', 'ca', 'en', 'ja'] as const) for (const cash of [false, true]) {
      await member.confirmation({ env: testEnv(), lang, to: 'x@example.com', toName: 'X', hello: 'X' }, {
        people: [{ slot: 1, name: 'X Y', cat: 'adult', rate: 'general', kind: 'full', venue: null, sc: null, bym: null, amount: 99 }], period: 'quarterly',
        signupMs: Date.parse('2027-01-12T12:00:00Z'), anchorMs: Date.parse('2027-04-05T08:00:00Z'), todayAmount: 99, method: { type: 'card', last4: '4242' }, processing: false, under18: false, keikogi: 0,
        scVenues: [], withdrawBy: Date.parse('2027-01-26T12:00:00Z'), termsVersion: '2027-01.3', invited: true, graceMs: Date.parse(cash ? '2027-01-01T08:00:00Z' : '2027-01-05T08:00:00Z'), ...(cash ? { cashFirstBy: Date.parse('2027-01-17T12:00:00Z') } : {}) });
    }
    for (const m of outbox) expect(m.subject + m.text).not.toMatch(/[{}]|undefined|NaN/);
    expect(outbox[0].text).toContain('la primera cuota, que cuenta desde el 5 de enero'); expect(outbox[0].text).toContain('abril, julio, octubre y enero');
    expect(outbox[1].text).toContain('Antes del 17 de enero'); expect(outbox[1].text).toContain('que cuenta desde el 1 de enero');
  });
  it('in the last hour before the 5th: the whole fee, in a period no longer than the plan', async () => {
    const b = await signup('2027-01-05T07:30:00Z', 'stripe', 'quarterly');
    expect([b.get('subscription_data[billing_cycle_anchor]'), extra(b), paid]).toEqual([String(Date.parse('2027-04-05T07:30:00Z') / 1000), [], FULL('quarterly')]);
  });
});
