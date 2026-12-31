// What the public forms must not let a stranger do: send their words to
// somebody else's inbox, use up the day's email, keep guessing the panel's
// code, shrink a refund, or rename a former member.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import { sendCode } from '../src/panel/auth.ts';
import { outbox } from '../src/email/send.ts';
import { FAMILY, post, testEnv } from './helpers.ts';
import type { Env } from '../src/env.ts';

interface Sub { id: string; status: string; created: number; metadata: Record<string, string> }
const stripeNow = { customers: [] as { id: string; name: string; phone: string | null }[], subs: [] as Sub[], told: [] as [string, unknown][], meta: [] as Record<string, string>[] };
const list = (data: unknown[]) => Promise.resolve({ data, has_more: false });

vi.mock('../src/stripe.ts', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  stripe: () => ({
    customers: {
      list: () => list(stripeNow.customers),
      create: async (p: unknown) => { stripeNow.told.push(['create', p]); return { id: 'cus_new' }; },
      update: async (id: string, p: unknown) => { stripeNow.told.push([`update ${id}`, p]); return { id }; }
    },
    subscriptions: {
      list: () => list(stripeNow.subs),
      update: async (_id: string, p: { metadata: Record<string, string> }) => { Object.assign(stripeNow.subs[0].metadata, p.metadata); }
    },
    invoices: { list: () => list([]) },
    checkout: { sessions: { create: async (p: { subscription_data: { metadata: Record<string, string> } }) => {
      stripeNow.meta.push(p.subscription_data.metadata);
      return { id: 'cs_1', url: 'https://checkout.example/1' };
    } } }
  }),
  priceIds: async (_st: unknown, keys: string[]) => Object.fromEntries(keys.map((k) => [k, `price_${k}`])),
  paymentConfig: async () => 'pmc_1'
}));

beforeEach(() => { outbox.length = 0; Object.assign(stripeNow, { customers: [], subs: [], told: [], meta: [] }); });
afterEach(() => { vi.useRealTimers(); });

const NOTICE = { lang: 'es', name: 'Premio gratis para ti', email: 'victima@example.com', statement: 'Llama al 900 000 000' };
const member = () => {
  stripeNow.customers = [{ id: 'cus_1', name: 'Marta Vidal', phone: null }];
  stripeNow.subs = [{ id: 'sub_1', status: 'active', created: Math.floor(Date.now() / 1000) - 86400, metadata: {} }];
};

describe('the withdrawal form', () => {
  it('puts nothing typed into the email to an address with no membership', async () => {
    await worker.fetch(post('/withdrawal', NOTICE), testEnv());
    const ack = outbox.find((m) => m.tag === 'withdrawal')!;
    const all = `${ack.subject} ${ack.html} ${ack.text} ${ack.toName}`;
    expect(all).not.toContain('Premio');
    expect(all).not.toContain('900 000');
  });

  it('stops after twenty a day that match no membership, and never stops a member', async () => {
    const env = testEnv();
    for (let i = 0; i < 20; i++) {
      expect((await worker.fetch(post('/withdrawal', { ...NOTICE, email: `v${i}@example.com` }), env)).status).toBe(200);
    }
    const sent = outbox.length;
    const over = await worker.fetch(post('/withdrawal', NOTICE), env);
    expect(over.status).toBe(429);
    expect(await over.json()).toHaveProperty('errors.0.message');
    expect(outbox).toHaveLength(sent);
    member();
    expect((await worker.fetch(post('/withdrawal', NOTICE), env)).status).toBe(200);
    expect(outbox).toHaveLength(sent + 2);
  });

  it('keeps the date of the first notice when a second one arrives', async () => {
    member();
    const env = testEnv();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T10:00:00Z') });
    await worker.fetch(post('/withdrawal', NOTICE), env);
    vi.setSystemTime(new Date('2027-01-13T10:00:00Z'));
    expect((await worker.fetch(post('/withdrawal', NOTICE), env)).status).toBe(200);
    expect(stripeNow.subs[0].metadata.withdrawal_at).toBe('2027-01-10T10:00:00.000Z');
  });
});

describe('the panel code, asked for again and again', () => {
  const WHO = 'admin@aikidomusubi.com';
  const from = (ip: string) => new Request('https://api.example/panel/entrar', { method: 'POST', headers: { 'cf-connecting-ip': ip } });
  async function ask(env: Env, ips: string[]) {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T00:00:00Z') });
    for (const [i, ip] of ips.entries()) {
      vi.setSystemTime(Date.parse('2027-01-10T00:00:00Z') + i * 61_000);
      await sendCode(from(ip), env, WHO);
    }
    return outbox.length;
  }

  it('sends five a day to one network', async () => {
    expect(await ask(testEnv(), Array(50).fill('1.1.1.1'))).toBe(5);
  });
  it('and twenty a day to one address, however many networks ask', async () => {
    expect(await ask(testEnv(), Array.from({ length: 50 }, (_, i) => `10.0.0.${i}`))).toBe(20);
  });
  it('leaves another network its five when one has used its own', async () => {
    expect(await ask(testEnv(), [...Array(8).fill('1.1.1.1'), '2.2.2.2'])).toBe(6);
  });
});

describe('a signup with the email of a former member', () => {
  const signup = () => worker.fetch(post('/checkout', { ...FAMILY, phone: '600 000 000' }),
    testEnv({ ENVIRONMENT: 'test', STRIPE_SECRET_KEY: 'sk_test_x' }));

  it('under another name, leaves their record alone and starts a new one', async () => {
    stripeNow.customers = [{ id: 'cus_1', name: 'Marta Vidal', phone: '+34611111111' }];
    expect((await signup()).status).toBe(200);
    expect(stripeNow.told.map((t) => t[0])).toEqual(['create']);
  });
  it('under the same name, uses the record again without overwriting it', async () => {
    stripeNow.customers = [{ id: 'cus_1', name: 'ana garcia lopez', phone: '+34611111111' }];
    expect((await signup()).status).toBe(200);
    expect(stripeNow.told).toHaveLength(1);
    expect(stripeNow.told[0][0]).toBe('update cus_1');
    expect(Object.keys(stripeNow.told[0][1] as object)).toEqual(['metadata']);
  });
});

describe('the free keikogi', () => {
  const env = () => testEnv({ ENVIRONMENT: 'test', STRIPE_SECRET_KEY: 'sk_test_x' });
  const signup = async (e: Env) => {
    expect((await worker.fetch(post('/checkout', FAMILY), e)).status).toBe(200);
    return stripeNow.meta[0];
  };
  const past = (status: string) => {
    stripeNow.customers = [{ id: 'cus_1', name: 'Ana García López', phone: null }];
    stripeNow.subs = [{ id: 'sub_1', status, created: 0, metadata: { keikogi: 'due', m1_name: 'Ana García López', m1: 'cat=adult;rate=general;kind=full' } }];
  };

  it('goes to everybody who is new', async () => {
    expect((await signup(env())).keikogi_due).toBe('m1,m2,m3');
  });
  it('is not given to somebody the register already had, whatever their email then', async () => {
    const e = env();
    await e.KV.put('reg:snap', JSON.stringify({ at: 0, header: [], problems: [], rows: [{ id: 'A-1', estado: 'baja',
      nombre: 'Marc', apellidos: 'García López', email_de_quien_paga: 'otro@example.com' }] }));
    expect(await signup(e)).toMatchObject({ keikogi_due: 'm1,m3', keikogi_no: 'm2' });
  });
  it('is not given again to somebody who cancelled, even if they never had one', async () => {
    past('canceled');
    expect(await signup(env())).toMatchObject({ keikogi_due: 'm2,m3', keikogi_no: 'm1' });
  });
  it('is still given to somebody whose first payment never went through', async () => {
    past('incomplete_expired');
    expect((await signup(env())).keikogi_due).toBe('m1,m2,m3');
  });
});
