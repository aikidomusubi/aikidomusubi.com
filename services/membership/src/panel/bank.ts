// The panel's Dinero pages: what Stripe sends to the bank, what is collected
// each month and what is expected (Resumen); what Stripe charges for it
// (Comisiones); and every movement behind those sums (Movimientos). The
// arithmetic is in src/bank.ts, the prices in src/fees.ts. Nothing on them is
// pressed: they are Stripe's own record, read when a page is opened.
//
// THE FILTERS WORK TWICE. Each is a link that loads the page with that choice,
// so they work with no script. With it (APP_JS in views.ts), every choice is
// in the page already and changes at once: `data-g` names the filter, `data-v`
// the choice a link makes, `data-p` the choice a pane belongs to.
import { date, esc, madrid, money } from '../data.ts';
import { AHEAD, feeIn, feeKind, feesOf, feeTotal, kindOf, monthOf, sums, type Check, type Coming, type Kind, type Money, type Month, type Overview, type Payout, type Tx } from '../bank.ts';
import { billingOf, feeOf, FEE_KINDS, TARIFFS, TARIFFS_READ, type FeeKind, type How } from '../fees.ts';
import { icon } from './views.ts';

const m = (n: number) => money(n, 'es');
const cents = (n: number) => Math.round(n * 100) / 100;
const NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const name = (month: string) => NAMES[Number(month.slice(5)) - 1];
const full = (month: string) => `${name(month)} de ${month.slice(0, 4)}`;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const minus = (n: number) => (n ? (n < 0 ? `+${m(-n)}` : `−${m(n)}`) : m(0));
const signed = (n: number) => (n < 0 ? `−${m(-n)}` : m(n));
const listed = (days: number[]) => days.length < 2 ? `día ${days[0]}` : `días ${days.slice(0, -1).join(', ')} y ${days.at(-1)}`;

// The pages under Dinero. Instructores is there only when somebody is an
// instructor's own student.
export type Sub = 'b' | 'f' | 't' | 'i';
export function subnav(on: Sub, instructors: boolean): string {
  const a = (href: string, label: string, k: Sub) => `<li><a href="${href}"${k === on ? ' aria-current="page"' : ''}>${label}</a></li>`;
  return `<nav aria-label="Dinero"><ul class="filters">${a('/panel/dinero', 'Resumen', 'b')}${a('/panel/dinero/comisiones', 'Comisiones', 'f')}${a('/panel/dinero/movimientos', 'Movimientos', 't')}${instructors ? a('/panel/instructores', 'Instructores', 'i') : ''}</ul></nav>`;
}

// What the Stripe key is not allowed to read. The maintainer gets the steps;
// the treasurer, whom to tell.
export function missingBox(list: string[], sup: boolean): string {
  if (!list.length) return '';
  const what = list.map((x) => `<b>${esc(x)}</b>`).join(', ');
  const LOST: Record<string, string> = { Payouts: 'los ingresos en el banco', Balance: 'el saldo y las comisiones', 'Charges and Refunds': 'quién ha hecho cada pago', Disputes: 'las domiciliaciones que el banco devuelve' };
  return `<div class="toast err" role="status">${icon('alert')}<span>${sup
    ? `A la clave de Stripe del panel le falta permiso para leer: ${what}. En Stripe, Developers → API keys → <b>Worker (live)</b> → Edit, ponlo en <b>Read</b> y guarda. No hay que cambiar nada más. Hasta entonces no se ven ${list.map((x) => LOST[x] ?? x).join(', ')}.`
    : `Faltan datos: el panel no puede leer ${list.map((x) => LOST[x] ?? x).join(', ')}. Avisa a info@.`}</span></div>`;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------
type State = Record<string, string>;
const href = (st: State, g: string, v: string) => esc(`?${new URLSearchParams({ ...st, [g]: v })}`);
function chips(st: State, g: string, label: string, list: [string, string][]): string {
  return `<ul class="filters seg" aria-label="${esc(label)}">${list.map(([v, text]) =>
    `<li><a href="${href(st, g, v)}" data-g="${g}" data-v="${v}"${st[g] === v ? ' aria-current="true"' : ''}>${esc(text)}</a></li>`).join('')}</ul>`;
}
const pane = (st: State, g: string, v: string, body: string, cls = '') => `<div${cls ? ` class="${cls}"` : ''} data-g="${g}" data-p="${v}"${st[g] === v ? '' : ' hidden'}>${body}</div>`;

// ---------------------------------------------------------------------------
// The chart: a column a month, and each column opens its month. Built of
// boxes, not SVG, so that its words keep their size on a phone. What is only
// expected is hatched, never told apart by its colour alone.
// ---------------------------------------------------------------------------
const STEPS = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
function scale(top: number): { max: number; step: number } {
  const step = STEPS.find((s) => top / s <= 4) ?? Math.ceil(top / 40000) * 10000;
  return { step, max: Math.max(step, Math.ceil(top / step) * step) };
}
interface Serie { cls: string; label: string; of: (x: Money) => number }
interface Plot { what: string; series: Serie[]; real?: (x: Month) => number; plan?: (x: Month) => number }

function chart(v: Overview, st: State, p: Plot): string {
  // Two shapes: parts of a month's money, or one figure of the month.
  const parts = (x: Month, plan: boolean): [string, string, number][] => {
    if (p.real && p.plan) return [[p.series[0].cls, p.series[0].label, Math.max(0, plan ? p.plan(x) : p.real(x))]];
    const y = plan ? x.plan : x.real;
    return p.series.map((s) => [s.cls, s.label, y ? Math.max(0, s.of(y)) : 0]);
  };
  const sum = (l: [string, string, number][]) => cents(l.reduce((s, x) => s + x[2], 0));
  const cols = v.months.map((x) => ({ x, real: parts(x, false).filter((y) => y[2] > 0), plan: parts(x, true).filter((y) => y[2] > 0) }));
  const { max, step } = scale(Math.max(...cols.map((c) => sum(c.real) + sum(c.plan)), 1));
  const ticks: number[] = [];
  for (let t = 0; t <= max; t += step) ticks.push(t);
  const h = (n: number) => `${Math.round((n / max) * 10000) / 100}%`;
  const used = p.series.filter((s) => cols.some((c) => [...c.real, ...c.plan].some((y) => y[0] === s.cls)));
  const body = cols.map(({ x, real, plan }) => {
    const all = cents(sum(real) + sum(plan));
    const say = [...real.map((y) => `${m(y[2])} ${y[1].toLowerCase()}`), ...plan.map((y) => `${m(y[2])} ${y[1].toLowerCase()}, previsto`)];
    const tip = `${cap(full(x.month))}: ${say.length ? say.join('; ') : 'nada'}`;
    const bar = (y: [string, string, number], soon: boolean) => `<span class="${y[0]}${soon ? ' soon' : ''}" style="height:${h(y[2])}"></span>`;
    return `<li class="col${x.month === v.now ? ' now' : ''}"><a ${st.mes ? `href="${href(st, 'mes', x.month)}" data-g="mes" data-v="${x.month}"${st.mes === x.month ? ' aria-current="true"' : ''}` : `href="/panel/dinero?ver=comisiones&amp;mes=${x.month}"`} title="${esc(tip)}">
<span class="sr">${esc(tip)}</span><span class="bars" aria-hidden="true">${all ? `<i>${esc(m(Math.round(all)))}</i>` : ''}${[...plan].reverse().map((y) => bar(y, true)).join('')}${[...real].reverse().map((y) => bar(y, false)).join('')}</span><small aria-hidden="true">${name(x.month).slice(0, 3)}</small></a></li>`;
  }).join('');
  const soon = cols.some((c) => c.plan.length);
  return `<ul class="legend" aria-hidden="true">${used.map((s) => `<li class="${s.cls}">${esc(s.label)}</li>`).join('')}${soon ? '<li class="soon">Rayado: previsto</li>' : ''}</ul>
<div class="plotbox"><div class="plot"><div class="axis" aria-hidden="true">${ticks.map((t) => `<span style="bottom:${h(t)}"><b>${t}</b></span>`).join('')}</div>
<ul class="cols12" aria-label="${esc(p.what)}">${body}</ul></div></div>`;
}

const CARD: Serie = { cls: 'b', label: 'Tarjeta', of: (x) => x.card };
const SEPA: Serie = { cls: 's', label: 'Domiciliación', of: (x) => x.sepa };
const CASH: Serie = { cls: 'c', label: 'Efectivo', of: (x) => x.cash };
const REST: Serie = { cls: 'o', label: 'Otros', of: (x) => x.other };
const small = (by: Money['by']) => cents(by.terminal + by.other + by.problem + by.payout + by.rest);
const F_CARD: Serie = { cls: 'b', label: 'Tarjeta', of: (x) => x.by.card };
const F_SEPA: Serie = { cls: 's', label: 'Domiciliación', of: (x) => x.by.sepa };
const F_BILL: Serie = { cls: 'g', label: 'Gestión de las cuotas', of: (x) => x.by.billing };
const F_REST: Serie = { cls: 'o', label: 'Otras', of: (x) => small(x.by) };

// On both pages: Resumen, where a month opens below it, and Comisiones, where
// it leads there.
function feeCharts(v: Overview, st: State): string {
  const one = (what: string, series: Serie[]) => chart(v, st, { what, series });
  const fee = 'Comisiones de cada mes';
  return `${chips(st, 'tipo', 'Tipo de comisión', [['todas', 'Todas'], ['tarjeta', 'Tarjeta'], ['domiciliacion', 'Domiciliación'], ['gestion', 'Gestión']])}
${pane(st, 'tipo', 'todas', one(fee, [F_CARD, F_SEPA, F_BILL, F_REST]))}${pane(st, 'tipo', 'tarjeta', one(`${fee}, por tarjeta`, [F_CARD]))}${pane(st, 'tipo', 'domiciliacion', one(`${fee}, por domiciliación`, [F_SEPA]))}${pane(st, 'tipo', 'gestion', one(`${fee}, por gestión de las cuotas`, [F_BILL]))}`;
}

function charts(v: Overview, st: State): string {
  const one = (what: string, series: Serie[]) => chart(v, st, { what, series });
  const got = 'Cobrado cada mes';
  return `${chips(st, 'ver', 'Qué ver', [['cobrado', 'Cobrado'], ['banco', 'Al banco'], ['dojo', 'Para el dojo'], ['comisiones', 'Comisiones']])}
${pane(st, 'ver', 'cobrado', `<p class="say">Lo que se paga cada mes, el día en que se paga.</p>${chips(st, 'medio', 'Forma de pago', [['todo', 'Todo'], ['tarjeta', 'Tarjeta'], ['domiciliacion', 'Domiciliación'], ['efectivo', 'Efectivo']])}
${pane(st, 'medio', 'todo', one(got, [CARD, SEPA, REST, CASH]))}${pane(st, 'medio', 'tarjeta', one(`${got}, con tarjeta`, [CARD]))}${pane(st, 'medio', 'domiciliacion', one(`${got}, por domiciliación`, [SEPA]))}${pane(st, 'medio', 'efectivo', one(`${got}, en efectivo`, [CASH]))}`)}
${pane(st, 'ver', 'banco', `<p class="say">Lo que llega a la cuenta de la asociación, ya sin comisiones. El efectivo no va aquí.</p>${chart(v, st, { what: 'Ingresado en el banco cada mes', series: [{ cls: 'n', label: 'Ingresado en el banco', of: () => 0 }], real: (x) => x.payout, plan: (x) => x.soon })}`)}
${pane(st, 'ver', 'dojo', `<p class="say">Lo que queda después de devoluciones, comisiones e instructores, con el efectivo.</p>${chart(v, st, { what: 'Queda para el dojo cada mes', series: [{ cls: 'n', label: 'Queda para el dojo', of: () => 0 }], real: (x) => x.real?.left ?? 0, plan: (x) => x.plan?.left ?? 0 })}`)}
${pane(st, 'ver', 'comisiones', `<p class="say">Lo que se queda Stripe. El detalle y los precios están en <a href="/panel/dinero/comisiones">Comisiones</a>.</p>${feeCharts(v, st)}`)}`;
}

// ---------------------------------------------------------------------------
// One month, opened
// ---------------------------------------------------------------------------
const row = (dt: string, dd: string, cls = '') => `<dt${cls}>${esc(dt)}</dt><dd${cls}>${esc(dd)}</dd>`;
const TOT = ' class="tot"', IN = ' class="in"';
function breakdown(x: Money, plan: boolean): string {
  const by = FEE_KINDS.filter((k) => x.by[k]);
  return `<dl class="kv inssum">${row('Tarjeta', m(x.card))}${row('Domiciliación', m(x.sepa))}${x.other ? row('Otros cobros', signed(x.other)) : ''}${row('Efectivo', m(x.cash))}${x.extra ? row('De ello, por recibos devueltos', m(x.extra), IN) : ''}
${x.returned ? row('Devuelto', minus(-x.returned)) : ''}${row(plan ? 'Comisiones de Stripe (aprox.)' : 'Comisiones de Stripe', minus(x.fees))}${by.length > 1 ? by.map((k) => row(FEE_NAME[k], minus(x.by[k]), IN)).join('') : ''}
${x.ins ? row(plan ? 'A instructores (aprox.)' : 'Pagado a instructores', minus(x.ins)) : ''}${row('Queda para el dojo', signed(x.left), TOT)}</dl>`;
}
const some = (x: Money | null) => Boolean(x && (x.bank || x.cash || x.returned || x.fees || x.ins));

function monthCard(x: Month, v: Overview): string {
  const now = x.month === v.now;
  const n = v.tx.filter((t) => monthOf(t.at) === x.month && kindOf(t) === 'charge').length + v.cash.filter((c) => c.amount > 0 && monthOf(c.at) === x.month).length;
  const outs = [...x.payouts.map((p) => row(`Ingreso del ${date(p.at, 'es', false)}`, m(p.amount))),
    ...v.coming.filter((c) => monthOf(c.at) === x.month && c.total).map((c) => row(`Ingreso del ${date(c.at, 'es', false)} (previsto)`, m(c.total)))].join('');
  return `<h3>${esc(cap(full(x.month)))}</h3><div class="mcols"><div><p class="when">${now ? `Hasta hoy: ${n === 1 ? '1 cobro' : `${n} cobros`}` : x.real ? `${n === 1 ? '1 cobro' : `${n} cobros`}` : 'Previsto, con las cuotas que hay hoy'}</p>
${breakdown(x.real ?? x.plan!, !x.real)}</div>${now && some(x.plan) ? `<div><p class="when">Lo que falta de este mes, previsto</p>${breakdown(x.plan!, true)}</div>` : ''}
<div><p class="when">En el banco</p>${outs ? `<dl class="kv inssum">${outs}</dl>` : '<p class="when">Ningún ingreso este mes.</p>'}
${x.real && n ? `<p class="go"><a href="/panel/dinero/movimientos?mes=${x.month}">Ver sus movimientos<span class="sr"> de ${esc(full(x.month))}</span></a></p>` : ''}</div></div>`;
}

// ---------------------------------------------------------------------------
// Tables: every number of the charts, for whoever wants the figures
// ---------------------------------------------------------------------------
type Cell = string | { t: string; soon?: boolean; note?: string };
function table(label: string, head: string[], rows: Cell[][], foot?: string[], words = 1): string {
  const td = (c: Cell, i: number) => { const o = typeof c === 'string' ? { t: c } : c; const tag = i ? 'td' : 'th scope="row"';
    return `<${tag}${i && i < words ? ' class="w"' : ''}>${esc(o.t)}${o.soon ? ' <span class="chip wait">previsto</span>' : ''}${o.note ? `<small>${esc(o.note)}</small>` : ''}</${i ? 'td' : 'th'}>`; };
  return `<div class="scroll" role="region" aria-label="${esc(label)}" tabindex="0"><table class="tbl"><thead><tr>${head.map((h, i) => `<th scope="col"${i && i < words ? ' class="w"' : ''}>${esc(h)}</th>`).join('')}</tr></thead>
<tbody>${rows.map((r) => `<tr>${r.map(td).join('')}</tr>`).join('')}</tbody>${foot ? `<tfoot><tr>${foot.map((c, i) => (i ? `<td>${esc(c)}</td>` : `<th scope="row">${esc(c)}</th>`)).join('')}</tr></tfoot>` : ''}</table></div>`;
}

const all = (x: Month, of: (y: Money) => number) => cents((x.real ? of(x.real) : 0) + (x.plan ? of(x.plan) : 0));
function monthsTable(v: Overview): string {
  return table('Todos los meses, en cifras', ['Mes', 'Tarjeta', 'Domiciliación', 'Efectivo', 'Devuelto', 'Comisiones', 'Instructores', 'Para el dojo', 'Al banco'], v.months.map((x) => [
    { t: cap(full(x.month)), soon: !x.real }, m(all(x, (y) => y.card + y.other)), m(all(x, (y) => y.sepa)), m(all(x, (y) => y.cash)), minus(-all(x, (y) => y.returned)),
    minus(all(x, (y) => y.fees)), minus(all(x, (y) => y.ins)), signed(all(x, (y) => y.left)), m(cents(x.payout + x.soon))]));
}

// ---------------------------------------------------------------------------
// Payouts
// ---------------------------------------------------------------------------
const STATE: Record<string, [string, string]> = {
  paid: ['ok', 'Enviado'], in_transit: ['info', 'En camino'], pending: ['wait', 'Preparándose'], failed: ['bad', 'No ha llegado'], canceled: ['wait', 'Anulado']
};
// What a payout sent by hand was, by the words written on it in Stripe.
const BY_HAND: Record<string, string> = { CARDIA202604: 'Seminario de Emilio Cardia, abril de 2026' };
const handText = (p: Payout) => BY_HAND[p.text.split(' ')[0]] ?? '';

function payoutRow(p: Payout): string {
  const [cls, label] = STATE[p.status] ?? ['wait', p.status];
  const s = p.sums;
  // What stays behind as the minimum, or was left behind last time.
  const kept = s ? cents(p.amount - (s.charged + s.returned + s.other - s.fees)) : 0;
  const inside = s && (s.count || s.returned || s.fees || s.other) ? `<details class="insd"><summary>Qué incluye<span class="sr"> el ingreso del ${esc(date(p.at, 'es'))}</span></summary>
<dl class="kv inssum">${row(s.count === 1 ? '1 cobro' : `${s.count} cobros`, m(s.charged))}${s.returned ? row('Devuelto', minus(-s.returned)) : ''}${s.other ? row('Otros movimientos', signed(s.other)) : ''}${row('Comisiones de Stripe', minus(s.fees))}${kept ? row(kept < 0 ? 'Se queda en Stripe, como mínimo' : 'Había quedado en Stripe', signed(kept)) : ''}${row('Ingresado', m(p.amount), TOT)}</dl></details>` : '';
  const text = handText(p);
  return `<li class="task mon"><div class="tx"><b>${esc(date(p.at, 'es'))}</b>${text ? `<span>${esc(text)}</span>` : ''}<ul class="chips"><li class="chip ${cls}">${esc(label)}</li>${p.auto ? '' : '<li class="chip wait">A mano</li>'}</ul>${inside}</div><b class="amt">${esc(m(p.amount))}</b></li>`;
}
function comingRow(c: Coming, keep: number): string {
  return `<li class="task mon"><div class="tx"><b>${esc(date(c.at, 'es'))}</b>
<details class="insd"><summary>De dónde sale<span class="sr"> el ingreso del ${esc(date(c.at, 'es'))}</span></summary><dl class="kv inssum">${c.held ? row('Ya está en Stripe', m(c.held)) : ''}${row('Tarjetas por cobrar', m(c.card))}${row('Domiciliaciones', m(c.sepa))}${row('Comisiones (aprox.)', minus(c.fees))}${row('Se enviará', m(c.total), TOT)}</dl>
${c.held || !keep ? '' : `<p class="mini lite">Sin contar los ${esc(m(keep))} que siempre se quedan en Stripe.</p>`}</details></div><b class="amt${c.total ? '' : ' zero'}">${esc(c.total ? `≈\u00a0${m(c.total)}` : m(0))}</b></li>`;
}

// ---------------------------------------------------------------------------
// Does it agree with Stripe?
// ---------------------------------------------------------------------------
function checkRow(c: Check): string {
  const T: Record<Check['k'], [string, string, string]> = {
    balance: ['Saldo', `Todos los movimientos suman ${m(c.a)}, y Stripe dice que hay ${m(c.b)}.`, 'Hay demasiados movimientos para sumarlos todos cada vez.'],
    payouts: ['Ingresos en el banco', `Lo que incluye cada ingreso automático suma su importe: ${m(c.b)} en total.`, 'Todavía no hay ingresos automáticos. De uno hecho a mano, Stripe solo dice el importe.'],
    fees: ['Cuotas', `Recibos de cuotas pagados: ${m(c.b)}. Cobros en Stripe: ${m(c.a)}.${c.a > c.b ? ` Los ${m(cents(c.a - c.b))} de más son cobros que no son cuotas.` : ''}`, '']
  };
  const [title, text, why] = T[c.k];
  const chip = c.ok == null ? '<li class="chip wait">Aún no se puede</li>' : c.ok ? '<li class="chip ok">Cuadra</li>' : `<li class="chip bad">Faltan ${esc(signed(cents(c.b - c.a)))}</li>`;
  return `<li class="task mon"><div class="tx"><b>${title}</b><span>${esc(c.ok == null ? why : text)}</span></div><ul class="chips">${chip}</ul></li>`;
}

// ---------------------------------------------------------------------------
// Resumen
// ---------------------------------------------------------------------------
export interface Opts { sup: boolean; instructors: boolean; transition: boolean }
const pick = (u: URLSearchParams, g: string, list: string[], or: string) => { const x = u.get(g) ?? ''; return list.includes(x) ? x : or; };
const tile = (big: string, text: string) => `<li class="stat"><b>${esc(big)}</b><span>${text}</span></li>`;
const head = (v: Overview, on: Sub, o: Opts) => `<h1 class="hello">Dinero</h1>${subnav(on, o.instructors)}${missingBox(v.missing, o.sup)}`;
const group = (id: string, cls: string, ic: string, title: string, sub: string, body: string) =>
  `<section class="group" aria-labelledby="${id}"><div class="gh"><span class="ic ${cls}">${icon(ic)}</span><div><h2 id="${id}">${title}</h2><p>${sub}</p></div></div>${body}</section>`;

export function bankPage(v: Overview, o: Opts, q = new URLSearchParams()): string {
  const st: State = {
    ver: pick(q, 'ver', ['cobrado', 'banco', 'dojo', 'comisiones'], 'cobrado'), medio: pick(q, 'medio', ['todo', 'tarjeta', 'domiciliacion', 'efectivo'], 'todo'),
    tipo: pick(q, 'tipo', ['todas', 'tarjeta', 'domiciliacion', 'gestion'], 'todas'), mes: pick(q, 'mes', v.months.map((x) => x.month), v.now)
  };
  const last = v.payouts.find((p) => p.status === 'paid' || p.status === 'in_transit');
  const next = v.coming[0];
  const { available, pending } = v.held;
  const tiles = `<ul class="stats money4">
${next && available != null ? tile(`≈\u00a0${m(next.total)}`, `Próximo ingreso, ${esc(date(next.at, 'es', false))}. ${next.held ? `Ya son seguros ${esc(m(next.held))}` : 'Todavía por cobrar'}`) : tile('—', 'Próximo ingreso')}
${tile(last ? m(last.amount) : '—', last ? `Último ingreso, ${esc(date(last.at, 'es', madrid(last.at).y !== v.year.y))}` : 'Todavía no hay ingresos')}
${tile(m(v.year.total), `Ingresado en el banco en ${v.year.y}`)}
${tile(available == null ? '—' : signed(cents(available + pending)), available == null ? 'En Stripe ahora' : `En Stripe ahora${pending ? `; ${esc(m(pending))} aún no se pueden enviar` : ''}`)}</ul>`;
  const failed = v.payouts[0]?.status === 'failed' ? v.payouts[0] : null;
  const keep = v.rule.keep;
  return `${head(v, 'b', o)}
<p class="sub">Stripe envía a la cuenta de la asociación, el <b>${esc(listed(v.rule.days))}</b> de cada mes, lo cobrado con tarjeta y domiciliación. Aquí queda apuntado solo: no hay que marcar nada.</p>
${failed ? `<div class="toast err" role="alert">${icon('alert')}<span>El último ingreso, de ${esc(m(failed.amount))}, no ha llegado al banco. Avisa a info@: hay que revisar la cuenta en Stripe.</span></div>` : ''}${tiles}
${group('d-chart', 'cash', 'chart', 'Mes a mes', 'Elige qué ver, y pulsa un mes para abrirlo.', `<div class="chart">${charts(v, st)}</div>
<div class="month" id="mes" aria-live="polite">${v.months.map((x) => pane(st, 'mes', x.month, monthCard(x, v))).join('')}</div>
<details class="insd wide"><summary>Todos los meses en una tabla</summary>${monthsTable(v)}</details>`)}
<div class="insgrid">
${group('d-next', 'age', 'bank', 'Próximos ingresos', 'Aproximados, si nadie entra ni sale.', `<ul class="tasks">${v.coming.slice(0, 6).map((c) => comingRow(c, keep)).join('')}</ul>
<p class="foot">Un ingreso lleva solo lo que ya está libre ese día: una tarjeta tarda unos 3 días laborables y una domiciliación, 6 o más. Por eso las domiciliaciones del día 5 van en el ingreso siguiente al del 10.${keep ? ` En Stripe se quedan siempre ${esc(m(keep))}.` : ''}${v.rule.known || !o.sup ? '' : ' (La clave de Stripe del panel no puede leer los días de envío ni el mínimo: se suponen el día 10 y 10 €. Se arregla con el permiso <b>Balance settings</b>, en Read.)'}</p>`)}
<div>${group('d-out', 'sc', 'bank', 'Ingresos hechos', 'Pueden tardar unos días en verse en la cuenta.', v.payouts.length ? `<ul class="tasks">${v.payouts.slice(0, 24).map(payoutRow).join('')}</ul>` : '<p class="none pad">Todavía no hay ninguno.</p>')}
${v.checks.length ? group('d-ok', 'keikogi', 'check', '¿Cuadra con Stripe?', 'Se comprueba cada vez que abres esta página.', `<ul class="tasks">${v.checks.map(checkRow).join('')}</ul>`) : ''}</div></div>
<p class="help">${icon('info')}<span>El mes de un cobro es el día en que se paga; al banco llega después. El efectivo no va en esos ingresos. ${o.transition ? 'La previsión no cuenta a quien todavía no se ha pasado al sistema nuevo.' : 'La previsión no cuenta altas ni bajas futuras.'}</span></p>`;
}

// ---------------------------------------------------------------------------
// Comisiones
// ---------------------------------------------------------------------------
const FEE_NAME: Record<FeeKind, string> = {
  card: 'Tarjeta', sepa: 'Domiciliación', billing: 'Gestión de las cuotas', terminal: 'Tarjeta en persona', other: 'Otras formas de pago',
  problem: 'Devoluciones y reclamaciones', payout: 'Envíos al banco', rest: 'Otras'
};
const pct = (n: number) => `${(Math.round(n * 1000) / 10).toFixed(1)}`.replace('.', ',') + '\u00a0%';
const yearOf = (ms: number) => String(madrid(ms).y);

export function feesPage(v: Overview, o: Opts, q = new URLSearchParams()): string {
  const years = [...new Set([yearOf(Date.parse(`${v.now}-15`)), ...v.tx.map((t) => yearOf(t.at))])].sort().reverse();
  const st: State = { per: pick(q, 'per', ['todo', ...years], 'todo'), tipo: pick(q, 'tipo', ['todas', 'tarjeta', 'domiciliacion', 'gestion'], 'todas') };
  const inside = (per: string) => v.tx.filter((t) => per === 'todo' || yearOf(t.at) === per);
  const paneOf = (per: string) => {
    const list = inside(per), f = feesOf(list), total = feeTotal(f), got = sums(list).charged;
    // Always there, even at nothing: the ones that are charged now, and the
    // payout, so that "it costs nothing" is said and not left to be guessed.
    const kinds = FEE_KINDS.filter((k) => f[k].fee || f[k].n || ['card', 'sepa', 'billing', 'payout'].includes(k));
    const months = [...new Set(list.map((t) => monthOf(t.at)))].sort().reverse();
    return `<ul class="stats money3">${tile(m(total), per === 'todo' ? 'Pagado en comisiones desde febrero de 2026' : `Pagado en comisiones en ${per}`)}${tile(got ? pct(total / got) : '—', `De lo cobrado por Stripe: ${esc(m(got))}`)}${tile(`≈\u00a0${m(cents(v.months.reduce((s, x) => s + (x.plan?.fees ?? 0), 0)))}`, `Previsto para los próximos ${AHEAD} meses`)}</ul>
${group(`f-kind-${per}`, 'money', 'money', 'Por qué se ha pagado', 'Lo descontado de verdad, según Stripe.', table('Comisiones por concepto', ['Concepto', 'Veces', 'Sobre', 'Comisión', 'Sale a'], kinds.map((k) => [FEE_NAME[k], String(f[k].n), f[k].base ? m(f[k].base) : '—', m(f[k].fee), f[k].base ? pct(f[k].fee / f[k].base) : '—']), ['Total', '', m(got), m(total), got ? pct(total / got) : '—']))}
${months.length ? group(`f-mon-${per}`, 'sc', 'list', 'Cada mes, en cifras', 'Cobrado y descontado, el día de cada cobro.', table('Comisiones por mes', ['Mes', 'Cobrado', 'Tarjeta', 'Domiciliación', 'Gestión', 'Otras', 'Total'], months.map((x) => {
    const l = list.filter((t) => monthOf(t.at) === x), g = feesOf(l);
    return [cap(full(x)), m(sums(l).charged), m(g.card.fee), m(g.sepa.fee), m(g.billing.fee), m(cents(g.terminal.fee + g.other.fee + g.problem.fee + g.payout.fee + g.rest.fee)), m(feeTotal(g))];
  }))) : ''}`;
  };
  const sample = [39, 99, 360].map((n) => {
    const by = (how: How) => cents(feeOf(how, n) + billingOf(how, n));
    return [m(n), m(by('card')), m(by('sepa')), m(cents(by('card') - by('sepa')))];
  });
  return `${head(v, 'f', o)}
<p class="sub">Lo que Stripe se queda por cobrar las cuotas. No hay que pagarlo aparte: lo descuenta antes de enviar el dinero al banco.</p>
${group('f-chart', 'cash', 'chart', 'Mes a mes', 'Elige un tipo de comisión. Pulsa un mes para ver de dónde sale.', `<div class="chart">${feeCharts(v, st)}</div>`)}
${chips(st, 'per', 'Periodo', [['todo', 'Todo'], ...years.map((y): [string, string] => [y, y])])}
<div>${['todo', ...years].map((p) => pane(st, 'per', p, paneOf(p))).join('')}</div>
<div class="insgrid">
${group('f-price', 'age', 'info', 'Qué cobra Stripe, y por qué', `Precios de Stripe en España, leídos el ${TARIFFS_READ}.`, `<ul class="tasks">${TARIFFS.map((t) => `<li class="task mon"><div class="tx"><b>${esc(t.what)}</b><span>${esc(t.note)}</span>${t.now ? '' : '<ul class="chips"><li class="chip wait">Solo si pasa</li></ul>'}</div><b class="amt">${esc(t.price)}</b></li>`).join('')}</ul>`)}
<div>${group('f-same', 'keikogi', 'money', 'La misma cuota, según cómo se paga', 'Comisión total de cada cobro, con la gestión.', `${table('Comisión según la forma de pago', ['Cuota', 'Tarjeta', 'Domiciliación', 'Diferencia'], sample)}<p class="foot">La domiciliación sale más barata, y más cuanto mayor es la cuota. A cambio, tarda más en llegar al banco. En efectivo no hay comisión de cobro.</p>`)}
<p class="help">${icon('info')}<span>Hasta ahora ningún descuento lleva IVA añadido. Falta por ver si Stripe cuenta también el efectivo en la gestión de las cuotas (el 0,7 %): no lo dice en sus páginas, y se sabrá con los primeros cobros de enero. Si lo hace, saldrá aquí solo.</span></p></div></div>`;
}

// ---------------------------------------------------------------------------
// Movimientos
// ---------------------------------------------------------------------------
export type Who = Map<string, { id: string; name: string }>;
const SHOW: [string, string, Kind | null][] = [['todo', 'Todo', null], ['cobros', 'Cobros', 'charge'], ['devoluciones', 'Devoluciones', 'return'], ['comisiones', 'Comisiones aparte', 'fee'], ['envios', 'Envíos al banco', 'payout']];
const WAY: [string, string, How | null][] = [['todas', 'Cualquiera', null], ['tarjeta', 'Tarjeta', 'card'], ['domiciliacion', 'Domiciliación', 'sepa'], ['efectivo', 'Efectivo', 'cash'], ['otras', 'Otras', 'other']];
const WAYS: Record<How, string> = { card: 'Tarjeta', sepa: 'Domiciliación', cash: 'Efectivo', other: 'Otra forma de pago' };
const LIMIT = 300;

export function movesPage(v: Overview, o: Opts, who: Who, q = new URLSearchParams()): string {
  const cash = v.cash.map((c, i): Tx => ({ id: `cash${i}`, at: c.at, type: c.amount < 0 ? 'refund' : 'charge', cat: '', amount: c.amount, fee: 0, net: c.amount, ready: c.at, pending: false,
    how: 'cash', customer: c.customer ?? null, name: '', text: '' }));
  const every = [...v.tx, ...cash].sort((a, b) => b.at - a.at);
  const months = [...new Set([v.now, ...every.map((t) => monthOf(t.at))])].sort().reverse();
  const st: State = { mes: pick(q, 'mes', ['todo', ...months], v.now), tipo: pick(q, 'tipo', SHOW.map((x) => x[0]), 'todo'), medio: pick(q, 'medio', WAY.map((x) => x[0]), 'todas') };
  const kind = SHOW.find((x) => x[0] === st.tipo)![2], way = WAY.find((x) => x[0] === st.medio)![2];
  const list = every.filter((t) => (st.mes === 'todo' || monthOf(t.at) === st.mes) && (!kind || kindOf(t) === kind) && (!way || t.how === way));
  const paidIn = new Map(v.payouts.flatMap((p) => p.tx.map((id) => [id, p] as const)));
  const s = sums(list), money = list.filter((t) => kindOf(t) !== 'payout'), net = cents(money.reduce((x, t) => x + t.net, 0));
  const out = cents(-list.filter((t) => kindOf(t) === 'payout').reduce((x, t) => x + t.amount, 0));
  const line = (t: Tx) => {
    const k = kindOf(t), f = t.customer ? who.get(t.customer) : undefined, p = paidIn.get(t.id);
    const title = f ? `<a href="/panel/miembros?id=${esc(f.id)}">${esc(f.name)}</a>`
      : esc(k === 'payout' ? 'Envío al banco' : k === 'fee' ? FEE_NAME[feeKind(t)] : t.name || (k === 'return' ? 'Devolución' : k === 'hold' ? 'Mínimo que se queda en Stripe' : 'Cobro'));
    const text = [date(t.at, 'es', st.mes === 'todo'), k === 'return' ? 'devuelto' : k === 'charge' && t.how ? WAYS[t.how].toLowerCase() : k === 'fee' ? 'comisión de Stripe' : '',
      k === 'charge' && t.how !== 'cash' ? `comisión ${m(feeIn(t))}, quedan ${m(t.net)}` : '',
      p ? `en el ingreso del ${date(p.at, 'es', false)}` : t.pending ? `se puede enviar desde el ${date(t.ready, 'es', false)}` : ''].filter(Boolean).join(' · ');
    return `<li class="task mon"><div class="tx"><b>${title}</b><span>${esc(text)}</span></div><b class="amt">${esc(signed(t.amount))}</b></li>`;
  };
  const select = (id: string, label: string, list: [string, string][]) => `<label for="mv-${id}">${label}<select class="tin" id="mv-${id}" name="${id}">${list.map(([x, text]) => `<option value="${x}"${st[id] === x ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
  return `${head(v, 't', o)}
<p class="sub">Cada cobro, devolución, comisión y envío al banco, como está en Stripe, más el efectivo apuntado en el panel.</p>
<form class="pickers" method="get" action="/panel/dinero/movimientos" data-auto>${select('mes', 'Mes', [['todo', 'Todos'], ...months.map((x): [string, string] => [x, cap(full(x))])])}${select('tipo', 'Qué', SHOW.map((x) => [x[0], x[1]]))}${select('medio', 'Forma de pago', WAY.map((x) => [x[0], x[1]]))}<button class="btn" type="submit">Ver</button></form>
<ul class="stats money4">${tile(m(s.charged), s.count === 1 ? '1 cobro' : `${s.count} cobros`)}${tile(minus(-s.returned), 'Devuelto')}${tile(minus(s.fees), 'Comisiones')}${tile(signed(net), out ? `Queda; enviado al banco: ${esc(m(out))}` : 'Queda')}</ul>
${group('mv', 'cash', 'list', st.mes === 'todo' ? 'Todos los movimientos' : cap(full(st.mes)), `${list.length === 1 ? '1 movimiento' : `${list.length} movimientos`}${list.length > LIMIT ? `; aquí, los ${LIMIT} últimos` : ''}`,
    list.length ? `<ul class="tasks">${list.slice(0, LIMIT).map(line).join('')}</ul>` : '<p class="none pad">Nada con esos filtros.</p>')}`;
}
