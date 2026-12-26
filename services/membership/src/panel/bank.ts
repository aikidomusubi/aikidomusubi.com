// The panel's Dinero page: what Stripe sends to the bank on the 10th, what is
// collected each month, and what is expected. The arithmetic is in src/bank.ts.
// Nothing on it is pressed: it is Stripe's own record, read when it is opened.
import { date, esc, madrid, money } from '../data.ts';
import { AHEAD, BANK_DAY, type Money, type Month, type Overview, type Payout } from '../bank.ts';
import { icon } from './views.ts';

const m = (n: number) => money(n, 'es');
const NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const name = (month: string) => NAMES[Number(month.slice(5)) - 1];
const full = (month: string) => `${name(month)} de ${month.slice(0, 4)}`;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const minus = (n: number) => (n ? `−${m(n)}` : m(0));

// The two pages under Dinero. Instructores is there only when somebody is an
// instructor's own student.
export function subnav(on: 'b' | 'i', instructors: boolean): string {
  if (!instructors) return '';
  const a = (href: string, label: string, cur: boolean) => `<li><a href="${href}"${cur ? ' aria-current="page"' : ''}>${label}</a></li>`;
  return `<nav aria-label="Dinero"><ul class="filters">${a('/panel/dinero', 'Banco', on === 'b')}${a('/panel/instructores', 'Instructores', on === 'i')}</ul></nav>`;
}

// What the Stripe key is not allowed to read. The maintainer gets the steps;
// the treasurer, whom to tell.
export function missingBox(list: string[], sup: boolean): string {
  if (!list.length) return '';
  const what = list.map((x) => `<b>${esc(x)}</b>`).join(', ');
  const LOST: Record<string, string> = { Payouts: 'los ingresos en el banco', Balance: 'el saldo y las comisiones', Disputes: 'las domiciliaciones que el banco devuelve' };
  return `<div class="toast err" role="status">${icon('alert')}<span>${sup
    ? `A la clave de Stripe del panel le falta permiso para leer: ${what}. En Stripe, Developers → API keys → <b>Worker (live)</b> → Edit, ponlo en <b>Read</b> y guarda. No hay que cambiar nada más. Hasta entonces no se ven ${list.map((x) => LOST[x] ?? x).join(', ')}.`
    : `Faltan datos: el panel no puede leer ${list.map((x) => LOST[x] ?? x).join(', ')}. Avisa a info@.`}</span></div>`;
}

// ---------------------------------------------------------------------------
// The chart: a column a month. Built of boxes, not SVG, so that its words keep
// their size on a phone. The list under it says every number in it.
// ---------------------------------------------------------------------------
const STEPS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
function scale(top: number): { max: number; step: number } {
  const step = STEPS.find((s) => top / s <= 4) ?? Math.ceil(top / 40000) * 10000;
  return { step, max: Math.max(step, Math.ceil(top / step) * step) };
}
const income = (x: Money | null) => (x ? x.bank + x.cash : 0);

function chart(v: Overview): string {
  const tops = v.months.map((x) => income(x.real) + income(x.plan));
  const { max, step } = scale(Math.max(...tops, 1));
  const ticks: number[] = [];
  for (let t = 0; t <= max; t += step) ticks.push(t);
  const h = (n: number) => `${Math.round((n / max) * 10000) / 100}%`;
  const at = v.months.findIndex((x) => x.month === v.now);
  const peak = tops.indexOf(Math.max(...tops));
  const cols = v.months.map((x, i) => {
    const parts: [string, string, number][] = [['p', 'previsto', income(x.plan)], ['c', 'en efectivo', x.real?.cash ?? 0], ['b', 'tarjeta y domiciliación', x.real?.bank ?? 0]];
    const some = parts.filter((p) => p[2] > 0);
    const tip = `${cap(full(x.month))}: ${some.length ? some.map((p) => `${m(p[2])} ${p[1]}`).reverse().join(', ') : 'nada'}`;
    const tag = tops[i] > 0 && (i === at || (i === peak && Math.abs(i - at) > 1)) ? `<i>${esc(m(Math.round(tops[i])))}</i>` : '';
    return `<div class="col${i === at ? ' now' : ''}" title="${esc(tip)}"><div class="bars">${tag}${some.map((p) => `<span class="${p[0]}" style="height:${h(p[2])}"></span>`).join('')}</div><small>${name(x.month)[0]}<span>${name(x.month).slice(1, 3)}</span></small></div>`;
  }).join('');
  const past = v.months.filter((x) => x.real);
  const label = `Cuotas de cada mes. Cobrado: ${past.map((x) => `${name(x.month)}, ${m(income(x.real))}`).join('; ')}. Previsto: ${v.months.filter((x) => x.plan).map((x) => `${name(x.month)}, ${m(income(x.plan))}`).join('; ')}.`;
  return `<div class="chart"><ul class="legend" aria-hidden="true"><li class="b">Tarjeta y domiciliación</li><li class="c">Efectivo</li><li class="p">Previsto</li></ul>
<div class="plot" role="img" aria-label="${esc(label)}"><div class="axis" aria-hidden="true">${ticks.map((t) => `<span style="bottom:${h(t)}"><b>${t}</b></span>`).join('')}</div>
<div class="cols12" aria-hidden="true">${cols}</div></div></div>`;
}

// ---------------------------------------------------------------------------
const row = (dt: string, dd: string, cls = '') => `<dt${cls}>${esc(dt)}</dt><dd${cls}>${esc(dd)}</dd>`;
const TOT = ' class="tot"';
function breakdown(x: Money, plan: boolean, rate: number | null): string {
  return `<dl class="kv inssum">${row('Tarjeta y domiciliación', m(x.bank))}${row('Efectivo', m(x.cash))}
${x.returned ? row('Devuelto', minus(-x.returned)) : ''}${plan && rate == null ? '' : row(plan ? 'Comisiones de Stripe (aprox.)' : 'Comisiones de Stripe', minus(x.fees))}
${x.ins ? row(plan ? 'A instructores (aprox.)' : 'Pagado a instructores', minus(x.ins)) : ''}${row('Queda para el dojo', m(x.left), TOT)}</dl>`;
}

function monthRow(x: Month, v: Overview): string {
  const now = x.month === v.now;
  const main = x.real ?? x.plan!;
  const text = now ? `de momento${income(x.plan) ? ` · faltan por cobrar ${m(income(x.plan))}` : ''}`
    : !x.real ? '' : (x.payout ? `ingresado en el banco: ${m(x.payout)}` : 'sin ingreso en el banco');
  return `<li class="task mon"><div class="tx"><b>${esc(cap(full(x.month)))}</b>${text ? `<span>${esc(text)}</span>` : ''}
<details class="insd"><summary>Desglose<span class="sr"> de ${esc(full(x.month))}</span></summary>${breakdown(main, !x.real, v.rate)}
${now && income(x.plan) ? `<p class="mini">Lo que falta de este mes</p>${breakdown(x.plan!, true, v.rate)}` : ''}</details></div>
<b class="amt${main.left ? '' : ' zero'}">${esc(m(main.left))}<span class="sr"> para el dojo</span></b></li>`;
}

const STATE: Record<string, [string, string]> = {
  paid: ['ok', 'Enviado'], in_transit: ['info', 'En camino'], pending: ['wait', 'Preparándose'], failed: ['bad', 'No ha llegado'], canceled: ['wait', 'Anulado']
};
function payoutRow(p: Payout): string {
  const [cls, label] = STATE[p.status] ?? ['wait', p.status];
  const s = p.sums;
  const inside = s && (s.count || s.returned || s.fees || s.other) ? `<details class="insd"><summary>Qué incluye<span class="sr"> el ingreso del ${esc(date(p.at, 'es'))}</span></summary>
<dl class="kv inssum">${row(s.count === 1 ? '1 cobro' : `${s.count} cobros`, m(s.charged))}${s.returned ? row('Devuelto', minus(-s.returned)) : ''}${s.other ? row('Otros movimientos', m(s.other)) : ''}${row('Comisiones de Stripe', minus(s.fees))}${row('Ingresado', m(p.amount), TOT)}</dl></details>` : '';
  return `<li class="task mon"><div class="tx"><b>${esc(date(p.at, 'es'))}</b><ul class="chips"><li class="chip ${cls}">${esc(label)}</li></ul>${inside}</div><b class="amt">${esc(m(p.amount))}</b></li>`;
}

export function bankPage(v: Overview, sup: boolean, instructors: boolean, transition: boolean): string {
  const last = v.payouts.find((p) => p.status === 'paid' || p.status === 'in_transit');
  const nextMonth = v.months.find((x) => x.month > v.now)!;
  const n = v.next;
  const day = date(n.at, 'es', false);
  const tile = (big: string, small: string) => `<li class="stat"><b>${esc(big)}</b><span>${small}</span></li>`;
  const sure = n.sure == null ? '—' : m(Math.max(0, n.sure));
  const tiles = `<ul class="stats money4">
${tile(sure, `Seguro para el ${esc(day)}${n.coming ? `, más lo que llegue a tiempo de los ${esc(m(n.coming))} que se cobran antes` : ''}`)}
${tile(last ? m(last.amount) : '—', last ? `Último ingreso, ${esc(date(last.at, 'es', madrid(last.at).y !== v.year.y))}` : 'Todavía no hay ingresos')}
${tile(m(v.year.total), `Ingresado en el banco en ${v.year.y}`)}
${tile(m(income(nextMonth.plan)), `Cuotas previstas en ${esc(name(nextMonth.month))}`)}</ul>`;
  // A month with nothing in it says nothing: only this one is shown empty.
  const done = v.months.filter((x) => x.real && (x.month === v.now || x.payout || Object.values(x.real).some(Boolean))).reverse();
  const plan = v.months.filter((x) => !x.real);
  const failed = v.payouts.find((p) => p.status === 'failed');
  return `<h1 class="hello">Dinero</h1>${subnav('b', instructors)}
<p class="sub">Stripe envía a la cuenta de la asociación, el <b>día ${BANK_DAY}</b> de cada mes, lo cobrado con tarjeta y domiciliación. Aquí queda apuntado solo: no hay que marcar nada.</p>
${missingBox(v.missing, sup)}${failed && failed === v.payouts[0] ? `<div class="toast err" role="alert">${icon('alert')}<span>El último ingreso, de ${esc(m(failed.amount))}, no ha llegado al banco. Avisa a info@: hay que revisar la cuenta en Stripe.</span></div>` : ''}${tiles}
<section class="group" aria-labelledby="d-chart"><div class="gh"><span class="ic cash">${icon('chart')}</span><div><h2 id="d-chart">Cuotas, mes a mes</h2><p>Lo cobrado y lo que falta por cobrar con las cuotas que hay hoy.</p></div></div>${chart(v)}</section>
<div class="insgrid">
<section class="group" aria-labelledby="d-done"><div class="gh"><span class="ic keikogi">${icon('money')}</span><div><h2 id="d-done">Cobrado</h2><p>Lo que queda para el dojo cada mes, con el efectivo.</p></div></div><ul class="tasks">${done.map((x) => monthRow(x, v)).join('')}</ul></section>
<div><section class="group" aria-labelledby="d-out"><div class="gh"><span class="ic sc">${icon('bank')}</span><div><h2 id="d-out">Ingresos en el banco</h2><p>Pueden tardar unos días en verse en la cuenta.</p></div></div>
${v.payouts.length ? `<ul class="tasks">${v.payouts.slice(0, 24).map(payoutRow).join('')}</ul>` : '<p class="none pad">Todavía no hay ninguno.</p>'}</section>
<section class="group" aria-labelledby="d-plan"><div class="gh"><span class="ic age">${icon('money')}</span><div><h2 id="d-plan">Previsión</h2><p>Los próximos ${AHEAD} meses, si nadie entra ni sale.</p></div></div><ul class="tasks">${plan.map((x) => monthRow(x, v)).join('')}</ul></section></div></div>
<p class="help">${icon('info')}<span>El mes de un cobro es el día en que se paga; al banco llega en el ingreso del día ${BANK_DAY} siguiente. Una domiciliación del día 5 puede tardar más y llegar en el del otro mes. El efectivo no va en esos ingresos. ${transition ? 'La previsión no cuenta a quien todavía no se ha pasado al sistema nuevo.' : 'La previsión no cuenta altas ni bajas futuras.'}${v.rate == null ? ' Las comisiones se calcularán cuando haya cobros suficientes.' : ''}</span></p>`;
}
