// The member register and the panel: differences found, reviewed, then synced (src/register.ts).
import { describe, expect, it } from 'vitest';
import worker from '../src/index.ts';
import { testEnv } from './helpers.ts';
import * as R from '../src/roster.ts';
import { appSync, autoRows, cuota, decide, estado, fillLang, match, ops, review, similar, snapshot, split, sync, waiting } from '../src/register.ts';
import { demoSubscriptions } from '../src/panel/demo.ts';
import { family } from '../src/panel/model.ts';
import type { Env } from '../src/env.ts';

const KEY = 'test-register-key-0123456789abcdef0123456789';
const HEADER = ['id', 'estado', 'nombre', 'apellidos', 'nacimiento', 'menor', 'telefono', 'tutor_telefono', 'centro', 'alta_dojo', 'exento', 'familia', 'email_de_quien_paga',
  'cuota_actual', 'categoria_actual', 'importe', 'forma_pago', 'pagado_desde', 'pagado_hasta', 'debe', 'abono_polideportivo', 'sigue', 'cuota_2027', 'estado_2027', 'notas'];
const row = (id: string, nombre: string, apellidos: string, fam: string, email: string, o: Record<string, string> = {}) =>
  HEADER.map((h) => ({ id, estado: 'activo', nombre, apellidos, centro: 'BDN-MUS', exento: 'no', familia: fam, email_de_quien_paga: email,
    cuota_actual: 'mensual', importe: '35', forma_pago: 'remesa', pagado_hasta: '2026-12-31', ...o } as Record<string, string>)[h] ?? '');
const ROWS = [
  row('A-0001', 'Jordi', 'Mas Puig', 'F01', 'jordi.mas@example.com'),
  row('A-0002', 'Xavier', 'Roca Pons', 'F02', 'xavier@example.com'),
  row('A-0003', 'Andreu', 'Vidal', 'F03', 'andreu@example.com', { exento: 'sí' })
];
const NOW = Date.parse('2026-12-20T10:00:00Z');

const env = () => testEnv({ ENVIRONMENT: 'dev', STRIPE_SECRET_KEY: '', REGISTER_SYNC_KEY: KEY } as Partial<Env>);
const post = (e: Env, body: unknown, key = KEY) => worker.fetch(new Request('https://api.example/registro/sync', {
  method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body)
}), e);

const SUPER = { email: 'info@aikidomusubi.com', name: 'Juanma' };
const subs = () => demoSubscriptions(NOW);
const find = async (e: Env, kind: string, who?: string) =>
  (await review(e, subs(), NOW)).diffs.find((d) => d.kind === kind && (!who || d.who === who));

describe('the register sync endpoint', () => {
  it('writes to KV only when something changed, or to say it is still there', async () => {
    const e = env();
    let writes: string[] = [];
    const put = e.KV.put.bind(e.KV);
    e.KV.put = (async (k: string, ...r: unknown[]) => { writes.push(k); return (put as Function)(k, ...r); }) as typeof e.KV.put;
    const call = async (rows: unknown, now: number) => {
      writes = [];
      const r = await sync(new Request('https://api.example/registro/sync', { method: 'POST',
        headers: { authorization: `Bearer ${KEY}` }, body: JSON.stringify({ header: HEADER, rows }) }), e, now);
      expect(r.status).toBe(200);
      return writes.filter((k) => k !== 'reg:count');
    };
    expect(await call(ROWS, NOW)).toEqual(['reg:snap']);
    expect(await call(ROWS, NOW + 5 * 60000)).toEqual([]);
    expect(await call(ROWS, NOW + 20 * 60000)).toEqual(['reg:snap']);
    expect((await snapshot(e))!.at).toBe(NOW + 20 * 60000);
    expect(await call(ROWS.slice(1), NOW + 25 * 60000)).toEqual(['reg:snap']);
    expect((await snapshot(e))!.rows.length).toBe(ROWS.length - 1);
  });
  it('refuses a wrong key, a missing key and a short configured key', async () => {
    const e = env();
    expect((await post(e, { header: HEADER, rows: ROWS }, 'nope')).status).toBe(401);
    const short = testEnv({ REGISTER_SYNC_KEY: 'short' } as Partial<Env>);
    expect((await post(short, { header: HEADER, rows: ROWS }, 'short')).status).toBe(401);
    const none = testEnv();
    expect((await post(none, { header: HEADER, rows: ROWS }, '')).status).toBe(401);
  });

  it('never stores the comments column', async () => {
    const e = env();
    const at = 2;
    const put = <T,>(r: readonly T[], v: T) => [...r.slice(0, at), v, ...r.slice(at)];
    expect((await post(e, { header: put(HEADER, 'notas'), rows: ROWS.map((r) => put(r as string[], 'something private')) })).status).toBe(200);
    const kept = await snapshot(e);
    expect(JSON.stringify(kept)).not.toContain('something private');
    // The columns after it stay under their own names.
    const plain = env();
    await post(plain, { header: HEADER, rows: ROWS });
    expect(kept!.rows).toEqual((await snapshot(plain))!.rows);
  });

  it('stores the sheet and changes nothing by itself', async () => {
    const e = env();
    const r = await post(e, { header: HEADER, rows: ROWS, applied: [] });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ops: [] });
    expect((await snapshot(e))!.rows).toHaveLength(3);
    // Nothing loaded into the transition, nothing queued for the sheet.
    expect(await R.all(e)).toEqual([]);
    expect(await ops(e)).toEqual([]);
    // But the tab knows how many differences wait.
    expect(await waiting(e)).toBeGreaterThan(0);
  });
});

describe('the differences', () => {
  it('a family that pays in the sheet and is not in the transition waits to be added', async () => {
    const e = env();
    await post(e, { header: HEADER, rows: ROWS, applied: [] });
    // Jordi signed up on his own (a demo membership), so only Xavier is offered; Andreu is exempt.
    const rv = await review(e, subs(), NOW);
    const nw = rv.diffs.filter((d) => d.kind === 'tr_new').map((d) => d.who);
    expect(nw).toEqual(['Xavier Roca Pons']);
    expect(await decide(e, SUPER, { d: rv.diffs.find((d) => d.kind === 'tr_new')!.id, choice: 'sheet' }, NOW, subs())).toBe('ok');
    expect((await R.all(e)).map((h) => h.key)).toEqual(['F02']);
    expect(await find(e, 'tr_new')).toBeUndefined();
  });

  it('a Stripe person with no row can be added, linked to a row, or ignored', async () => {
    const e = env();
    await post(e, { header: HEADER, rows: ROWS, applied: [] });
    const ana = (await find(e, 'no_row', 'Ana García López'))!;
    expect(ana.can).toEqual(['panel', 'link', 'edit', 'ignore']);
    expect(ana.candidates!.map((c) => c.id)).toContain('A-0002');
    // Linking: Ana is row A-0002 after all; the name then shows as a difference.
    expect(await decide(e, SUPER, { d: ana.id, choice: 'link', row: 'A-0002' }, NOW, subs())).toBe('ok');
    expect(await find(e, 'no_row', 'Ana García López')).toBeUndefined();
    const name = (await find(e, 'name', 'Ana García López'))!;
    expect([name.sheet, name.panel]).toEqual(['Xavier Roca Pons', 'Ana García López']);
    // Adding: a new row goes into the queue for the sheet, and stops being a difference.
    const marc = (await find(e, 'no_row', 'Marc García López'))!;
    expect(await decide(e, SUPER, { d: marc.id, choice: 'panel' }, NOW, subs())).toBe('ok');
    const q = await ops(e);
    expect(q.at(-1)).toMatchObject({ op: 'add', row: { nombre: 'Marc', apellidos: 'García López', centro: 'BDN-MUS' } });
    expect(await find(e, 'no_row', 'Marc García López')).toBeUndefined();
    // Ignoring hides it, and restoring brings it back.
    const lia = (await find(e, 'no_row', 'Lía García Ruiz'))!;
    await decide(e, SUPER, { d: lia.id, choice: 'ignore' }, NOW, subs());
    expect(await find(e, 'no_row', 'Lía García Ruiz')).toBeUndefined();
    expect((await review(e, subs(), NOW)).hidden.map((d) => d.id)).toContain(lia.id);
    await decide(e, SUPER, { d: lia.id, choice: 'restore' }, NOW, subs());
    expect(await find(e, 'no_row', 'Lía García Ruiz')).toBeDefined();
  });

  it('a name differs: the sheet\'s goes to the panel, the panel\'s to the sheet, or a third to both', async () => {
    const rows = [row('A-0001', 'Jordi', 'Mas i Puig', 'F01', 'jordi.mas@example.com'), ...ROWS.slice(1)];
    const e = env();
    await post(e, { header: HEADER, rows, applied: [] });
    const d = (await find(e, 'name', 'Jordi Mas Puig'))!;
    expect([d.sheet, d.panel]).toEqual(['Jordi Mas i Puig', 'Jordi Mas Puig']);
    expect(await decide(e, SUPER, { d: d.id, choice: 'panel' }, NOW, subs())).toBe('ok');
    const q = (await ops(e)).filter((o) => o.op === 'set' && o.id === 'A-0001');
    expect(q.map((o) => o.op === 'set' && [o.col, o.value])).toEqual([['nombre', 'Jordi'], ['apellidos', 'Mas Puig']]);
    // Waiting for the sheet, it is no longer a difference.
    expect(await find(e, 'name', 'Jordi Mas Puig')).toBeUndefined();
    // An edit must give both halves.
    const e2 = env();
    await post(e2, { header: HEADER, rows, applied: [] });
    const d2 = (await find(e2, 'name', 'Jordi Mas Puig'))!;
    expect(await decide(e2, SUPER, { d: d2.id, choice: 'edit', nombre: 'Jordi', apellidos: '' }, NOW, subs())).toBe('bad');
    expect(await decide(e2, SUPER, { d: d2.id, choice: 'edit', nombre: 'Jordi', apellidos: 'Mas-Puig' }, NOW, subs())).toBe('ok');
  });

  it('the sheet takes the queued changes, says so, and they leave the queue', async () => {
    const rows = [row('A-0001', 'Jordi', 'Mas i Puig', 'F01', 'jordi.mas@example.com'), ...ROWS.slice(1)];
    const e = env();
    await post(e, { header: HEADER, rows, applied: [] });
    await decide(e, SUPER, { d: (await find(e, 'name', 'Jordi Mas Puig'))!.id, choice: 'panel' }, NOW, subs());
    const first = await (await post(e, { header: HEADER, rows, applied: [] })).json() as { ops: { n: number; op: string; id: string; col: string; value: string }[] };
    expect(first.ops.map((o) => [o.id, o.col, o.value])).toEqual([['A-0001', 'nombre', 'Jordi'], ['A-0001', 'apellidos', 'Mas Puig']]);
    const done = rows.map((r) => [...r]);
    done[0][HEADER.indexOf('apellidos')] = 'Mas Puig';
    const second = await (await post(e, { header: HEADER, rows: done, applied: first.ops.map((o) => o.n) })).json() as { ops: unknown[] };
    expect(second.ops).toEqual([]);
    expect(await find(e, 'name', 'Jordi Mas Puig')).toBeUndefined();
  });

  it('the transition: a difference in paid-until goes either way, and the switch month follows', async () => {
    const e = env();
    await post(e, { header: HEADER, rows: ROWS, applied: [] });
    await decide(e, SUPER, { d: (await find(e, 'tr_new'))!.id, choice: 'sheet' }, NOW, subs());
    const later = ROWS.map((r) => [...r]);
    later[1][HEADER.indexOf('pagado_hasta')] = '2027-03-31';
    await post(e, { header: HEADER, rows: later, applied: [] });
    const d = (await find(e, 'tr_until'))!;
    expect([d.sheet, d.panel]).toEqual(['2027-03-31', '2026-12-31']);
    await decide(e, SUPER, { d: d.id, choice: 'sheet' }, NOW, subs());
    const h = (await R.all(e))[0];
    expect(h.old.until).toBe('2027-03-31');
    expect(h.switchMonth).toBe('2027-04');
    expect(h.log.at(-1)!.what).toBe('Pagado hasta: 2027-03-31');
  });

  it('a household gone from the sheet is offered as «No sigue», never marked by itself', async () => {
    const e = env();
    await post(e, { header: HEADER, rows: ROWS, applied: [] });
    await decide(e, SUPER, { d: (await find(e, 'tr_new'))!.id, choice: 'sheet' }, NOW, subs());
    await post(e, { header: HEADER, rows: [ROWS[0], ROWS[2]], applied: [] });
    expect((await R.all(e))[0].status).not.toBe('leaving');
    const d = (await find(e, 'tr_gone'))!;
    await decide(e, SUPER, { d: d.id, choice: 'sheet' }, NOW, subs());
    expect((await R.all(e))[0].status).toBe('leaving');
  });

  it('cuota_2027 goes one way only, and can be written for everybody at once', async () => {
    const e = env();
    await post(e, { header: HEADER, rows: ROWS, applied: [] });
    const fee = (await find(e, 'fee', 'Jordi Mas Puig'))!;
    expect(fee.can).toEqual(['panel', 'ignore']);
    expect(await decide(e, SUPER, { d: fee.id, choice: 'sheet' }, NOW, subs())).toBe('bad');
    expect(await decide(e, SUPER, { d: '-', choice: 'all_fees' }, NOW, subs())).toBe('ok');
    expect(await find(e, 'fee')).toBeUndefined();
    expect((await ops(e)).filter((o) => o.op === 'set' && o.col === 'estado_2027').length).toBeGreaterThan(0);
  });

  it('the language of the emails: the sheet\u2019s, the panel\u2019s, or all the empty ones at once', async () => {
    const e = env();
    const H = [...HEADER, 'idioma'];
    const rows = (a: string, b = '') => ROWS.map((r, i) => [...r, i === 0 ? a : i === 1 ? b : '']);
    await post(e, { header: H, rows: rows('català'), applied: [] });
    const d = (await find(e, 'lang'))!;
    expect([d.sheet, d.panel, d.row]).toEqual(['català', 'español', 'A-0001']);
    expect(d.can).toEqual(['sheet', 'panel', 'edit', 'ignore']);
    // Filling in the empty ones never decides a disagreement.
    expect(await decide(e, SUPER, { d: '-', choice: 'all_langs' }, NOW, subs())).toBe('ok');
    expect(await ops(e)).toEqual([]);
    expect(await decide(e, SUPER, { d: d.id, choice: 'edit', v: 'fr' }, NOW, subs())).toBe('bad');
    expect(await decide(e, SUPER, { d: d.id, choice: 'edit', v: 'ja' }, NOW, subs())).toBe('ok');
    expect((await ops(e)).map((o) => o.op === 'set' && [o.id, o.col, o.value])).toEqual([['A-0001', 'idioma', '日本語']]);

    const f = env();
    await post(f, { header: H, rows: rows(''), applied: [] });
    expect((await find(f, 'lang'))!.can).toEqual(['panel', 'edit', 'ignore']);
    await decide(f, SUPER, { d: '-', choice: 'all_langs' }, NOW, subs());
    expect((await ops(f)).map((o) => o.op === 'set' && [o.id, o.col, o.value])).toEqual([['A-0001', 'idioma', 'español']]);
    expect(await find(f, 'lang')).toBeUndefined();

    // Agreeing, in any spelling the sheet has used, is no difference.
    const g = env();
    await post(g, { header: H, rows: rows('Español'), applied: [] });
    expect(await find(g, 'lang')).toBeUndefined();
  });

  it('a signup fills an empty language by itself, and never one that says something else', async () => {
    const jordi = subs().find((s) => family(s, NOW).people.some((p) => p.name === 'Jordi Mas Puig'))!;
    const go = async (said: string) => {
      const e = env();
      await post(e, { header: [...HEADER, 'idioma'], rows: ROWS.map((r, i) => [...r, i === 0 ? said : '']), applied: [] });
      return [await fillLang(e, jordi, NOW), (await ops(e)).map((o) => o.op === 'set' && [o.id, o.col, o.value])];
    };
    expect(await go('')).toEqual([true, [['A-0001', 'idioma', 'español']]]);
    expect(await go('catal\u00e0')).toEqual([false, []]);
    expect(await go('español')).toEqual([false, []]);
    expect(await fillLang(env(), jordi, NOW)).toBe(false);   // no sheet yet
  });

  it('writes the queue for the sheet once per click, however many cells (KV takes ~1 write/s per key)', async () => {
    const e = env();
    await post(e, { header: HEADER, rows: ROWS, applied: [] });
    const puts: string[] = [];
    const put = e.KV.put.bind(e.KV);
    e.KV.put = ((k: string, v: string, o?: unknown) => { puts.push(k); return put(k, v, o as never); }) as typeof e.KV.put;
    expect(await decide(e, SUPER, { d: '-', choice: 'all_fees' }, NOW, subs())).toBe('ok');
    expect(puts.filter((k) => k === 'reg:out')).toHaveLength(1);
    expect(puts.filter((k) => k === 'reg:seq')).toHaveLength(1);
    expect((await ops(e)).length).toBeGreaterThanOrEqual(2);
  });

  it('an unknown or stale difference is reported, not guessed', async () => {
    const e = env();
    await post(e, { header: HEADER, rows: ROWS, applied: [] });
    expect(await decide(e, SUPER, { d: 'nope', choice: 'sheet' }, NOW, subs())).toBe('gone');
  });
});

describe('splitting a name for the sheet', () => {
  it('keeps a compound given name the sheet already has', () => {
    expect(split('Maria José Pérez Gil', 'Maria José')).toEqual({ nombre: 'Maria José', apellidos: 'Pérez Gil' });
    expect(split('Pol Serra Mas')).toEqual({ nombre: 'Pol', apellidos: 'Serra Mas' });
  });
});

describe('matching people to rows', () => {
  const rows = [
    { id: 'A-1', nombre: 'Marta', apellidos: 'Serra Mas', familia: 'F1', payer: 'marta@example.com' },
    { id: 'A-2', nombre: 'Pol', apellidos: 'Serra', familia: 'F1', payer: '' },
    { id: 'A-3', nombre: 'Pol', apellidos: 'Vidal', familia: 'F2', payer: 'pol@example.com' }
  ];
  it('by full name, ignoring accents and case', () => {
    expect(match(rows, 'MARTA SERRA MÀS', [], '')).toBe('A-1');
  });
  it('by given name among the payer\'s rows when the surnames differ', () => {
    expect(match(rows, 'Pol Serra Mas', [], 'marta@example.com')).toBe(null);
    expect(match(rows, 'Pol Serra Mas', ['A-1', 'A-2'], '')).toBe('A-2');
  });
  it('not at all when it is ambiguous', () => {
    expect(match(rows, 'Pol Garcia', [], '')).toBe(null);
  });
});

describe('what the cells say: the words of the sheet\'s own dropdowns', () => {
  const subs = demoSubscriptions(NOW);
  it('a current membership: its period, "efectivo" for cash, and inscrito', () => {
    const cash = family(subs.find((s) => s.id === 'sub_demoSerra001')!, NOW);
    expect(cuota(cash)).toBe('efectivo mes');
    expect(estado(cash)).toBe('inscrito');
    expect(cuota(family(subs.find((s) => s.id === 'sub_demoSoler001')!, NOW))).toBe('año');
  });
  it('a former one has stopped', () => {
    const ended = subs.find((s) => s.status === 'canceled')!;
    expect(estado(family(ended, NOW))).toBe('no sigue');
  });
  it('never anything the dropdowns do not list', async () => {
    const { CUOTA_2027, ESTADO_2027 } = await import('../src/register.ts');
    for (const s of subs) {
      const f = family(s, NOW);
      expect(CUOTA_2027).toContain(cuota(f));
      expect(ESTADO_2027).toContain(estado(f));
    }
  });
  it('a family still in the transition: pendiente, then enlace enviado', async () => {
    const e = env();
    await post(e, { header: HEADER, rows: ROWS, applied: [] });
    await decide(e, SUPER, { d: (await find(e, 'tr_new'))!.id, choice: 'sheet' }, NOW, subs);
    const d = (await find(e, 'tr_state'))!;
    expect([d.row, d.sheet, d.panel]).toEqual(['A-0002', '', 'pendiente']);
    const h = (await R.all(e))[0];
    h.status = 'linked';
    await R.put(e, h);
    expect((await find(e, 'tr_state'))!.panel).toBe('enlace enviado');
  });
});

describe('the payer\'s phone', () => {
  // Jordi Mas Puig's demo membership has the phone 600 000 000.
  const phoneDiff = async (rows: string[][]) => {
    const e = env();
    await post(e, { header: HEADER, rows, applied: [] });
    return { e, d: await find(e, 'phone', 'Jordi Mas Puig') };
  };
  it('matches whatever the spacing or prefix', async () => {
    expect((await phoneDiff([row('A-0001', 'Jordi', 'Mas Puig', 'F01', 'jordi.mas@example.com', { telefono: '+34 600000000' }), ...ROWS.slice(1)])).d).toBeUndefined();
  });
  it('matches either number of a cell that holds two', async () => {
    expect((await phoneDiff([row('A-0001', 'Jordi', 'Mas Puig', 'F01', 'jordi.mas@example.com', { telefono: '611 111 111 / 600 000 000' }), ...ROWS.slice(1)])).d).toBeUndefined();
  });
  it('matches the number on a child\'s row as tutor_telefono', async () => {
    const child = row('A-0009', 'Pau', 'Mas Vidal', 'F01', '', { menor: 'sí', tutor_telefono: '600 000 000' });
    expect((await phoneDiff([...ROWS, child])).d).toBeUndefined();
  });
  it('a different number is a difference, written to the payer\'s own row', async () => {
    const { e, d } = await phoneDiff([row('A-0001', 'Jordi', 'Mas Puig', 'F01', 'jordi.mas@example.com', { telefono: '611 111 111' }), ...ROWS.slice(1)]);
    expect([d!.sheet, d!.panel, d!.col, d!.row]).toEqual(['611 111 111', '600 000 000', 'telefono', 'A-0001']);
    await decide(e, SUPER, { d: d!.id, choice: 'panel' }, NOW, subs());
    expect((await ops(e)).at(-1)).toMatchObject({ op: 'set', id: 'A-0001', col: 'telefono', value: '600 000 000' });
  });
});

describe('a membership with prices of two catalogue versions', () => {
  it('prices each person, whichever version their item is on', async () => {
    const { priced } = await import('../src/household.ts');
    const meta = { period: 'annual', catalog_version: '2027', m1: 'cat=adult;rate=full;kind=full', m1_name: 'A', m2: 'cat=youth;rate=full;kind=family', m2_name: 'M' };
    const got = priced(meta as never, { general_adult_annual_full_2027: 360, general_youth_annual_family_2027b: 189 });
    expect(got.map((p) => p.amount)).toEqual([360, 189]);
  });
});

// The email may stand on the row of everybody the payer pays for, so that each
// row says who pays (26 December 2026): the payer is the one with their name.
describe('the payer\'s email on every row of a family', () => {
  const FAM = [row('A-0008', 'Ada', 'Roca Vidal', 'F02', 'xavier@example.com'), row('A-0002', 'Xavier', 'Roca Pons', 'F02', 'xavier@example.com')];
  const warns = (rows: string[][], payers?: Map<string, string>) => R.fromRows([HEADER, ...rows], NOW, payers).problems.filter((p) => /quien paga/.test(p.text)).length;
  it('keeps the payer already known, in whatever order the rows stand', () => {
    const payers = new Map([['F02', 'Xavier Roca Pons']]);
    for (const rows of [FAM, [...FAM].reverse()]) {
      const { households } = R.fromRows([HEADER, ...rows], NOW, payers);
      expect([households[0].name, households[0].email]).toEqual(['Xavier Roca Pons', 'xavier@example.com']);
    }
    expect(R.fromRows([HEADER, ...FAM], NOW).households[0].name).toBe('Ada Roca Vidal');
  });
  it('warns only of two different emails', () => {
    expect(warns(FAM)).toBe(0);
    expect(warns([FAM[0], row('A-0002', 'Xavier', 'Roca Pons', 'F02', 'other@example.com')])).toBe(1);
  });
  it('raises no difference in a family in the transition, and a new email is written on all of them', async () => {
    const e = env();
    await post(e, { header: HEADER, rows: ROWS, applied: [] });
    await decide(e, SUPER, { d: (await find(e, 'tr_new'))!.id, choice: 'sheet' }, NOW, subs());
    const others = async () => (await review(e, subs(), NOW)).diffs.filter((d) => d.who.includes('Roca') && ['tr_email', 'tr_name', 'tr_lang'].includes(d.kind));
    await post(e, { header: HEADER, rows: [ROWS[0], ...FAM, ROWS[2]], applied: [] });
    expect(await others()).toEqual([]);
    const h = (await R.all(e))[0];
    await R.put(e, { ...h, email: 'new@example.com' });
    const d = (await others())[0];
    expect(d.kind).toBe('tr_email');
    await decide(e, SUPER, { d: d.id, choice: 'panel' }, NOW, subs());
    expect((await ops(e)).filter((o) => o.op === 'set' && o.col === 'email_de_quien_paga').map((o) => (o as { id: string }).id).sort()).toEqual(['A-0002', 'A-0008']);
  });
});

// 27 December 2026: a completed signup gets its row by itself, and the members' app is compared too.
describe('the row of somebody new', () => {
  const NEW = [...HEADER, 'idioma', 'email', 'tutor_nombre', 'tutor_email', 'nombre_kana', 'apellidos_kana', 'grado'];
  const wide = (r: string[], o: Record<string, string> = {}) => [...r, ...NEW.slice(HEADER.length).map((h) => o[h] ?? '')];
  const feed = (e: Env, rows: string[][], header = NEW) => e.KV.put('reg:snap', JSON.stringify({ at: NOW, header, rows: rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? '']))), problems: [] }));
  const mine = (id: string, days = 1) => subs().filter((s) => s.id === id).map((s) => ({ ...s, created: Math.floor((NOW - days * 86400000) / 1000) }));

  it('two people are alike when one name holds the other, or on the same address', () => {
    const r = { id: 'A-1', nombre: 'Laia', apellidos: 'Roca Puig', email_de_quien_paga: 'x@example.com' };
    expect(similar(r, 'Laia Roca')).toBe(true);
    expect(similar(r, 'Làia ROCA PUIG')).toBe(true);
    expect(similar(r, 'Laia Roca Vidal')).toBe(false);
    expect(similar(r, 'Laia')).toBe(false);
    expect(similar(r, 'Laia Font', 'X@example.com')).toBe(true);
    expect(similar(r, 'Marc Roca Puig', 'x@example.com')).toBe(false);
  });
  it('is queued once, with what the signup says, and written down', async () => {
    const e = env(), L = mine('sub_demoGarcia01');
    await feed(e, ROWS.map((r) => wide(r)));
    const n = await autoRows(e, await review(e, L, NOW), L, NOW);
    expect(n).toBeGreaterThan(1);
    const q = await ops(e);
    expect(q).toHaveLength(n);
    expect(q[0]).toMatchObject({ op: 'add', row: { nombre: 'Ana', apellidos: 'García López', alta_dojo: '2026-12-19' } });
    expect(await find(e, 'no_row')).toBeDefined();   // the other demo families, which are not in L
    expect((await review(e, L, NOW)).diffs.filter((d) => d.kind === 'no_row')).toEqual([]);
    expect(await autoRows(e, await review(e, L, NOW), L, NOW)).toBe(0);
  });
  it('waits when somebody resembles them, even one who left, and after a month', async () => {
    const e = env(), L = mine('sub_demoGarcia01');
    await feed(e, [...ROWS.map((r) => wide(r)), wide(row('A-0009', 'Ana', 'García', 'F09', '', { estado: 'baja' }))]);
    await autoRows(e, await review(e, L, NOW), L, NOW);
    expect((await ops(e)).map((o) => o.op === 'add' && o.row.nombre)).not.toContain('Ana');
    expect((await review(e, L, NOW)).diffs.find((d) => d.kind === 'no_row')!.note).toContain('A-0009');
    const e2 = env(), old = mine('sub_demoGarcia01', 40);
    await feed(e2, ROWS.map((r) => wide(r)));
    expect(await autoRows(e2, await review(e2, old, NOW), old, NOW)).toBe(0);
  });
  it('gives the old script only what it can write', async () => {
    const e = env(), L = mine('sub_demoGarcia01');
    await feed(e, ROWS, HEADER);
    await autoRows(e, await review(e, L, NOW), L, NOW);
    const o = (await ops(e))[0];
    expect(o.op === 'add' && Object.keys(o.row).sort()).toEqual(['apellidos', 'centro', 'cuota_2027', 'email_de_quien_paga', 'estado_2027', 'idioma', 'nombre']);
  });

  describe('the members\u2019 app', () => {
    const jordi = { id: 'm1', name: 'Jordi Mas Puig', email: 'jordi.mas@example.com', birth: '', kana: '', joined: '2019', grade: '3k' };
    const sheet = (o: Record<string, string>) => [wide(row('A-0001', 'Jordi', 'Mas Puig', 'F01', 'jordi.mas@example.com', o), o), ...ROWS.slice(1).map((r) => wide(r))];
    it('is told only what it has empty', async () => {
      const e = env();
      await feed(e, sheet({ nacimiento: '1980-02-03', nombre_kana: 'ジョルディ', apellidos_kana: 'マス', alta_dojo: '2019-05-01', grado: '2 kyū' }));
      expect(await appSync(e, [jordi])).toEqual([{ id: 'm1', birth: '1980-02-03', kana: 'ジョルディ\u3000マス' }]);
      const d = (await review(e, [], NOW)).diffs.filter((x) => x.kind.startsWith('app_'));
      // A year and a day of that same year agree; the grade does not.
      expect(d.map((x) => [x.kind, x.sheet, x.panel])).toEqual([['app_grade', '2 kyū', '3 kyū']]);
      expect(await decide(e, SUPER, { d: d[0].id, choice: 'panel' }, NOW, [])).toBe('ok');
      expect((await ops(e)).at(-1)).toMatchObject({ op: 'set', id: 'A-0001', col: 'grado', value: '3 kyū' });
    });
    it('fills the sheet\u2019s empty cells only when he says so', async () => {
      const e = env();
      await feed(e, sheet({}));
      expect(await appSync(e, [{ ...jordi, birth: '1980-02-03', kana: 'ジョルディ\u3000マス・プッチ' }])).toEqual([]);
      expect(await ops(e)).toEqual([]);
      expect(await decide(e, SUPER, { d: '-', choice: 'all_app' }, NOW, [])).toBe('ok');
      expect((await ops(e)).map((o) => o.op === 'set' && [o.col, o.value])).toEqual([['nacimiento', '1980-02-03'], ['nombre_kana', 'ジョルディ'], ['apellidos_kana', 'マス・プッチ'], ['alta_dojo', '2019'], ['grado', '3 kyū']]);
    });
    it('is left alone while the sheet runs the old script', async () => {
      const e = env();
      await feed(e, ROWS, HEADER);
      expect(await appSync(e, [jordi])).toEqual([]);
      expect((await review(e, [], NOW)).diffs.some((x) => x.kind.startsWith('app_'))).toBe(false);
    });
  });
});
