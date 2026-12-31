// The panel: who can sign in and how, that every change needs a session and
// its token, and that the to-do list says what the demo families need.
import { describe, expect, it, beforeEach } from 'vitest';
import worker from '../src/index.ts';
import { testEnv } from './helpers.ts';
import { outbox } from '../src/email/send.ts';
import { sign } from '../src/crypto.ts';
import { demoSubscriptions } from '../src/panel/demo.ts';
import { doneMarks, family, recentMarks, tasks, toDo } from '../src/panel/model.ts';
import { activities, apply, type ActionKind } from '../src/actions.ts';
import { members as metaMembers } from '../src/meta.ts';
import { greeting } from '../src/panel/views.ts';
import { keikogiGiven, leaveMath } from '../src/leave.ts';
import type { Env } from '../src/env.ts';
import { isLate, payBy } from '../src/cash.ts';
import { cashParams } from '../src/checkout.ts';
import { Pricing } from '../src/pricing.ts';
import * as member from '../src/email/member.ts';

const API = 'https://api.aikidomusubi.com';
beforeEach(() => { outbox.length = 0; });

function form(path: string, body: Record<string, string>, cookie = '', origin = API) {
  return new Request(API + path, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.9' },
    body: new URLSearchParams(body).toString()
  });
}
const get = (path: string, cookie = '') => new Request(API + path, { headers: { cookie } });
const codeIn = () => /(\d{6}) es tu código/.exec(outbox.at(-1)?.subject ?? '')?.[1] ?? '';

async function signIn(env: Env, email = 'admin@aikidomusubi.com'): Promise<string> {
  await worker.fetch(form('/panel/entrar', { email }), env);
  const res = await worker.fetch(form('/panel/codigo', { email, code: codeIn() }), env);
  expect(res.status).toBe(303);
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
}

describe('signing in', () => {
  it('sends nobody to the panel without a session', async () => {
    const res = await worker.fetch(get('/panel/'), testEnv());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/panel/entrar');
  });
  it('answers an unknown address exactly like a known one, and sends it nothing', async () => {
    const env = testEnv();
    const a = await (await worker.fetch(form('/panel/entrar', { email: 'someone@example.com' }), env)).text();
    expect(outbox).toHaveLength(0);
    const b = await (await worker.fetch(form('/panel/entrar', { email: 'admin@aikidomusubi.com' }), env)).text();
    expect(outbox).toHaveLength(1);
    expect(a.replaceAll('someone@example.com', 'X')).toBe(b.replaceAll('admin@aikidomusubi.com', 'X'));
  });
  it('emails a six-digit code to the address itself, and not a second one within a minute', async () => {
    const env = testEnv();
    await worker.fetch(form('/panel/entrar', { email: ' Info@AikidoMusubi.com ' }), env);
    expect(outbox[0].to).toBe('info@aikidomusubi.com');
    expect(codeIn()).toMatch(/^\d{6}$/);
    await worker.fetch(form('/panel/entrar', { email: 'info@aikidomusubi.com' }), env);
    expect(outbox).toHaveLength(1);
  });
  it('lets the right code in once, and refuses a wrong one', async () => {
    const env = testEnv();
    await worker.fetch(form('/panel/entrar', { email: 'admin@aikidomusubi.com' }), env);
    const code = codeIn();
    const wrong = code === '000000' ? '111111' : '000000';
    expect((await worker.fetch(form('/panel/codigo', { email: 'admin@aikidomusubi.com', code: wrong }), env)).status).toBe(401);
    const ok = await worker.fetch(form('/panel/codigo', { email: 'admin@aikidomusubi.com', code }), env);
    expect(ok.status).toBe(303);
    expect(ok.headers.get('set-cookie')).toMatch(/^__Host-cuotas=.+; Path=\/; Secure; HttpOnly; SameSite=Lax/);
    expect((await worker.fetch(form('/panel/codigo', { email: 'admin@aikidomusubi.com', code }), env)).status).toBe(401);
  });
  it('gives up on a code after five wrong tries', async () => {
    const env = testEnv();
    await worker.fetch(form('/panel/entrar', { email: 'admin@aikidomusubi.com' }), env);
    const code = codeIn();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await worker.fetch(form('/panel/codigo', { email: 'admin@aikidomusubi.com', code: wrong }), env);
    expect((await worker.fetch(form('/panel/codigo', { email: 'admin@aikidomusubi.com', code }), env)).status).toBe(401);
  });
  it('accepts the browser’s own form when it says Origin: null', async () => {
    // What a real browser sends under a no-referrer policy (the bug of 15 October).
    const req = new Request(API + '/panel/entrar', {
      method: 'POST', body: 'email=admin%40aikidomusubi.com',
      headers: { origin: 'null', 'sec-fetch-site': 'same-origin', 'content-type': 'application/x-www-form-urlencoded' }
    });
    expect((await worker.fetch(req, testEnv())).status).toBe(200);
    expect(outbox).toHaveLength(1);
  });
  it('refuses Origin: null from anywhere else', async () => {
    const req = new Request(API + '/panel/entrar', {
      method: 'POST', body: 'email=admin%40aikidomusubi.com',
      headers: { origin: 'null', 'sec-fetch-site': 'cross-site', 'content-type': 'application/x-www-form-urlencoded' }
    });
    const res = await worker.fetch(req, testEnv());
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('No se ha podido hacer');
    expect(outbox).toHaveLength(0);
  });
  it('refuses a sign-in posted from another site', async () => {
    const res = await worker.fetch(form('/panel/entrar', { email: 'admin@aikidomusubi.com' }, '', 'https://evil.example'), testEnv());
    expect(res.status).toBe(403);
    expect(outbox).toHaveLength(0);
  });
});

describe('sessions', () => {
  it('greets without a name and shows the mailbox, unless PANEL_USERS names one', async () => {
    const env = testEnv();
    const a = await (await worker.fetch(get('/panel/', await signIn(env)), env)).text();
    expect(a).toMatch(/<h1 class="hello">Buen(os días|as tardes|as noches)<\/h1>/);
    expect(a).toContain('<span class="who"><span class="role">Admin</span></span>');
    // The treasurer is shown as a role, not greeted by it (20 December 2026);
    // the maintainer is greeted by name.
    const named = testEnv({ PANEL_USERS: 'admin@aikidomusubi.com:Tesorero,info@aikidomusubi.com:Juanma:super' });
    const t = await (await worker.fetch(get('/panel/', await signIn(named)), named)).text();
    expect(t).toMatch(/<h1 class="hello">Buen(os días|as tardes|as noches)<\/h1>/);
    expect(t).toContain('<span class="who"><span class="role">Admin</span></span>');
    expect(t).not.toContain('/panel/registro');
    const n = await (await worker.fetch(get('/panel/', await signIn(named, 'info@aikidomusubi.com')), named)).text();
    expect(n).toMatch(/Buen(os días|as tardes|as noches), Juanma<\/h1>/);
    expect(n).toContain('/panel/registro');
    const b = await (await worker.fetch(get('/panel/', await signIn(env, 'info@aikidomusubi.com')), env)).text();
    expect(b).toMatch(/<h1 class="hello">Buen(os días|as tardes|as noches)<\/h1>/);
  });
  it('end when signing out, and when the address leaves PANEL_USERS', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    expect((await worker.fetch(get('/panel/ayuda', cookie), env)).status).toBe(200);
    const page = await (await worker.fetch(get('/panel/ayuda', cookie), env)).text();
    const csrf = /name="csrf" value="([^"]+)"/.exec(page)![1];
    await worker.fetch(form('/panel/salir', { csrf }, cookie), env);
    expect((await worker.fetch(get('/panel/ayuda', cookie), env)).status).toBe(303);
    const again = await signIn(env);
    expect((await worker.fetch(get('/panel/ayuda', again), { ...env, PANEL_USERS: 'info@aikidomusubi.com' })).status).toBe(303);
  });
  it('cannot be made from an email button’s token', async () => {
    const env = testEnv();
    const t = await sign({ a: 'keikogi', s: 'sub_x', n: 1, x: Date.now() + 1e6, id: 'abc' }, env.ADMIN_ACTION_KEY);
    expect((await worker.fetch(get('/panel/', `__Host-cuotas=${encodeURIComponent(t)}`), env)).status).toBe(303);
  });
});

describe('changes', () => {
  it('need the session’s own token and this origin', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    const body = { a: 'paper', s: 'sub_demoGarcia01', n: '2', back: 'p' };
    expect((await worker.fetch(form('/panel/accion', body, cookie), env)).status).toBe(403);
    expect((await worker.fetch(form('/panel/accion', { ...body, csrf: 'nope' }, cookie), env)).status).toBe(403);
    const page = await (await worker.fetch(get('/panel/', cookie), env)).text();
    const csrf = /name="csrf" value="([^"]+)"/.exec(page)![1];
    expect((await worker.fetch(form('/panel/accion', { ...body, csrf }, cookie, 'https://evil.example'), env)).status).toBe(403);
    const ok = await worker.fetch(form('/panel/accion', { ...body, csrf }, cookie), env);
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toContain('hecho=paper');
  });
  it('that cost money ask first, with the amounts', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    const html = await (await worker.fetch(get('/panel/confirmar?a=age&s=sub_demoSerra001&n=2&back=p', cookie), env)).text();
    expect(html).toContain('¿Pasar a Pol a la cuota de 17 o más?');
    expect(html).toMatch(/14\s€ → 24\s€ al mes/);
    expect(html).toMatch(/53\s€ → 63\s€ al mes/);
  });
});

describe('undoing a mark, whenever', () => {
  // Stripe, as far as these marks need it: metadata that is merged on update,
  // and a key set to an empty string is DELETED. A fake that kept it hid a bug:
  // once the last form was in, live had no paper_due and so no mark to undo.
  const setup = (id: string) => {
    const env = testEnv();
    const sub = demoSubscriptions(Date.now()).find((s) => s.id === id)!;
    const st = { subscriptions: { update: async (_: string, o: { metadata: Record<string, string> }) => {
      for (const [k, v] of Object.entries(o.metadata)) { if (v === '') delete sub.metadata[k]; else sub.metadata[k] = v; }
    } }, customers: { update: async (id: string, o: object) => { customer.push([id, o]); } } };
    const customer: [string, object][] = [];
    const press = (a: ActionKind, slot: number, by = 'admin@aikidomusubi.com', v = '') =>
      apply(env, st as never, sub, metaMembers(sub.metadata).find((x) => x.slot === slot) ?? null, a, by, v);
    const person = (slot: number) => family(sub).people.find((x) => x.slot === slot)!;
    const waiting = () => tasks([family(sub)]).map((t) => `${t.kind}:${t.person?.slot}`).sort();
    return { env, sub, press, person, waiting, customer };
  };

  it('puts each everyday mark back on the to-do list, exactly as it was', async () => {
    for (const [id, slot, mark, undo] of [
      ['sub_demoGarcia01', 2, 'paper', 'paper_undo'],
      ['sub_demoGarcia01', 1, 'keikogi', 'keikogi_undo'],
      ['sub_demoSoler001', 1, 'keikogi', 'keikogi_undo'],
      ['sub_demoPuig0001', 1, 'sc_ok', 'sc_undo']
    ] as [string, number, ActionKind, ActionKind][]) {
      const t = setup(id);
      const before = t.waiting();
      const meta = { ...t.sub.metadata };
      await t.press(mark, slot);
      expect(t.waiting()).toHaveLength(before.length - 1);
      expect(doneMarks(t.person(slot))).toContain(mark);
      await t.press(undo, slot);
      expect(t.waiting()).toEqual(before);
      expect(t.sub.metadata).toEqual(meta);
      expect(outbox).toHaveLength(0);
    }
  });
  it('takes a keikogi through ordered, received and handed over, and back one step at a time', async () => {
    const t = setup('sub_demoGarcia01');
    expect(t.waiting()).toContain('keikogi:1');
    await t.press('keikogi_ordered', 1);
    expect(t.person(1)).toMatchObject({ keikogi: 'ready', keikogiOrdered: true, keikogiReceived: false });
    expect(doneMarks(t.person(1))).toContain('keikogi_ordered');
    await t.press('keikogi_received', 1);
    // Received is not finished: it waits until it is handed over.
    expect(t.waiting()).toContain('keikogi:1');
    expect(doneMarks(t.person(1)).filter((m) => m.startsWith('keikogi'))).toEqual(['keikogi_received']);
    await t.press('keikogi', 1);
    expect(t.waiting()).not.toContain('keikogi:1');
    expect(doneMarks(t.person(1)).filter((m) => m.startsWith('keikogi'))).toEqual(['keikogi']);
    await t.press('keikogi_undo', 1);
    expect(t.person(1)).toMatchObject({ keikogi: 'ready', keikogiReceived: true });
    await t.press('keikogi_received_undo', 1);
    expect(t.person(1)).toMatchObject({ keikogiOrdered: true, keikogiReceived: false });
    await t.press('keikogi_ordered_undo', 1);
    expect(t.person(1)).toMatchObject({ keikogi: 'ready', keikogiOrdered: false });
    expect('keikogi_ordered' in t.sub.metadata).toBe(false);
    expect(outbox).toHaveLength(0);
  });
  it('counts what arrived as ordered, even when nobody said so', async () => {
    const t = setup('sub_demoGarcia01');
    await t.press('keikogi_received', 1);
    expect(t.person(1)).toMatchObject({ keikogiOrdered: true, keikogiReceived: true });
  });
  it('is on the list from the day somebody signs up, and can be handed over without waiting for a date', async () => {
    const t = setup('sub_demoLlop0001');
    const of = () => tasks([family(t.sub)]).filter((x) => x.kind === 'keikogi').map((x) => [x.person!.slot, Boolean(x.wait)]);
    expect(of()).toEqual([[1, false], [2, false]]);
    await t.press('keikogi_received', 1);
    await t.press('keikogi', 1);
    expect(t.person(1).keikogi).toBe('delivered');
    expect(of()).toEqual([[2, false]]);
    await t.press('keikogi_undo', 1);
    expect(t.person(1).keikogi).toBe('later');
    // Leaving before it is due: nothing to buy.
    t.sub.cancel_at_period_end = true;
    expect(of()).toEqual([]);
  });
  it('keeps what it was before the last one was handed over', async () => {
    const t = setup('sub_demoFont0001');
    expect(t.person(1).keikogi).toBe('later');
    const was = t.sub.metadata.keikogi;
    await t.press('keikogi', 1);
    expect(t.person(1).keikogi).toBe('delivered');
    await t.press('keikogi_undo', 1);
    expect(t.sub.metadata.keikogi).toBe(was);
    // Somebody who is not getting one has nothing to order.
    await expect(setup('sub_demoPuig0001').press('keikogi_ordered', 1)).rejects.toThrow();
  });
  it('lists what was marked lately, from an email too, until it is undone', async () => {
    const t = setup('sub_demoGarcia01');
    await t.press('paper', 2, 'email');
    await t.press('keikogi', 1);
    const recent = async (now = Date.now()) => recentMarks(await activities(t.env), [family(t.sub)], now).map((r) => `${r.mark}:${r.person.slot}:${r.by}`);
    expect(await recent()).toEqual(['keikogi:1:admin@aikidomusubi.com', 'paper:2:email']);
    expect(await recent(Date.now() + 15 * 86400000)).toEqual([]);
    await t.press('paper_undo', 2);
    expect(await recent()).toEqual(['keikogi:1:admin@aikidomusubi.com']);
    await t.press('paper', 2);
    expect(await recent()).toEqual(['paper:2:admin@aikidomusubi.com', 'keikogi:1:admin@aikidomusubi.com']);
  });
  it('still offers it once the last form is in, when Stripe has dropped the field', async () => {
    const t = setup('sub_demoPuig0001');
    await t.press('paper', 1);
    expect('paper_due' in t.sub.metadata).toBe(false);
    expect(t.person(1).paper).toBe('done');
    expect(recentMarks(await activities(t.env), [family(t.sub)], Date.now()).map((r) => r.mark)).toEqual(['paper']);
    await t.press('paper_undo', 1);
    expect(t.person(1).paper).toBe('due');
  });
  it('an invited member has no form to mark: the dojo has theirs', () => {
    expect(setup('sub_demoMas00001').person(1).paper).toBe('none');
  });
  it('changes the language of the emails, and Stripe\u2019s own to the nearest it has', async () => {
    const t = setup('sub_demoPuig0001');
    expect(family(t.sub).lang).toBe('es');
    await t.press('lang', 0, 'info@aikidomusubi.com', 'ca');
    expect(family(t.sub).lang).toBe('ca');
    expect(t.customer).toEqual([['cus_demoPuig0001', { preferred_locales: ['es'], metadata: { lang: 'ca' } }]]);
    await t.press('lang', 0, 'info@aikidomusubi.com', 'ja');
    expect(t.customer[1][1]).toEqual({ preferred_locales: ['ja'], metadata: { lang: 'ja' } });
    await expect(t.press('lang', 0, 'info@aikidomusubi.com', 'fr')).rejects.toThrow();
    expect(family(t.sub).lang).toBe('ja');
  });
  it('does not promise a second keikogi to somebody who had theirs before', async () => {
    const t = setup('sub_demoSoler001');
    Object.assign(t.sub.metadata, { keikogi: 'delivered', keikogi_due: '', keikogi_for: '' });
    expect(t.person(1).keikogi).toBe('delivered');
    expect(doneMarks(t.person(1))).not.toContain('keikogi');
    await expect(t.press('keikogi_undo', 1)).rejects.toThrow();
    expect(t.sub.metadata.keikogi_due ?? '').toBe('');
  });
  it('is offered in the person\u2019s file, and not on a membership that has ended', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    const vila = await (await worker.fetch(get('/panel/miembros?id=sub_demoVila0001', cookie), env)).text();
    expect(vila).toContain('Deshacer: hoja recibida');
    expect(vila).toContain('name="a" value="keikogi_undo"');
    const costa = await (await worker.fetch(get('/panel/miembros?id=sub_demoCosta001', cookie), env)).text();
    expect(costa).not.toContain('_undo"');
  });
});

describe('leaving and coming back', () => {
  it('puts a withdrawal first, with the refund worked out at the moment it was asked', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    const home = await (await worker.fetch(get('/panel/', cookie), env)).text();
    expect(home.indexOf('data-k="withdrawal"')).toBeGreaterThan(-1);
    expect(home.indexOf('id="g-decide"')).toBeGreaterThan(-1);
    const ask = await (await worker.fetch(get('/panel/confirmar?a=withdraw&s=sub_demoFont0001&back=p', cookie), env)).text();
    expect(ask).toContain('¿Resolver el desistimiento de Laura Font Riera?');
    expect(ask).toMatch(/Sí, devolver \d+(,\d+)?\s€ y terminar/);
  });
  it('does not ask a withdrawing member for forms or keikogi', () => {
    const fams = demoSubscriptions(Date.now()).map((s) => family(s));
    const laura = tasks(fams).filter((t) => t.fam.id === 'sub_demoFont0001').map((t) => t.kind);
    expect(laura).toEqual(['withdrawal']);
  });
  it('lists former members apart, with why they left, and nothing to press', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    const list = await (await worker.fetch(get('/panel/miembros?f=antiguos', cookie), env)).text();
    expect(list).toContain('Familia Costa');
    expect(list).toContain('· desistimiento');
    expect(list).not.toContain('Familia García');
    const one = await (await worker.fetch(get('/panel/miembros?id=sub_demoRibas001', cookie), env)).text();
    expect(one).toContain('por desistimiento: se devolvieron 81,40');
    expect(one).not.toContain('Dar de baja');
  });
  it('says when somebody has been a member before', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    const joan = await (await worker.fetch(get('/panel/miembros?id=sub_demoPuig0001', cookie), env)).text();
    expect(joan).toContain('Ya fue miembro de');
  });
  it('makes a membership that is ending plain at the top', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    const carla = await (await worker.fetch(get('/panel/miembros?id=sub_demoVidal001', cookie), env)).text();
    expect(carla).toMatch(/class="banner info">.*Baja: la cuota termina el/s);
  });
});

describe('the menu', () => {
  it('carries the same badges on every signed-in page, Transición and Registro included', async () => {
    const env = testEnv();
    const cookie = await signIn(env, 'info@aikidomusubi.com');
    const fams = demoSubscriptions(Date.now()).map((s) => family(s)).filter((f) => !f.ended);
    const people = fams.reduce((n, f) => n + f.people.length, 0);
    // and the cash waiting to be taken to the bank (test/deposit.test.ts)
    const pending = toDo(tasks(fams)).length + 1;
    for (const path of ['/panel/', '/panel/miembros', '/panel/miembros?id=sub_demoGarcia01', '/panel/ayuda', '/panel/transicion',
      '/panel/registro', '/panel/confirmar?a=cancel&s=sub_demoGarcia01&back=m', '/panel/no-existe']) {
      const page = await (await worker.fetch(get(path, cookie), env)).text();
      expect(page, path).toContain(`Miembros <span class="n">${people}<span class="sr"> personas</span>`);
      expect(page, path).toContain(`Pendiente <span class="n">${pending}<span class="sr"> cosas</span>`);
    }
  });
});

describe('the members list', () => {
  it('has a row per person, a family boxed together, and counts people', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    const fams = demoSubscriptions(Date.now()).map((s) => family(s)).filter((f) => !f.ended);
    const people = fams.reduce((n, f) => n + f.people.length, 0);
    expect(people).toBeGreaterThan(fams.length);
    const list = await (await worker.fetch(get('/panel/miembros', cookie), env)).text();
    expect(list).toContain(`<p class="count" id="shown" aria-live="polite">${people} personas · ${fams.length} cuotas</p>`);
    expect(list).toContain(`Miembros <span class="n">${people}<span class="sr"> personas</span>`);
    const garcia = fams.find((f) => f.name === 'Familia García')!;
    const box = list.slice(list.indexOf('Familia García · '), list.indexOf('</ul></li>', list.indexOf('Familia García · ')));
    expect((box.match(/class="mem"/g) ?? []).length).toBe(garcia.people.length);
    for (const p of garcia.people) expect(box).toContain(p.name);
  });
  it('puts whoever pays first, whatever order the form had', () => {
    const sub = demoSubscriptions(Date.now()).find((s) => s.id === 'sub_demoGarcia01')!;
    const last = Object.keys(sub.metadata).filter((k) => /^m\d+$/.test(k)).length;
    const f = family({ ...sub, metadata: { ...sub.metadata, holder: `m${last}` } });
    expect(f.holderSlot).toBe(last);
    expect(f.people[0].slot).toBe(last);
    expect(f.people.map((p) => p.slot).sort()).toEqual(family(sub).people.map((p) => p.slot).sort());
  });
});

describe('leaving a quarterly or annual plan early', () => {
  it('keeps the monthly fee for every month started, and refunds the rest', () => {
    const start = Date.UTC(2027, 0, 5, 8);
    // Annual, 17 and over, cancelled in the fourth month: 360 − 4 × 39 = 204.
    expect(leaveMath({ paid: 360, start, months: 12, monthly: 39, now: Date.UTC(2027, 3, 20) })).toEqual({ started: 4, keep: 156, refund: 204 });
    // Quarterly, on the first day: one month started.
    expect(leaveMath({ paid: 99, start, months: 3, monthly: 39, now: start })).toEqual({ started: 1, keep: 39, refund: 60 });
    // With the keikogi already handed over: an adult's costs 50 €.
    expect(leaveMath({ paid: 360, start, months: 12, monthly: 39, now: Date.UTC(2027, 3, 20), keikogi: 50 })).toEqual({ started: 4, keep: 206, refund: 154 });
    // Never more kept than was paid.
    expect(leaveMath({ paid: 99, start, months: 3, monthly: 39, now: Date.UTC(2027, 2, 20) })).toEqual({ started: 3, keep: 99, refund: 0 });
  });
  it('counts only the keikogi this membership handed over', () => {
    const meta = { keikogi: 'ready', keikogi_due: 'm1', keikogi_for: 'm1,m2', m1: 'cat=adult;rate=general;kind=full', m1_name: 'A B',
      m2: 'cat=youth;rate=general;kind=family', m2_name: 'C B', m3: 'cat=adult;rate=general;kind=family', m3_name: 'D B' };
    // m3 had one in an earlier membership, so this one was never for them.
    expect(keikogiGiven(meta)).toEqual({ count: 1, cost: 30 });
    expect(keikogiGiven({ ...meta, keikogi: 'paid' })).toEqual({ count: 0, cost: 0 });
  });
  it('is offered, and worked out, only for quarterly and annual families', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    const garcia = await (await worker.fetch(get('/panel/miembros?id=sub_demoGarcia01', cookie), env)).text();
    expect(garcia).toContain('devolviendo los meses no empezados');
    const carla = await (await worker.fetch(get('/panel/miembros?id=sub_demoVidal001', cookie), env)).text();
    expect(carla).not.toContain('devolviendo los meses no empezados');
    const ask = await (await worker.fetch(get('/panel/confirmar?a=leave&s=sub_demoGarcia01&back=m', cookie), env)).text();
    expect(ask).toMatch(/meses? empezados? × 77\s€ al mes/);
    // Marc's and Lía's keikogi are handed over: 50 € + 30 €.
    expect(ask).toMatch(/2 keikogi ya entregados<\/span><b>− 80\s€/);
  });
});

describe('the to-do list', () => {
  const now = Date.now();
  const fams = demoSubscriptions(now).map((s) => family(s));
  const list = tasks(fams);
  const count = (k: string) => list.filter((t) => t.kind === k).length;
  it('finds what each demo family needs', () => {
    expect(count('paper')).toBe(4);
    expect(count('keikogi')).toBe(4);
    expect(count('sc')).toBe(1);
    expect(count('age')).toBe(1);
    expect(count('money')).toBe(3);
    // Of the three debits the bank refused, only the second in a year is asked about.
    expect(list.filter((t) => t.kind === 'debit').map((t) => t.fam.name)).toEqual(['Familia Roca']);
    expect(count('cash')).toBe(3);
  });
  it('asks no paper form of a member who moved over by invite', () => {
    const jordi = fams.find((f) => f.id === 'sub_demoMas00001')!;
    expect(jordi.people[0].paper).toBe('none');
  });
  it('names a household by its surname', () => {
    expect(fams[0].name).toBe('Familia García');
    expect(fams[1].name).toBe('Joan Puig Ferrer');
  });
  it('says good morning, afternoon or evening in Madrid', () => {
    expect(greeting(Date.UTC(2027, 0, 15, 8), 'Alberto')).toBe('Buenos días, Alberto');
    expect(greeting(Date.UTC(2027, 0, 15, 16), '')).toBe('Buenas tardes');
    expect(greeting(Date.UTC(2027, 0, 15, 22), '')).toBe('Buenas noches');
  });
});

describe('cash', () => {
  const now = Date.now();
  const fams = demoSubscriptions(now).map((s) => family(s, now));
  const by = (id: string) => fams.find((f) => f.id === id)!;
  it('reads a cash family, what it owes and whether it is late', () => {
    expect(by('sub_demoFerrer01').cash).toBe(true);
    expect(by('sub_demoFerrer01').cashDue?.late).toBe(true);
    expect(by('sub_demoSoler002').cashDue).toMatchObject({ first: true, late: false });
    expect(by('sub_demoSerra001').cashDue).toBeNull();
    expect(by('sub_demoSerra001').method).toBe('En efectivo, en el dojo');
    // An open cash invoice is not a failed payment.
    expect(by('sub_demoFerrer01').status).not.toBe('failed');
  });
  it('puts the late ones first in their group', () => {
    const cash = tasks(fams).filter((t) => t.kind === 'cash');
    expect(cash[0].fam.id).toBe('sub_demoFerrer01');
  });
  it('the dojo\'s rule: five days for the first payment, then the 1st to the 5th', () => {
    const first = { billing_reason: 'subscription_create', created: Date.parse('2026-11-23T10:00:00Z') / 1000 } as never;
    expect(payBy(first)).toBe('2026-11-28');
    const cycle = { billing_reason: 'subscription_cycle', created: Date.parse('2026-12-01T08:00:00Z') / 1000,
      lines: { data: [{ period: { start: Date.parse('2026-12-01T08:00:00Z') / 1000, end: Date.parse('2027-01-01T08:00:00Z') / 1000 } }] } } as never;
    expect(payBy(cycle)).toBe('2026-12-05');
    expect(isLate(cycle, Date.parse('2026-12-05T21:00:00Z'))).toBe(false);
    expect(isLate(cycle, Date.parse('2026-12-06T08:00:00Z'))).toBe(true);
  });
  it('a cash subscription sends invoices, renews on the 1st and is due a day after the dojo\'s rule', () => {
    const anchor = Pricing.nextAnchor(Date.parse('2026-11-23T10:00:00Z'), Pricing.CASH.day);
    expect(new Date(anchor).toISOString()).toBe('2026-12-01T08:00:00.000Z');
    const p = cashParams({ customer: 'cus_x', items: [{ price: 'price_x', quantity: 1 }], anchorMs: anchor, proration: 'create_prorations', description: 'x', metadata: { method: 'cash' } });
    expect(p).toMatchObject({ collection_method: 'send_invoice', days_until_due: 6, billing_cycle_anchor: anchor / 1000 });
    expect(p.add_invoice_items).toBeUndefined();
  });
  it('in the days of grace a cash subscription starts on its day, so the first invoice is the whole fee', () => {
    const from = Date.parse('2027-01-01T08:00:00Z');
    const p = cashParams({ customer: 'cus_x', items: [{ price: 'price_x', quantity: 1 }], anchorMs: Date.parse('2027-04-01T08:00:00Z'), proration: 'create_prorations', from, description: 'x', metadata: { method: 'cash' } });
    expect(p).toMatchObject({ backdate_start_date: from / 1000, proration_behavior: 'create_prorations' });
  });
  it('the panel shows the cash group, and asks before Cobrado with the amount', async () => {
    const env = testEnv();
    const cookie = await signIn(env);
    const home = await (await worker.fetch(get('/panel/', cookie), env)).text();
    expect(home).toContain('id="g-cash">Cobrar<');
    expect(home).toContain('Con retraso');
    const ask = await (await worker.fetch(get('/panel/confirmar?a=cash_paid&s=sub_demoFerrer01&back=p', cookie), env)).text();
    expect(ask).toMatch(/¿Has cobrado 39\s€ en efectivo de Montse Ferrer Gil\?/);
    expect(ask).toContain('Cuenta el dinero');
    const serra = await (await worker.fetch(get('/panel/miembros?id=sub_demoSerra001', cookie), env)).text();
    expect(serra).toContain('Pasar a tarjeta o domiciliación');
    const garcia = await (await worker.fetch(get('/panel/miembros?id=sub_demoGarcia01', cookie), env)).text();
    expect(garcia).toContain('Pasar a pago en efectivo');
  });
  it('the receipt carries the number, the period, the total and the association', async () => {
    const env = testEnv();
    await member.cashReceipt({ env, lang: 'es', to: 'm@example.com', toName: 'Marta', hello: 'Marta' }, {
      paidMs: Date.parse('2026-12-03T10:00:00Z'),
      invoices: [{ number: '7F3A21C9-0012', amount: 53, start: Date.parse('2026-12-01T08:00:00Z'), end: Date.parse('2027-01-01T08:00:00Z'), pdf: 'https://pay.stripe.com/invoice/x/pdf' }],
      people: null, period: 'monthly', next: { ms: Date.parse('2027-01-01T08:00:00Z'), amount: 53 }
    });
    const m = outbox[0];
    expect(m.subject).toBe('Recibo de tu cuota: 53\u00a0€');
    for (const s of ['7F3A21C9-0012', '3 de diciembre de 2026', 'Efectivo, en el dojo', 'G-64799554', 'del 1 de enero al 5 de enero de 2027', 'https://pay.stripe.com/invoice/x/pdf']) {
      expect(m.html).toContain(s);
    }
  });
});
