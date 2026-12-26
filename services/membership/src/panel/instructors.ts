// The panel's Instructores page and its reminder in Pendiente: whose student
// is whom, what has come in from them, and what to pay each instructor on the
// 15th. The arithmetic is in src/instructors.ts; nothing here moves money: the
// treasurer makes the transfer at the bank and presses Pago enviado.
import { date, esc, money } from '../data.ts';
import { PAY_DAY, SHARE, START, shift, why, type Pupil, type Statement, type View } from '../instructors.ts';
import { isCurrent, UNIT } from './model.ts';
import { isSuper, type Session } from './auth.ts';
import { icon, initials, whoBy } from './views.ts';
import { missingBox, subnav } from './bank.ts';

const m = (n: number) => money(n, 'es');
const pct = (n: number) => `${Math.round(n * 1000) / 10}`.replace('.', ',') + '\u00a0%';
const at = (month: string, day: number) => Date.parse(`${month}-${String(day).padStart(2, '0')}T12:00:00Z`);
const payday = (month: string) => date(at(month, PAY_DAY), 'es', false);
const isoText = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? date(Date.parse(`${iso.slice(0, 10)}T12:00:00Z`), 'es') : iso);
// The dates a payment covers. The first one has no beginning: it takes
// everything since the new system opened.
const span = (month: string) => month === START
  ? `lo recibido hasta el ${date(at(month, PAY_DAY - 1), 'es', false)}`
  : `lo recibido del ${date(at(shift(month, -1), PAY_DAY), 'es', false)} al ${date(at(month, PAY_DAY - 1), 'es', false)}`;
const pupils = (n: number) => `${n} ${n === 1 ? 'alumno' : 'alumnos'}`;

function btn(user: Session, act: 'paid' | 'undo', s: Statement, back: 'p' | 'i', label: string, cls: string, ic: string, sr: string) {
  return `<form method="post" action="/panel/instructores"><input type="hidden" name="csrf" value="${esc(user.csrf)}">
<input type="hidden" name="do" value="${act}"><input type="hidden" name="month" value="${esc(s.month)}"><input type="hidden" name="who" value="${esc(s.who)}">
<input type="hidden" name="amount" value="${s.amount.toFixed(2)}"><input type="hidden" name="back" value="${back}">
<button class="btn ${cls}" type="submit">${icon(ic)}${esc(label)}<span class="sr"> ${esc(sr)}</span></button></form>`;
}

// How an amount is reached, one student a line.
function sums(s: Statement): string {
  return `<dl class="kv inssum">${s.lines.map((l) => `<dt>${esc(l.name)}</dt><dd>${esc(m(l.got))}</dd>`).join('')}
<dt class="tot">Recibido</dt><dd class="tot">${esc(m(s.got))}</dd><dt>${esc(pct(s.share))}</dt><dd>${esc(m(s.amount - s.carry))}</dd>
${s.carry ? `<dt>Devoluciones del mes anterior</dt><dd>${esc(m(s.carry))}</dd><dt>A pagar</dt><dd>${esc(m(s.amount))}</dd>` : ''}</dl>`;
}

// Pago enviado, always in its place on the page: it can be pressed from the 15th,
// when there is something to pay, and rests again until the next one once it
// has been (Juanma, 26 December 2026).
function payBox(user: Session, v: View, who: string, k: number): string {
  const due = v.due.filter((s) => s.who === who);
  if (due.length) return due.map((s) => `<div class="paybox on"><p><b>Pago del ${esc(payday(s.month))}: ${esc(m(s.amount))}</b>Haz la transferencia desde el banco y pulsa el botón.</p>
<div class="btns">${btn(user, 'paid', s, 'i', 'Pago enviado', '', 'check', `a ${s.who}, ${m(s.amount)}`)}</div></div>`).join('');
  const last = v.paid.find((s) => s.who === who);
  // The month before the one being counted has closed, and nothing is due.
  const said = last && last.month === shift(v.next, -1) ? `El del ${payday(last.month)} ya está enviado: ${m(last.amount)}. ` : '';
  return `<div class="paybox"><p id="pb-${k}">${esc(`${said}Se podrá pulsar el ${payday(v.next)}, si hay algo que pagar.`)}</p>
<div class="btns"><button class="btn" type="button" disabled aria-describedby="pb-${k}">${icon('check')}Pago enviado<span class="sr"> a ${esc(who)}</span></button></div></div>`;
}

// The reminder: one line an instructor, with the exact amount.
export function dueGroup(user: Session, due: Statement[], back: 'p' | 'i'): string {
  if (!due.length) return '';
  const rows = due.map((s) => `<li class="task ins"><span class="av" aria-hidden="true">${esc(initials(s.who))}</span>
<div class="tx"><b>${esc(s.who)}: ${esc(m(s.amount))}</b><span>${esc(`Pago del ${payday(s.month)} · ${pct(s.share)} de ${m(s.got)}, ${span(s.month)}${s.carry ? ' · menos devoluciones del mes anterior' : ''}`)}</span>
<details class="insd"><summary>De qué alumnos<span class="sr"> de ${esc(s.who)}</span></summary>${sums(s)}</details></div>
<div class="btns">${btn(user, 'paid', s, back, 'Pago enviado', '', 'check', `a ${s.who}, ${m(s.amount)}`)}</div></li>`).join('');
  return `<section class="group" aria-labelledby="g-ins"><div class="gh"><span class="ic cash">${icon('teach')}</span>
<div><h2 id="g-ins">Pagos a instructores</h2><p>Se les paga el día ${PAY_DAY}. Haz la transferencia desde el banco y pulsa Pago enviado.</p></div><span class="cnt" aria-label="${due.length} por hacer">${due.length}</span></div>
<ul class="tasks">${rows}</ul></section>`;
}

const FLASH: Record<string, [boolean, string]> = {
  paid: [false, 'Pago apuntado.'],
  unpaid: [false, 'Deshecho: el pago vuelve a estar pendiente.'],
  changed: [true, 'No se ha apuntado: el importe ha cambiado desde que abriste la página. Revisa el nuevo.'],
  gone: [true, 'Ese pago ya no está en la lista: alguien lo ha apuntado o deshecho.'],
  bad: [true, 'No se ha podido hacer. Vuelve a probar en un momento.']
};
// The message after Pago enviado, with its Deshacer.
export function insToast(user: Session, u: URL, v: View | null, back: 'p' | 'i'): string {
  const f = FLASH[u.searchParams.get('pago') ?? ''];
  if (!f) return '';
  if (f[0]) return `<div class="toast err" role="alert">${icon('alert')}<span>${esc(f[1])}</span></div>`;
  const s = u.searchParams.get('pago') === 'paid' ? v?.paid.find((x) => x.month === u.searchParams.get('m') && x.who === u.searchParams.get('w')) : null;
  const undo = s ? `<form method="post" action="/panel/instructores"><input type="hidden" name="csrf" value="${esc(user.csrf)}"><input type="hidden" name="do" value="undo">
<input type="hidden" name="month" value="${esc(s.month)}"><input type="hidden" name="who" value="${esc(s.who)}"><input type="hidden" name="back" value="${back}"><button type="submit">Deshacer</button></form>` : '';
  return `<div class="toast" role="status">${icon('check')}<span>${esc(s ? `Pago a ${s.who} apuntado: ${m(s.amount)}.` : f[1])}</span>${undo}</div>`;
}

function pupilRow(p: Pupil, next: Statement): string {
  const own = p.subs.find((s) => isCurrent(s.sub)) ?? p.subs[0];
  const person = own?.fam.people.find((x) => x.slot === own.slot);
  const got = next.lines.find((l) => l.id === p.id)?.got ?? 0;
  const fee = own && !own.fam.ended && person && Number.isFinite(person.amount) ? `${m(person.amount)} ${UNIT[own.fam.period]}` : '';
  const text = [fee, got ? '' : why(p, isoText)].filter(Boolean).join(' · ');
  const name = own ? `<a href="/panel/miembros?id=${esc(own.fam.id)}">${esc(p.name)}</a>` : esc(p.name);
  return `<li class="task"><span class="av" aria-hidden="true">${esc(initials(p.name))}</span>
<div class="tx"><b>${name}</b><span>${esc(text)}</span></div><b class="amt${got ? '' : ' zero'}">${esc(m(got))}</b></li>`;
}

export function instructorsPage(user: Session, v: View, u: URL, names: Map<string, string>, missing: string[] = []): string {
  const groups = v.groups.map((g, i) => {
    // Somebody who has left is listed only while money of theirs is counted.
    const shown = g.pupils.filter((p) => p.state !== 'baja' || g.next.lines.some((l) => l.id === p.id));
    return `<section class="group" aria-labelledby="ins-${i}"><div class="gh"><span class="ic keikogi">${icon('teach')}</span>
<div><h2 id="ins-${i}">${esc(g.who)}</h2><p>${pupils(shown.length)} · próximo pago el ${esc(payday(v.next))}</p></div></div>
${shown.length ? `<ul class="tasks">${shown.map((p) => pupilRow(p, g.next)).join('')}</ul>` : '<p class="none">Ningún alumno activo ahora mismo.</p>'}
<dl class="kv insfoot"><dt>Recibido hasta hoy</dt><dd>${esc(m(g.next.got))}</dd>
${g.next.carry ? `<dt>Devoluciones del mes anterior</dt><dd>${esc(m(g.next.carry))}</dd>` : ''}
<dt>Para ${esc(g.who.split(' ')[0])}, de momento (${esc(pct(g.next.share))})</dt><dd>${esc(m(Math.max(0, g.next.amount)))}</dd></dl>${payBox(user, v, g.who, i)}</section>`;
  }).join('');
  const done = v.paid.slice(0, 24).map((s) => `<li class="task ins"><span class="av" aria-hidden="true">${esc(initials(s.who))}</span>
<div class="tx"><b>${esc(s.who)}: ${esc(m(s.amount))}</b><span>${esc(`Pago del ${date(at(s.month, PAY_DAY), 'es')} · apuntado el ${date(s.at, 'es', false)} · ${whoBy(names, s.by)}`)}</span>
<details class="insd"><summary>De qué alumnos<span class="sr"> de ${esc(s.who)}, ${esc(payday(s.month))}</span></summary>${sums(s)}</details></div>
<div class="btns">${btn(user, 'undo', s, 'i', 'Deshacer', 'alt', 'undo', `el pago a ${s.who} del ${payday(s.month)}`)}</div></li>`).join('');
  return `${insToast(user, u, v, 'i')}<h1 class="hello">Instructores</h1>${subnav('i', true)}${missingBox(missing, isSuper(user))}
<p class="sub">Cada instructor recibe el <b>${esc(pct(SHARE))}</b> de lo que pagan sus propios alumnos. Se les paga el día ${PAY_DAY} de cada mes, por el dinero recibido del ${PAY_DAY} del mes anterior al ${PAY_DAY - 1}.</p>
${dueGroup(user, v.due.filter((s) => !v.groups.some((g) => g.who === s.who)), 'i')}<div class="insgrid">${groups}</div>
<p class="help">${icon('info')}<span>Quién es alumno de quién se decide en el Registro de socios, columna <b>alumno_de</b>, y llega aquí en unos minutos. Una cuota trimestral o anual cuenta entera el mes en que se cobra. Lo que llegue después del día ${PAY_DAY - 1} cuenta para el mes siguiente, y lo que se devuelve se descuenta.</span></p>
${done ? `<section class="group" aria-labelledby="ins-done"><div class="gh"><span class="ic sc">${icon('check')}</span><div><h2 id="ins-done">Pagos hechos</h2><p>Si te has equivocado, Deshacer lo devuelve a la lista.</p></div></div><ul class="tasks">${done}</ul></section>` : ''}`;
}
