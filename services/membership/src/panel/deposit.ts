// "Ingresar efectivo" in Pendiente: the cash received, from whom, and the one
// button to press once it is in the bank. When it shows is decided in
// src/deposit.ts; nothing here moves money.
import { date, esc, money } from '../data.ts';
import type { Deposit, View } from '../deposit.ts';
import { ago, type Family } from './model.ts';
import type { Session } from './auth.ts';
import { icon, whoBy } from './views.ts';

const m = (n: number) => money(n, 'es');
const short = (ms: number) => date(ms, 'es', false);
export type Who = (customer: string | null) => Pick<Family, 'name' | 'holder' | 'id'> | null;

const form = (user: Session, fields: Record<string, string>, button: string) => `<form method="post" action="/panel/efectivo"><input type="hidden" name="csrf" value="${esc(user.csrf)}">${
  Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}${button}</form>`;

export function depositGroup(user: Session, v: View | null, who: Who): string {
  if (!v?.box.open) return '';
  const b = v.box, n = b.items.filter((x) => x.amount > 0).length;
  const lines = b.items.map((x) => `<dt>${esc(who(x.customer)?.name ?? 'Sin nombre')}, ${esc(short(x.at))}${x.amount < 0 ? ', devuelto' : ''}</dt><dd>${x.amount < 0 ? '−' : ''}${esc(m(Math.abs(x.amount)))}</dd>`).join('');
  const rest = v.due.length ? `<span>Todavía no han pagado: ${esc(v.due.map((d) => `${d.name}, ${m(d.amount)}`).join('; '))}. Lo que llegue después va en el ingreso del mes que viene.</span>` : '';
  return `<section class="group" aria-labelledby="g-bank"><div class="gh"><span class="ic cash">${icon('bank')}</span>
<div><h2 id="g-bank">Ingresar efectivo</h2><p>Lleva al banco el dinero de las cuotas en efectivo, a la cuenta de la asociación, y pulsa Ingresado.</p></div><span class="cnt" aria-label="1 por hacer">1</span></div>
<ul class="tasks"><li class="task ins"><span class="av" aria-hidden="true">€</span>
<div class="tx"><b>${esc(m(b.total))}</b><span>${n === 1 ? 'Un pago recibido' : `${n} pagos recibidos`}</span>${rest}
<details class="insd" open><summary>De quién es</summary><dl class="kv inssum">${lines}<dt class="tot">A ingresar</dt><dd class="tot">${esc(m(b.total))}</dd></dl></details></div>
<div class="btns">${form(user, { do: 'banked', amount: b.total.toFixed(2) }, `<button class="btn" type="submit">${icon('check')}Ingresado<span class="sr"> ${esc(m(b.total))} en el banco</span></button>`)}</div></li></ul></section>`;
}

const FLASH: Record<string, [boolean, string]> = {
  banked: [false, 'Ingreso apuntado.'],
  unbanked: [false, 'Deshecho: el ingreso vuelve a estar pendiente.'],
  changed: [true, 'No se ha apuntado: el importe ha cambiado desde que abriste la página. Revisa el nuevo.'],
  gone: [true, 'Ese ingreso ya no está en la lista: alguien lo ha apuntado o deshecho.'],
  bad: [true, 'No se ha podido hacer. Vuelve a probar en un momento.']
};
export function depositToast(user: Session, said: string | null, list: Deposit[]): string {
  const f = FLASH[said ?? ''];
  if (!f) return '';
  if (f[0]) return `<div class="toast err" role="alert">${icon('alert')}<span>${esc(f[1])}</span></div>`;
  const last = said === 'banked' ? list[0] : null;
  return `<div class="toast" role="status">${icon('check')}<span>${esc(last ? `Ingreso de ${m(last.amount)} apuntado.` : f[1])}</span>${last ? form(user, { do: 'undo', id: last.id }, '<button type="submit">Deshacer</button>') : ''}</div>`;
}

// Its line in "Hecho hace poco", with Deshacer.
export const depositRow = (user: Session, d: Deposit, names: Map<string, string>, now: number) => `<li class="task"><span class="av" aria-hidden="true">€</span>
<div class="tx"><b>Efectivo ingresado: ${esc(m(d.amount))}</b><span>${esc(`${ago(d.at, now)} · ${whoBy(names, d.by)}`)}</span></div>
<div class="btns">${form(user, { do: 'undo', id: d.id }, `<button class="btn alt" type="submit">${icon('undo')}Deshacer<span class="sr"> el ingreso de ${esc(m(d.amount))}</span></button>`)}</div></li>`;
