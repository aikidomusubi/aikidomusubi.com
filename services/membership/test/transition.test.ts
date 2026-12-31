// The transition (docs/mockups/transicion.html): the sheet, the switch month,
// the schedule of emails, the links and what signing up does to the roster.
import { beforeEach, describe, expect, it } from 'vitest';
import * as R from '../src/roster.ts';
import { run, step } from '../src/transition.ts';
import * as T from '../src/transition.ts';
import * as M from '../src/email/transition.ts';
import { checkInvite, inviteView, markUsed } from '../src/invite.ts';
import { metadata, unlinked } from '../src/checkout.ts';
import { validate } from '../src/validate.ts';
import { CATALOG } from '../src/data.ts';
import { Pricing } from '../src/pricing.ts';
import { outbox } from '../src/email/send.ts';
import { FAMILY, testEnv } from './helpers.ts';

const D = (s: string) => Date.parse(s);
const NOW = D('2026-12-01T10:00:00Z');

const HEAD = 'familia;nombre;apellidos;email_de_quien_paga;nacimiento_menores;espacio;fecha_alta;cuota_actual;categoria_actual;importe;forma_pago;pagado_desde;pagado_hasta;debe;abono_polideportivo;sigue;notas';
const SHEET = [HEAD,
  'EJEMPLO 1;Pau;Ferrer;pau@ejemplo.com;;badalona;;anual;adulto;290;efectivo;;2027-10-31;0;no;sí;',
  '1;Pau;Ferrer Gil;pau@example.com;;badalona;02/11/2026;anual;adulto;290;efectivo;01/11/2026;31/10/2027;0;no;sí;',
  '2;Laia;Roca Puig;Laia@Example.com;;badalona;2019-09-15;mensual;familia adultos;55;remesa;2026-12-01;2026-12-31;0;no;sí;"paga; por los dos"',
  '2;Marc;Roca Puig;;;badalona;2021-01-10;mensual;familia adultos;;remesa;;;;no;sí;',
  '3;Ona;Mir Coll;ona@example.com;2012-06;badalona;2022-09;semestral;adulto;160;transferencia;2026-09-01;2027-02-28;0;no;sí;',
  '4;Iker;Sanz Mas;iker@example.com;;badalona;2023-02;mensual;adulto;35;remesa;2026-12-01;2026-12-31;70;no;sí;',
  '5;Rosa;Pujol Font;;;badalona;2010;mensual;adulto;35;efectivo;2026-12-01;2026-12-31;0;no;sí;',
  '6;Joan;Serra Vila;joan@example.com;;espronceda;2026-11-10;mensual;adulto;35;efectivo;2026-11-10;2026-12-09;0;no;sí;',
  '7;Pere;Gil Roig;pere@example.com;;badalona;2015;mensual;adulto;35;remesa;2026-12-01;2026-12-31;0;no;no;'
].join('\n');

const byKey = (hs: R.Household[], k: string) => hs.find((h) => h.key === k)!;

describe('the switch month', () => {
  it('is the month after the last paid day, whatever day of the month that is', () => {
    expect(R.switchMonth('2026-12-31')).toBe('2027-01');
    expect(R.switchMonth('2027-10-31')).toBe('2027-11');
    expect(R.switchMonth('2026-12-09')).toBe('2027-01');      // the rest of December is on the dojo
    expect(R.switchMonth('2027-12-15')).toBe('2028-01');
    expect(R.switchMonth(null)).toBeNull();
  });
  it('asks for the sign-up by the last day of the month before: 31 December for January', () => {
    expect(new Date(R.softDeadline('2027-01')).toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(new Date(R.softDeadline('2027-03')).toISOString().slice(0, 10)).toBe('2027-02-28');
  });

  it('puts the first charge on the 5th and the link on the 10th of the month before', () => {
    expect(new Date(R.firstCharge('2027-11')).toISOString()).toBe('2027-11-05T08:00:00.000Z');
    expect(new Date(R.linkDay('2027-11')).toISOString().slice(0, 10)).toBe('2027-10-10');
    expect(new Date(R.linkEnd('2027-01')).toISOString().slice(0, 10)).toBe('2027-01-31');
  });
});

describe('the sheet', () => {
  const { households, problems } = R.fromSheet(SHEET, NOW);

  it('groups people by household, skips the template rows, and reads semicolons, quotes and Spanish dates', () => {
    expect(households.map((h) => h.key)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    const roca = byKey(households, '2');
    expect(roca.people.map((p) => p.given)).toEqual(['Laia', 'Marc']);
    expect(roca.email).toBe('laia@example.com');
    expect(roca.notes).toBe('paga; por los dos');
    expect(byKey(households, '1').old.until).toBe('2027-10-31');
  });
  it('gives each household its switch month', () => {
    expect(byKey(households, '1').switchMonth).toBe('2027-11');
    expect(byKey(households, '2').switchMonth).toBe('2027-01');
    expect(byKey(households, '3').switchMonth).toBe('2027-03');
    expect(byKey(households, '6').switchMonth).toBe('2027-01');
  });
  it('reads a birth month that a spreadsheet has turned into a date', () => {
    const r = R.fromSheet(`${HEAD}\n9;Lía;Roca;rosa@example.com;01/04/2015;badalona;;mensual;infantil;25;remesa;;31/12/2026;0;no;sí;`, NOW);
    expect(r.households[0].people[0]).toMatchObject({ bym: '2015-04', cat: 'youth' });
  });
  it('prices a 14-year-old on the adult fee as up to 16 (case F)', () => {
    expect(byKey(households, '3').people[0].cat).toBe('youth');
  });
  it('holds back whoever owes money, and stops at whoever is not continuing', () => {
    expect(byKey(households, '4').status).toBe('held');
    expect(byKey(households, '7').status).toBe('leaving');
    expect(byKey(households, '2').status).toBe('pending');
  });
  it('writes in the language the register gives, by name or code, and in Spanish otherwise', async () => {
    const H = HEAD + ';idioma';
    const r = R.fromSheet([H,
      '21;Joana;Vila;joana@example.com;;badalona;;mensual;adulto;35;remesa;;31/12/2026;0;no;sí;;català',
      '22;Tetiana;Koval;tetiana@example.com;;badalona;;mensual;adulto;35;remesa;;31/12/2026;0;no;sí;;English',
      '23;Pere;Mas;pere@example.com;;badalona;;mensual;adulto;35;remesa;;31/12/2026;0;no;sí;;',
      '23;Nil;Mas;;01/2016;badalona;;;;;;;;;;;;ca',
      '24;Ana;Ruiz;ana@example.com;;badalona;;mensual;adulto;35;remesa;;31/12/2026;0;no;sí;;klingon'].join('\n'), NOW);
    const lang = (k: string) => r.households.find((h) => h.key === k)!.lang;
    expect([lang('21'), lang('22'), lang('23'), lang('24')]).toEqual(['ca', 'en', 'ca', 'es']);
    const env = testEnv();
    const h = r.households.find((x) => x.key === '21')!;
    h.switchMonth = '2027-01';
    const link = await T.issueLink(env, h, NOW);
    expect(link).toContain('/ca/inscripcio/?invitacio');
    const b = M.situationLink(h, h.lang, link);
    expect(b.subject).toBe('El teu enllaç per a les quotes 2027');
  });
  it('says what is missing rather than guessing', () => {
    expect(problems.some((p) => p.family === '5' && /correo/.test(p.text))).toBe(true);
    const bad = R.fromSheet(`${HEAD}\n9;Ana;Ruiz;ana@example.com;;badalona;;mensual;adulto;35;remesa;;;0;no;sí;`, NOW);
    expect(bad.problems.some((p) => p.level === 'error' && /pagado_hasta/.test(p.text))).toBe(true);
    expect(R.fromSheet('a,b\n1,2', NOW).problems[0].text).toMatch(/Faltan columnas/);
  });
});

describe('the register (Registro de socios)', () => {
  // Its CSV export: a row of coloured bands, then its own column names.
  const REG = [
    'SOCIO,,,,,DOJO,,,CUOTA,,,,,,,,,,',
    'id,estado,nombre,apellidos,nacimiento,centro,alta_dojo,exento,familia,email_de_quien_paga,cuota_actual,categoria_actual,importe,forma_pago,pagado_desde,pagado_hasta,debe,abono_polideportivo,sigue',
    'AM-001,activo,Ana,Soler Puig,1980-02-12,BCN-CEM,2024-06-01,no,F01,ana@example.com,mensual,adulto,45,remesa,2026-12-01,2026-12-31,0,no,sí',
    'AM-002,activo,Pol,Soler Puig,2014-04-03,BCN-CEM,2024-06-01,no,F01,,,,,,,,,,',
    'AM-003,activo,Iu,Roig,1970-01-01,BDN-MUS,,sí,F02,iu@example.com,,,,,,,,,',
    'AM-004,baja,Eva,Mas,1990-01-01,BDN-MUS,,no,F03,eva@example.com,mensual,adulto,45,remesa,,2026-12-31,0,no,sí',
  ].join('\n');

  it('loads as it is: skips who does not pay or has left, maps the centre codes, keeps only a minor\'s birth month', () => {
    const { households, problems } = R.fromSheet(REG, NOW);
    expect(problems.filter((p) => p.level === 'error')).toEqual([]);
    expect(households.map((h) => h.key)).toEqual(['F01']);
    const [h] = households;
    expect(h.email).toBe('ana@example.com');
    expect(h.switchMonth).toBe('2027-01');
    expect(h.people.map((p) => [p.given, p.venue, p.cat, p.bym])).toEqual([
      ['Ana', 'espronceda', 'adult', null], ['Pol', 'espronceda', 'youth', '2014-04']]);
  });
});

describe('what is due, and when', () => {
  const { households } = R.fromSheet(SHEET, NOW);
  const h = (k: string) => structuredClone(byKey(households, k));

  it('nothing before the start date', () => {
    expect(R.next(h('2'), NOW, false)).toBeNull();
  });
  it('January: the situation with the link; later: the situation, then the link on the 10th', () => {
    expect(R.next(h('2'), NOW, true)).toBe('situation_link');
    const pau = h('1');
    expect(R.next(pau, NOW, true)).toBe('situation_later');
    pau.sent.situation = NOW;
    expect(R.next(pau, D('2027-10-09T10:00:00Z'), true)).toBeNull();
    expect(R.next(pau, D('2027-10-10T08:00:00Z'), true)).toBe('turn');
  });
  it('reminds ten days after the link and three days before the switch, and never a third time', () => {
    const pau = h('1');
    pau.status = 'linked';
    pau.sent = { situation: NOW, link: D('2027-10-10T08:00:25.801Z'), reminders: [] };
    expect(R.next(pau, D('2027-10-19T08:00:30Z'), true)).toBeNull();
    expect(R.next(pau, D('2027-10-20T08:00:01Z'), true)).toBe('reminder'); // a few seconds earlier than the link's hour
    pau.sent.reminders.push(D('2027-10-20T08:00:01Z'));
    expect(R.next(pau, D('2027-10-28T08:00:00Z'), true)).toBeNull();
    expect(R.next(pau, D('2027-10-29T08:00:00Z'), true)).toBe('reminder');
    pau.sent.reminders.push(D('2027-10-29T08:00:00Z'));
    expect(R.next(pau, D('2027-11-20T08:00:00Z'), true)).toBeNull();
  });
  it("January's families hear nothing more until 4 January, whichever reminder is theirs", () => {
    const one = h('2'), two = h('2'), J3 = D('2027-01-03T08:00:59Z'), J4 = D('2027-01-04T08:00:01Z');
    one.status = two.status = 'linked';
    one.sent = { situation: 1, link: D('2026-12-16T20:40:32Z'), reminders: [D('2026-12-27T08:00:25.801Z')] };
    two.sent = { situation: 1, link: D('2026-12-26T08:00:25.811Z'), reminders: [] };
    for (let t = D('2026-12-28T08:00:59Z'); t <= J3; t += 86400000) expect([R.next(one, t, true), R.next(two, t, true)]).toEqual([null, null]);
    expect([R.next(one, J4, true), R.next(two, J4, true)]).toEqual(['reminder', 'reminder']);
    one.sent.reminders.push(J4); two.sent.reminders.push(J4);
    expect(R.next(one, D('2027-01-20T08:00:00Z'), true)).toBeNull();
    for (let t = J4 + 86400000; t < D('2027-02-10T00:00:00Z'); t += 86400000) expect(R.next(two, t, true)).toBeNull();
  });
  it('never writes to the held, the leaving, the signed or somebody with no email', () => {
    expect(R.next(h('4'), NOW, true)).toBeNull();
    expect(R.next(h('7'), NOW, true)).toBeNull();
    expect(R.next(h('5'), NOW, true)).toBeNull();
    const s = h('2'); s.status = 'signed';
    expect(R.next(s, NOW, true)).toBeNull();
  });
});

describe('running it', () => {
  beforeEach(() => { outbox.length = 0; });

  it('sends nothing until the start date, then each household its own email, once', async () => {
    const env = testEnv();
    const { households } = R.fromSheet(SHEET, NOW);
    await R.load(env, households, 'test', NOW);
    await run(env, NOW);
    expect(outbox).toHaveLength(0);

    await R.setStartAt(env, D('2026-12-07T00:00:00Z'));
    await run(env, D('2026-12-06T08:00:00Z'));
    expect(outbox).toHaveLength(0);
    await run(env, D('2026-12-07T08:00:00Z'));
    // Roca and Joan (January, with link), Pau and Ona (later). Not Iker (owes),
    // Rosa (no email) or Pere (not continuing).
    expect(outbox.map((m) => m.to).sort()).toEqual(['joan@example.com', 'laia@example.com', 'ona@example.com', 'pau@example.com']);
    expect(outbox.every((m) => m.replyTo === 'admin@aikidomusubi.com')).toBe(true);
    const roca = outbox.find((m) => m.to === 'laia@example.com')!;
    expect(roca.subject).toBe('Tu enlace para las cuotas 2027');
    expect(roca.text).toContain('63\u00a0€');            // 39 + 24, the family discount applied
    expect(roca.text).toContain('612\u00a0€');            // 360 + 252, 30 % off the second annual fee
    expect(roca.text).toContain('El recibo del banco de diciembre es el último');
    expect(roca.text).toContain('?invitacion=');
    expect(outbox.find((m) => m.to === 'ona@example.com')!.text).toContain('El semestre ya no existe');

    outbox.length = 0;
    await run(env, D('2026-12-08T08:00:00Z'));
    expect(outbox).toHaveLength(0);
  });

  it('makes a link that only that household can use, charging from the 5th of its switch month', async () => {
    const env = testEnv();
    const { households } = R.fromSheet(SHEET, NOW);
    await R.load(env, households, 'test', NOW);
    const roca = (await R.all(env)).find((h) => h.key === '2')!;
    await step(env, roca, D('2026-12-07T08:00:00Z'), true);
    const token = decodeURIComponent(roca.link!.split('invitacion=')[1]);
    const ok = await checkInvite(env, token, 'laia@example.com', D('2026-12-10T10:00:00Z'));
    expect(ok).toMatchObject({ ok: true, proration: 'none', anchor: D('2027-01-05T08:00:00Z'), first: D('2027-01-05T08:00:00Z') });
    expect(await checkInvite(env, token, 'marc@example.com', D('2026-12-10T10:00:00Z'))).toMatchObject({ ok: false, code: 'invite_email' });
    // Signing up on 12 January, after the 5th: the whole of January that day,
    // no proration, and the plan from 5 February (decided 2026-12-11).
    expect(await checkInvite(env, token, 'laia@example.com', D('2027-01-12T10:00:00Z'))).toMatchObject({ ok: true, anchor: null, first: D('2027-01-05T08:00:00Z') });
    expect(await checkInvite(env, token, 'laia@example.com', D('2027-01-04T10:00:00Z'))).toMatchObject({ ok: true, anchor: D('2027-01-05T08:00:00Z') });

    const view = await inviteView(env, token, D('2026-12-10T10:00:00Z'));
    expect(view).toMatchObject({ email: 'laia@example.com', hello: 'Laia', paidUntil: '2026-12-31' });
    expect(view!.people.map((p) => p.given)).toEqual(['Laia', 'Marc']);

    if (!ok.ok) throw new Error('unreachable');
    await markUsed(env, ok.id, 'sub_123');
    const after = await R.get(env, roca.id);
    expect(after).toMatchObject({ status: 'signed', sub: 'sub_123' });
    expect(R.next(after!, D('2026-12-17T08:00:00Z'), true)).toBeNull();
  });

  it('a new link retires the old one', async () => {
    const env = testEnv();
    const { households } = R.fromSheet(SHEET, NOW);
    await R.load(env, households, 'test', NOW);
    const roca = (await R.all(env)).find((h) => h.key === '2')!;
    await step(env, roca, D('2026-12-07T08:00:00Z'), true);
    const first = decodeURIComponent(roca.link!.split('invitacion=')[1]);
    const { issueLink } = await import('../src/transition.ts');
    await issueLink(env, roca, D('2026-12-12T08:00:00Z'));
    expect(await checkInvite(env, first, 'laia@example.com', D('2026-12-12T09:00:00Z'))).toMatchObject({ ok: false, code: 'invite_used' });
  });

  it('re-importing a corrected sheet keeps what has been sent', async () => {
    const env = testEnv();
    await R.load(env, R.fromSheet(SHEET, NOW).households, 'test', NOW);
    await R.setStartAt(env, NOW);
    await run(env, D('2026-12-07T08:00:00Z'));
    const fixed = SHEET.replace('55;remesa;2026-12-01;2026-12-31', '55;remesa;2026-12-01;2027-01-31');
    const { added, updated } = await R.load(env, R.fromSheet(fixed, NOW).households, 'test', D('2026-12-08T08:00:00Z'));
    expect(added).toBe(0);
    // Only the household whose row changed: the others are untouched, and
    // their history gets no line (the register syncs every five minutes).
    expect(updated).toBe(1);
    const roca = (await R.all(env)).find((h) => h.key === '2')!;
    expect(roca.status).toBe('linked');
    expect(roca.sent.situation).toBeTruthy();
    expect(roca.switchMonth).toBe('2027-02');
  });
});

// Decided 25 December 2026, after two members who had joined in October were
// promised a second one: a link is for somebody who is a member already.
describe('no keikogi on an invite, whoever it is for', () => {
  const NOW2 = Date.parse('2027-01-20T18:04:00Z');
  const signup = (o: object = {}) => {
    const r = validate({ ...FAMILY, ...o }, NOW2);
    if (!r.ok) throw new Error('invalid');
    return r.value;
  };
  it('gives none by the quarter or the year, and one each without an invite', () => {
    for (const period of ['quarterly', 'annual'] as const) {
      const s = signup({ period });
      const priced = Pricing.price({ period, members: s.members.map((m) => ({ cat: m.cat, rate: m.rate, venue: m.venue })) }, CATALOG);
      const invited = metadata(s, priced.perMember, 'sid_0123456789abcdef', NOW2, 'inv_1');
      expect([invited.keikogi, invited.keikogi_due, invited.keikogi_for]).toEqual(['', '', '']);
      expect(metadata(s, priced.perMember, 'sid_0123456789abcdef', NOW2, null).keikogi_due).toBe('m1,m2,m3');
    }
  });
  it('neither asks an invited member how tall they are nor keeps it', () => {
    const s = signup({ invite: 'x.y', p1_height: '172', p2_height: 'nonsense', p3_height: '' });
    expect(s.members.some((m) => m.height)).toBe(false);
  });
  it('promises none in any email or on the page, even with a link and a record from before', async () => {
    const env = testEnv();
    await R.load(env, R.fromSheet(SHEET, NOW).households, 'test', NOW);
    const h = (await R.all(env)).find((x) => x.key === '6')!;     // joined on 10 November 2026
    (h.people[0] as { keikogi?: boolean }).keikogi = true;        // as stored until 25 December
    await R.put(env, h);
    const link = await T.issueLink(env, h, NOW);
    const id = h.inviteId!;
    await env.KV.put(`invite:${id}`, JSON.stringify({ ...JSON.parse((await env.KV.get(`invite:${id}`))!), keikogi: ['joan serra vila'] }));
    const view = await inviteView(env, decodeURIComponent(link.split('invitacion=')[1]), NOW);
    expect(view!.email).toBe('joan@example.com');
    expect(view).not.toHaveProperty('keikogi');
    for (const lang of ['es', 'ca', 'en', 'ja'] as const) {
      for (const b of [M.situationLink(h, lang, link), M.turn(h, lang, link), M.reminder(h, lang, link), M.situationLater({ ...h, old: { ...h.old, until: '2027-01-31' } }, lang)]) {
        expect(M.rendered(env, b, lang).html).not.toMatch(/keikogi|稽古着/i);
      }
    }
    // Losing the mark is not a change in the sheet: no line in the history.
    await R.put(env, h);
    expect((await R.load(env, R.fromSheet(SHEET, NOW).households, 'test', NOW)).updated).toBe(0);
  });
});

describe('the panel tab', () => {
  const API = 'https://api.aikidomusubi.com';
  const form = (path: string, body: Record<string, string>, cookie = '') => new Request(API + path, {
    method: 'POST',
    headers: { origin: API, cookie, 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.9' },
    body: new URLSearchParams(body).toString()
  });
  const get = (path: string, cookie = '') => new Request(API + path, { headers: { cookie } });
  async function signIn(env: ReturnType<typeof testEnv>) {
    const worker = (await import('../src/index.ts')).default;
    outbox.length = 0;
    await worker.fetch(form('/panel/entrar', { email: 'admin@aikidomusubi.com' }), env);
    const code = /(\d{6}) es tu código/.exec(outbox.at(-1)?.subject ?? '')?.[1] ?? '';
    const res = await worker.fetch(form('/panel/codigo', { email: 'admin@aikidomusubi.com', code }), env);
    const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
    const page = await (await worker.fetch(get('/panel/transicion', cookie), env)).text();
    const csrf = /name="csrf" value="([^"]+)"/.exec(page)?.[1] ?? '';
    return { worker, cookie, csrf, page };
  }

  it('lists every household by switch month, and the tab appears only with a roster', async () => {
    const env = testEnv();
    let s = await signIn(env);
    expect(s.page).toContain('Todavía no hay lista');
    expect(s.page).not.toContain('/panel/transicion"');
    await R.load(env, R.fromSheet(SHEET, NOW).households, 'test', NOW);
    s = await signIn(env);
    expect(s.page).toContain('Enero 2027');
    expect(s.page).toContain('Noviembre 2027');
    expect(s.page).toContain('Debe 70');
    expect(s.page).toContain('Sin correo');
    expect(s.page).toContain('Aún no hay fecha de inicio');
    expect(s.page).toContain('href="/panel/transicion"');
  });

  it('tells a paused fee from somebody who is not coming back, by the register', async () => {
    const env = testEnv();
    await R.load(env, R.fromSheet(SHEET, NOW).households, 'test', NOW);
    const { worker, cookie, csrf } = await signIn(env);
    const h = (await R.all(env)).find((x) => x.key === '1')!;
    h.people[0].row = 'A-0001';
    await R.put(env, h);
    await worker.fetch(form('/panel/transicion', { csrf, a: 'leaving', h: h.id }, cookie), env);
    const page = async (estado: string) => {
      await env.KV.put('reg:snap', JSON.stringify({ at: NOW, header: ['id', 'estado'], problems: [], rows: [{ id: 'A-0001', estado }] }));
      return (await worker.fetch(get('/panel/transicion', cookie), env)).text();
    };
    expect(await page('baja')).not.toMatch(/en pausa/);
    const ice = await page('pausado');
    expect(ice).toContain('Cuota en pausa: sigue siendo miembro');
    expect(ice).toContain('<b>1</b><span>cuota en pausa</span>');
  });

  it('marks, settles, corrects and opens an assisted signup', async () => {
    const env = testEnv();
    await R.load(env, R.fromSheet(SHEET, NOW).households, 'test', NOW);
    const { worker, cookie, csrf } = await signIn(env);
    const id = (k: string) => R.all(env).then((hs) => hs.find((h) => h.key === k)!.id);
    const act = (a: string, h: string, extra: Record<string, string> = {}) => worker.fetch(form('/panel/transicion', { csrf, a, h, ...extra }, cookie), env);

    let res = await act('leaving', await id('2'));
    expect(res.headers.get('location')).toBe('/panel/transicion?r=leaving');
    expect((await R.get(env, await id('2')))!.status).toBe('leaving');

    await R.setStartAt(env, D('2026-11-01T00:00:00Z'));
    outbox.length = 0;
    res = await act('settled', await id('4'));
    const iker = (await R.get(env, await id('4')))!;
    expect(iker).toMatchObject({ status: 'linked', owes: 0 });
    expect(outbox.map((m) => m.to)).toEqual(['iker@example.com']);

    await act('date', await id('1'), { until: '2027-04-30' });
    expect((await R.get(env, await id('1')))!.switchMonth).toBe('2027-05');

    res = await act('assisted', await id('5'));
    expect(res.headers.get('location')).toBe('/panel/transicion?r=error');      // no email, none given
    res = await act('assisted', await id('5'), { email: 'rosa@example.com' });
    const loc = res.headers.get('location')!;
    expect(loc).toMatch(/r=assisted&h=/);
    const page = await (await worker.fetch(get(loc, cookie), env)).text();
    expect(page).toContain('Abrir su inscripción');
    expect(page).toContain('invitacion=');
    expect((await R.get(env, await id('5')))!.email).toBe('rosa@example.com');

    res = await worker.fetch(form('/panel/transicion', { csrf: 'wrong', a: 'leaving', h: await id('6') }, cookie), env);
    expect((await R.get(env, await id('6')))!.status).toBe('pending');
  });
});

describe('the morning report to admin@', () => {
  beforeEach(() => { outbox.length = 0; });

  it('names who switched since yesterday, stays quiet on days without news, and speaks every Monday', async () => {
    const { report } = await import('../src/transition-report.ts');
    const env = testEnv();
    const { households } = R.fromSheet(SHEET, NOW);
    await R.load(env, households, 'test', NOW);
    await R.setStartAt(env, D('2026-12-07T00:00:00Z'));
    await run(env, D('2026-12-07T08:00:00Z'));               // the December emails and links
    outbox.length = 0;

    // Wednesday 9 December: nobody has signed yet, and it is not a Monday.
    await report(env, D('2026-12-09T08:00:00Z'));
    expect(outbox).toHaveLength(0);

    // Laia signs with her link on the Wednesday evening.
    const roca = (await R.all(env)).find((h) => h.key === '2')!;
    roca.status = 'signed';
    roca.log.push({ at: D('2026-12-09T19:30:00Z'), by: 'sistema', what: 'Alta hecha con su enlace' });
    await R.put(env, roca);

    await report(env, D('2026-12-10T08:00:00Z'));
    expect(outbox).toHaveLength(1);
    const m = outbox[0];
    expect(m.to).toBe('admin@aikidomusubi.com');
    expect(m.subject).toMatch(/Laia Roca Puig ya está · 1 de \d+/);
    expect(m.text).toMatch(/DESDE AYER/);
    expect(m.text).toMatch(/Laia Roca Puig \(\+1\)/);
    expect(m.text).toMatch(/TIENEN EL ENLACE Y NO LO HAN USADO/);
    expect(m.text).toMatch(/Joan Serra Vila/);
    expect(m.text).not.toMatch(/Joan Serra Vila \(\+/);

    // Friday: nothing new, so nothing sent. Monday: the summary anyway.
    outbox.length = 0;
    await report(env, D('2026-12-11T08:00:00Z'));
    expect(outbox).toHaveLength(0);
    await report(env, D('2026-12-14T08:00:00Z'));
    expect(outbox).toHaveLength(1);
    expect(outbox[0].subject).toMatch(/resumen semanal · 1 de \d+/);
    expect(outbox[0].text).not.toMatch(/DESDE AYER/);
  });

  it('says nothing before the start date', async () => {
    const { report } = await import('../src/transition-report.ts');
    const env = testEnv();
    const { households } = R.fromSheet(SHEET, NOW);
    await R.load(env, households, 'test', NOW);
    await report(env, D('2026-12-14T08:00:00Z'));
    expect(outbox).toHaveLength(0);
  });
});

// 31 December 2026: a member signed up from the website instead of their link,
// was promised a keikogi and was left to be reminded again.
describe('a member who signs up without their link', () => {
  const person = (given: string, family: string) => ({ given, family });
  const loaded = async () => {
    const env = testEnv();
    await R.load(env, R.fromSheet(SHEET, NOW).households, 'test', NOW);
    return env;
  };
  it('is known by their email and one of their names, however they are typed', async () => {
    const env = await loaded();
    const h = await unlinked(env, { email: ' Laia@Example.com', members: [person('laia', 'ROCA PUIG')] } as never);
    expect(h?.key).toBe('2');
  });
  it('is not taken for one by the email or the name alone, nor once signed or gone', async () => {
    const env = await loaded();
    expect(await unlinked(env, { email: 'laia@example.com', members: [person('Nil', 'Roca Puig')] } as never)).toBeNull();
    expect(await unlinked(env, { email: 'someone@example.com', members: [person('Laia', 'Roca Puig')] } as never)).toBeNull();
    expect(await unlinked(env, { email: 'pere@example.com', members: [person('Pere', 'Gil Roig')] } as never)).toBeNull();
    const h = (await R.all(env)).find((x) => x.key === '2')!;
    await R.put(env, { ...h, status: 'signed' });
    expect(await unlinked(env, { email: 'laia@example.com', members: [person('Laia', 'Roca Puig')] } as never)).toBeNull();
  });
});
