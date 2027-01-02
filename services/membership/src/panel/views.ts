// The panel's pages, as approved in docs/mockups/panel-cuotas.html. Spanish
// only, plain words: it is read by a volunteer at the dojo, often on a phone.
//
// Every page works without JavaScript. Each button is a small form that posts
// and comes back to the same place with a message; the ones that change what
// a family pays go through a confirmation page first. /panel/app.js only adds
// filtering the member list as you type.
import type Stripe from 'stripe';
import { KNOT, LANG_LABEL, date, esc, madrid, money, venueName } from '../data.ts';
import { graceStart } from '../refund.ts';
import type { Debit } from '../debitfee.ts';
import { UNDO, WHOLE, type ActionKind, type LogEntry } from '../actions.ts';
import { CSS } from './style.ts';
import { PERIOD, RECENT_DAYS, UNIT, ago, doneMarks, feeLabel, short, type Family, type Mark, type Person, type Recent, type Task, type TaskKind, toDo } from './model.ts';
import { isSuper, type Session } from './auth.ts';
import { cashBy as cashByMs } from '../email/member.ts';

// ---------------------------------------------------------------------------
// Icons: simple strokes, drawn here so the panel loads nothing from elsewhere.
const PATHS: Record<string, string> = {
  paper: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>',
  keikogi: '<path d="M8.4 3.8L15.6 3.8L20.61 7.08C21.05 7.37 21.24 7.98 21.03 8.47L19.97 10.93C19.76 11.42 19.21 11.65 18.71 11.46L17 10.8L17 19.45C17 19.98 16.58 20.4 16.05 20.4L7.95 20.4C7.42 20.4 7 19.98 7 19.45L7 10.8L5.29 11.46C4.79 11.65 4.24 11.42 4.03 10.93L2.97 8.47C2.76 7.98 2.95 7.37 3.39 7.08Z"/><path d="M9.2 3.8L14.2 14"/><path d="M14.8 3.8L12 9.6"/><path d="M7 15L17 15"/>',
  sc: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18M7 15h4"/>',
  age: '<path d="M6 12.5h12a2 2 0 0 1 2 2V21H4v-6.5a2 2 0 0 1 2-2ZM4 16l2.7 1.6L9.3 16l2.7 1.6 2.7-1.6 2.7 1.6L20 16M7.5 12.5V9M12 12.5V9M16.5 12.5V9"/><path d="M7.5 3.6 8.8 5.6 7.5 7 6.2 5.6ZM12 3.6l1.3 2L12 7l-1.3-1.4ZM16.5 3.6l1.3 2-1.3 1.4-1.3-1.4Z" fill="currentColor" stroke="none"/>',
  chart: '<path d="M4 4v16h16M8 16v-5M12 16V7M16 16v-3"/>',
  bank: '<path d="M4 9l8-5 8 5zM5 20h14M7 12v5M12 12v5M17 12v5"/>',
  debit: '<path d="M4 7h11a5 5 0 0 1 0 10H8M8 3 4 7l4 4"/>',
  money: '<path d="M17 6a7 7 0 1 0 0 12M5 10h9M5 14h9"/>',
  check: '<path d="M4.8 12.6 9.6 17.4 19.2 7"/>',
  search: '<path d="M4.5 10.8a6.3 6.3 0 1 1 12.6 0a6.3 6.3 0 1 1 -12.6 0Z"/><path d="M15.6 15.6L20.2 20.2"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  people: '<path d="M5.5 8a3.1 3.1 0 1 1 6.2 0a3.1 3.1 0 1 1 -6.2 0Z"/><path d="M3.75 19.6C3.22 19.6 2.8 19.18 2.8 18.65L2.8 16.8C2.8 15.23 4.03 14 5.6 14L11.6 14C13.17 14 14.4 15.23 14.4 16.8L14.4 18.65C14.4 19.18 13.98 19.6 13.45 19.6Z"/><path d="M14.6 9.7a2.3 2.3 0 1 1 4.6 0a2.3 2.3 0 1 1 -4.6 0Z"/><path d="M17 14.8L19.1 14.8C20.28 14.8 21.2 15.72 21.2 16.9L21.2 19.6"/>',
  help: '<path d="M3.5 12a8.5 8.5 0 1 1 17 0a8.5 8.5 0 1 1 -17 0Z"/><path d="M9.4 9.8L9.4 8.6C9.4 7.93 9.93 7.4 10.6 7.4L12.8 7.4C13.81 7.4 14.6 8.19 14.6 9.2L14.6 9.68C14.6 10.42 14.03 11.09 13.3 11.2L13.19 11.22C12.52 11.32 12 11.93 12 12.6L12 13.8"/><path d="M12 16.6L12 16.9"/>',
  ext: '<path d="M8 16 17 7M9.5 7H17v7.5"/>',
  undo: '<path d="M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6"/>',
  door: '<path d="M5 21V4h10v17M15 12h.01M15 4l4 1v16"/>',
  info: '<path d="M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17ZM12 11v5.5M12 7.3v.4"/>',
  alert: '<path d="M12 4 21 19.5H3ZM12 10v4M12 16.7v.4"/>',
  left: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
  withdrawal: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  cash: '<path d="M3 9.54C3 7.84 4.34 6.5 6.04 6.5L17.96 6.5C19.66 6.5 21 7.84 21 9.54L21 14.46C21 16.16 19.66 17.5 17.96 17.5L6.04 17.5C4.34 17.5 3 16.16 3 14.46Z"/><path d="M9.4 12a2.6 2.6 0 1 1 5.2 0a2.6 2.6 0 1 1 -5.2 0Z"/><path d="M6 12L6.4 12"/><path d="M17.6 12L18 12"/>',
  swap: '<path d="M4 8.4L19.6 8.4"/><path d="M16 4.8L19.8 8.4L16 12"/><path d="M20 16L4.4 16"/><path d="M8 12.4L4.2 16L8 19.6"/>',
  mail: '<path d="M3 9.68C3 7.34 4.84 5.5 7.18 5.5L16.82 5.5C19.16 5.5 21 7.34 21 9.68L21 14.32C21 16.66 19.16 18.5 16.82 18.5L7.18 18.5C4.84 18.5 3 16.66 3 14.32Z"/><path d="M3.6 7.2L10.47 12.27C11.33 12.9 12.67 12.9 13.53 12.27L20.4 7.2"/>',
  teach: '<circle cx="8" cy="7" r="3"/><path d="M2.5 19c0-3 2.4-5.5 5.5-5.5 1.3 0 2.5.4 3.4 1.2"/><circle cx="17" cy="16" r="4.5"/><path d="M17 14.2v3.6"/>',
  sheet: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M4 15h16M10 3v18"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"/>',
  // The three views of Pendiente, on trial (31 December 2026).
  vplace: '<rect x="4" y="4" width="6.5" height="16" rx="1"/><rect x="13.5" y="4" width="6.5" height="16" rx="1"/>',
  vurgent: '<path d="M4 6h16M4 12h11M4 18h6"/>',
  vperson: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-3.8 3.6-6 7-6s6.2 2.2 7 6"/>'
};
// Round ends and corners, as in the app. The three view icons (v…) are the
// heavier ones that were approved.
export const icon = (n: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${n.startsWith('v') ? 2 : 1.75}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[n]}</svg>`;

const mark = () => `<span class="mark">${KNOT.replace('<svg ', '<svg aria-hidden="true" focusable="false" ')}</span>`;
const FAVICON = `data:image/svg+xml,${encodeURIComponent(KNOT)}`;

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

const m = (n: number) => money(n, 'es');

// ---------------------------------------------------------------------------
// The menu's numbers. Every signed-in page MUST be given them: the type says
// so, because the Transición page once drew the menu without them and its
// Miembros and Pendiente badges simply vanished (21 December 2026). `counts`
// is null only when Stripe could not be read, and then no badge is drawn
// rather than a wrong one.
export interface Nav {
  counts: { pending: number; members: number } | null;
  // The maintainer's badge: differences waiting on the Registro page.
  review: number;
  // The Transición tab shows only while there is a transition roster.
  transition: boolean;
  // Instructores, under Dinero, shows only while somebody is an instructor's
  // own student in the register (src/instructors.ts).
  instructors: boolean;
  // The register's address, for the maintainer's link to it.
  sheet: string | null;
}

interface ShellBase {
  title: string;
  tab: 'p' | 'm' | 'd' | 'h' | 't' | 'r' | null;
  test: boolean;
  body: string;
  script?: boolean;
}
export type Shell = ShellBase & ({ user: null } | { user: Session; nav: Nav });

export function shell(s: Shell): string {
  const nav = s.user ? s.nav : null;
  const nTabs = 4 + (nav?.transition ? 1 : 0) + (isSuper(s.user) ? 1 : 0);
  const tabs = nav ? `<nav class="nav" aria-label="Secciones" style="--tabs:${nTabs}">
${navLink('/panel/', 'Pendiente', 'list', s.tab === 'p', nav.counts?.pending)}
${navLink('/panel/miembros', 'Miembros', 'people', s.tab === 'm', nav.counts?.members)}
${navLink('/panel/dinero', 'Dinero', 'bank', s.tab === 'd')}
${nav.transition ? navLink('/panel/transicion', 'Transición', 'swap', s.tab === 't') : ''}
${isSuper(s.user) ? navLink('/panel/registro', 'Registro', 'sheet', s.tab === 'r', nav.review) : ''}
${navLink('/panel/ayuda', 'Ayuda', 'help', s.tab === 'h')}
</nav>` : '';
  const sheetLink = isSuper(s.user) && nav?.sheet
    ? `<a class="sheetlink" href="${esc(nav.sheet)}" target="_blank" rel="noopener noreferrer">${icon('sheet')}<span>Registro de socios</span><span class="sr"> (se abre en Google Sheets, en otra pestaña)</span></a>` : '';
  const who = s.user ? `${sheetLink}<span class="who"><span class="role">${isSuper(s.user) ? 'Superadmin' : 'Admin'}</span></span>
<form method="post" action="/panel/salir"><input type="hidden" name="csrf" value="${esc(s.user.csrf)}"><button class="out" type="submit">Salir</button></form>` : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#111314">
<title>${esc(s.title)} · Cuotas</title><link rel="icon" href="${FAVICON}">
<style>${CSS}</style></head><body>
<a class="skip" href="#main">Saltar al contenido</a>
<header class="top">${mark()}<a class="name" href="/panel/">Cuotas</a>${s.test ? '<span class="mode" title="Datos de prueba de Stripe: nada es real">Pruebas</span>' : ''}<span class="sp"></span>${who}</header>
${tabs}
<main id="main" tabindex="-1">${s.body}</main>
${s.script ? '<script src="/panel/app.js" defer></script>' : ''}
</body></html>`;
}

function navLink(href: string, label: string, ic: string, on: boolean, n?: number) {
  const badge = n ? ` <span class="n">${n}<span class="sr"> ${label === 'Pendiente' ? 'cosas' : label === 'Registro' ? 'por revisar' : 'personas'}</span></span>` : '';
  return `<a href="${href}"${on ? ' aria-current="page"' : ''}>${icon(ic)}${label}${badge}</a>`;
}

// ---------------------------------------------------------------------------
// Buttons. Every one is a form: a link that changed something would be
// followed by a browser's prefetch or an email scanner.
export interface Ctx { csrf: string; back: 'p' | 'm' }

export function actBtn(c: Ctx, a: ActionKind, sub: string, slot: number | null, label: string, cls = '', ic = 'check', sr = '') {
  return `<form method="post" action="/panel/accion">
<input type="hidden" name="csrf" value="${esc(c.csrf)}"><input type="hidden" name="a" value="${a}">
<input type="hidden" name="s" value="${esc(sub)}">${slot != null ? `<input type="hidden" name="n" value="${slot}">` : ''}
<input type="hidden" name="back" value="${c.back}">
<button class="btn ${cls}" type="submit">${ic ? icon(ic) : ''}${esc(label)}${sr ? `<span class="sr"> ${esc(sr)}</span>` : ''}</button></form>`;
}

export function askBtn(c: Ctx, a: ActionKind, sub: string, slot: number | null, label: string, cls = 'alt', ic = '', sr = '') {
  const q = new URLSearchParams({ a, s: sub, back: c.back });
  if (slot != null) q.set('n', String(slot));
  return `<a class="btn ${cls}" href="/panel/confirmar?${esc(q.toString())}">${ic ? icon(ic) : ''}${esc(label)}${sr ? `<span class="sr"> ${esc(sr)}</span>` : ''}</a>`;
}

const stripeLink = (href: string, label = 'Ver en Stripe', cls = 'alt') =>
  `<a class="btn ${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${icon('ext')}${esc(label)}<span class="sr"> (se abre en otra pestaña)</span></a>`;

// ---------------------------------------------------------------------------
// The message after a button, with Deshacer for the everyday marks. It goes
// with the page; the same undo stays in the person's file and, for two weeks,
// in Pendiente's "Hecho hace poco".
export interface Flash { a: string; fam?: Family; person?: Person | null; error?: boolean }

// A done mark in words, and the button that takes it back.
const DONE: Record<Mark, { text: string; what: string; ic: string }> = {
  paper: { text: 'Hoja recibida', what: 'la hoja recibida', ic: 'paper' },
  keikogi_ordered: { text: 'Keikogi pedido', what: 'el keikogi pedido', ic: 'keikogi' },
  keikogi_received: { text: 'Keikogi recibido', what: 'el keikogi recibido', ic: 'keikogi' },
  keikogi: { text: 'Keikogi entregado', what: 'el keikogi entregado', ic: 'keikogi' },
  sc_ok: { text: 'Abono comprobado', what: 'el abono comprobado', ic: 'sc' }
};

export function toast(f: Flash | null, c: Ctx): string {
  if (!f) return '';
  if (f.error) {
    return `<div class="toast err" role="alert">${icon('alert')}<span>No se ha podido hacer. Vuelve a probar en un momento; si sigue sin funcionar, avisa a quien mantiene la web.</span></div>`;
  }
  const p = f.person;
  const fam = f.fam;
  const who = p?.first ?? '';
  const text: Record<string, string> = {
    paper: `Hoja de ${who}: recibida.`,
    keikogi_ordered: `Keikogi de ${who}: pedido. Cuando llegue, pulsa Recibido.`,
    keikogi_received: `Keikogi de ${who}: recibido. Sigue aquí hasta que se lo entregues.`,
    keikogi: `Keikogi de ${who}: entregado.`,
    sc_ok: `Abono de ${who}: comprobado.`,
    paper_undo: 'Deshecho: la hoja vuelve a estar por recoger.',
    keikogi_ordered_undo: 'Deshecho: el keikogi vuelve a estar por pedir.',
    keikogi_received_undo: 'Deshecho: el keikogi vuelve a estar por recibir.',
    keikogi_undo: 'Deshecho: el keikogi vuelve a estar por entregar.',
    sc_undo: 'Deshecho: el abono vuelve a estar por comprobar.',
    sc_no: `${who} pasa a la cuota general desde el próximo cobro. La familia ya tiene el correo.`,
    age: `${who} pasa a la cuota de 17 o más desde el próximo cobro. La familia ya tiene el correo.`,
    cancel: `Baja hecha${fam?.endsAt ? `: la cuota termina el ${short(fam.endsAt)}` : ''}. La familia recibe un correo de confirmación.`,
    resume: 'Baja anulada: la cuota sigue como antes.',
    withdraw: `Desistimiento resuelto${fam?.refunded != null ? `: devueltos ${m(fam.refunded)}` : ''}. La cuota ha terminado y la familia tiene el correo con el importe.`,
    withdraw_dismiss: 'Desistimiento quitado de la lista. La cuota sigue.',
    leave: `Baja hecha${fam?.refunded != null ? `: devueltos ${m(fam.refunded)}` : ''}. La cuota ha terminado y la familia tiene el correo con el importe.`,
    cash_paid: `Cobro en efectivo apuntado${fam ? ` para ${fam.name}` : ''}. La familia tiene el recibo en su correo.`,
    cash_receipt: 'Recibo enviado otra vez a la familia.',
    to_cash: 'Hecho: pasa a pagar en efectivo desde el próximo día 1. La familia recibirá el aviso de renovación con las fechas.',
    to_card: 'Enlace enviado. Cuando la familia dé la tarjeta o la cuenta en Stripe, pasa a cobro automático el día 5 siguiente.',
    method_keep: 'Cambio de forma de pago anulado: sigue como estaba.',
    debit_fee: `${fam?.debit ? m(fam.debit.fee) : 'El gasto'} en su próximo pago. La familia ya tiene el correo.`,
    debit_waive: 'Hecho: lo asume el dojo. La familia no paga nada de más.',
    debit_undo: 'Deshecho: vuelve a estar por decidir. Si se le había escrito, ya tiene otro correo que lo corrige.',
    lang: `Hecho: los correos a la familia van desde ahora en ${LANG_LABEL[fam?.lang ?? 'es']}.`
  };
  if (!(f.a in text)) return '';
  const undo = UNDO[f.a as ActionKind];
  const undoForm = undo && fam && (p || WHOLE.includes(undo)) ? `<form method="post" action="/panel/accion">
<input type="hidden" name="csrf" value="${esc(c.csrf)}"><input type="hidden" name="a" value="${undo}">
<input type="hidden" name="s" value="${esc(fam.id)}">${p ? `<input type="hidden" name="n" value="${p.slot}">` : ''}<input type="hidden" name="back" value="${c.back}">
<button type="submit">Deshacer</button></form>` : '';
  return `<div class="toast" role="status">${icon('check')}<span>${esc(text[f.a])}</span>${undoForm}</div>`;
}

// ---------------------------------------------------------------------------
export function greeting(now: number, name: string): string {
  const [h, mi] = madrid(now).time.split(':').map(Number);
  const t = h * 60 + mi;
  const word = t >= 6 * 60 && t < 14 * 60 ? 'Buenos días' : t >= 14 * 60 && t < 21 * 60 ? 'Buenas tardes' : 'Buenas noches';
  return name ? `${word}, ${name}` : word;
}

interface GroupDef { title: string; sub: string }
export const GROUPS: Record<TaskKind, GroupDef> = {
  cash: { title: 'Cuotas en efectivo por cobrar', sub: 'Se pagan en el dojo del día 1 al 5; la primera, en los 5 días después de inscribirse. Cuando te paguen, pulsa Cobrado: queda apuntado en Stripe y la familia recibe el recibo por correo.' },
  withdrawal: { title: 'Desistimientos', sub: 'Hay que resolverlos antes de 14 días desde la solicitud. El importe ya está calculado: un botón devuelve el dinero, termina la cuota y escribe a la familia.' },
  paper: { title: 'Hojas de inscripción por recoger', sub: 'En papel y firmadas, una por persona. Las de menores, con la firma de madre, padre o tutor.' },
  keikogi: { title: 'Keikogi por pedir y entregar', sub: 'Uno por persona, de regalo al inscribirse por trimestre o por año. Pulsa Pedido cuando lo compres, Recibido cuando llegue y Entregado cuando se lo des. La altura de cada persona está en el correo de su inscripción.' },
  sc: { title: 'Abonos municipales por comprobar', sub: 'Pide el carné del polideportivo en su primera clase allí.' },
  age: { title: 'Cumplen 17', sub: 'Pasan a la cuota de 17 años o más desde el próximo cobro. La familia recibe un correo.' },
  debit: { title: 'Recibos devueltos: quién paga el gasto', sub: 'Cada domiciliación que el banco no paga nos cuesta 3,50 €. La primera en 12 meses la asume siempre el dojo. Desde la segunda decides tú. Con «Añadir», el gasto va en su próximo pago y la familia recibe un correo. Si el error fue nuestro o del banco, lo asume el dojo.' },
  money: { title: 'Cobros que no han pasado', sub: 'La familia ya tiene un correo. Stripe lo reintenta cuando el banco lo permite. Si no se resuelve, habla con ella.' }
};
const ORDER: TaskKind[] = ['withdrawal', 'cash', 'paper', 'keikogi', 'sc', 'age', 'debit', 'money'];

const famLink = (f: Family, text: string) => `<a href="/panel/miembros?id=${esc(f.id)}">${esc(text)}</a>`;
const inFamily = (f: Family) => (f.people.length > 1 ? `${f.name} · ` : '');

// Who pays what a returned debit cost, in a few words.
const debitText = (d: Debit) => (d.state === 'added' ? `gasto de ${m(d.fee)} en su próximo pago`
  : d.state === 'ask' ? `falta decidir quién paga el gasto de ${m(d.fee)}` : `el gasto de ${m(d.fee)} lo asume el dojo`);

// A word for what a line is about, where its box does not say it.
const KIND: Record<TaskKind, string> = { cash: 'Efectivo', withdrawal: 'Desistimiento', paper: 'Hoja', keikogi: 'Keikogi', sc: 'Abono', age: 'Cumple 17', debit: 'Recibo devuelto', money: 'Cobro' };

function taskRow(t: Task, c: Ctx, o: { kind?: boolean; title?: string; inCard?: boolean } = {}): string {
  const f = t.fam;
  const p = t.person;
  let who = p ? p.name : f.name;
  let what = '';
  let btns = '';
  let late = false;
  let ordered = false;
  let tag = '';
  switch (t.kind) {
    case 'paper':
      what = `${inFamily(f)}${p!.cat === 'youth' ? 'menor de edad · ' : ''}inscripción ${ago(f.created)}`;
      btns = actBtn(c, 'paper', f.id, p!.slot, 'Recibida', '', 'check', `la hoja de ${p!.name}`);
      break;
    case 'keikogi': {
      // To order, ordered, received, handed over (and off the list): one button, the next step.
      const [state, act, label] = p!.keikogiReceived ? ['Recibido', 'keikogi', 'Entregado'] as const
        : p!.keikogiOrdered ? ['Pedido', 'keikogi_received', 'Recibido'] as const : ['Por pedir', 'keikogi_ordered', 'Pedido'] as const;
      ordered = p!.keikogiOrdered;
      what = `${inFamily(f)}${PERIOD[f.period]} · inscripción ${ago(f.created)}`;
      tag = `<span class="late ${ordered ? 'ord' : 'buy'}">${state}</span>`;
      btns = actBtn(c, act, f.id, p!.slot, label, '', 'check', `el keikogi de ${p!.name}`);
      break;
    }
    case 'sc':
      what = `${venueName(p!.venue, 'es')} · ${m(p!.amount)} al mes · inscripción ${ago(f.created)}`;
      btns = actBtn(c, 'sc_ok', f.id, p!.slot, 'Comprobado', '', 'check', `el abono de ${p!.name}`)
        + askBtn(c, 'sc_no', f.id, p!.slot, 'No es válido…', 'warn', '', `el abono de ${p!.name}`);
      break;
    case 'age':
      what = `${inFamily(f)}nueva cuota desde el cobro del ${short(p!.ageFrom!)}`;
      btns = askBtn(c, 'age', f.id, p!.slot, 'Aplicar y avisar…', 'alt', '', `la cuota de 17 o más a ${p!.name}`);
      break;
    case 'withdrawal':
      who = f.name;
      if (f.withdrawalInWindow) {
        what = `Recibido el ${short(f.withdrawalAt!)} · resolver antes del ${short(f.withdrawalAt! + 14 * 86400000)}`;
        btns = askBtn(c, 'withdraw', f.id, null, 'Resolver…', '', '', `el desistimiento de ${f.name}`);
      } else {
        what = `Recibido el ${short(f.withdrawalAt!)}, pasados los 14 días: es una baja, no un desistimiento`;
        btns = askBtn(c, 'cancel', f.id, null, 'Dar de baja…', 'alt', '', f.name)
          + askBtn(c, 'withdraw_dismiss', f.id, null, 'Quitar de la lista…', 'alt', '', `el desistimiento de ${f.name}`);
      }
      break;
    case 'cash': {
      const d = f.cashDue!;
      who = f.name;
      what = `${d.first ? 'Primera cuota' : PERIOD[f.period]} · ${m(d.amount)} · ${d.late ? `tocaba hasta el ${short(d.by)}` : d.first ? `antes del ${short(d.by + 86400000)} · inscripción ${ago(f.created)}` : `hasta el ${short(d.by)}`}`;
      late = d.late;
      btns = askBtn(c, 'cash_paid', f.id, null, 'Cobrado…', '', 'cash', f.name);
      break;
    }
    case 'debit':
      who = f.name;
      what = `Recibo del ${short(f.debit!.at)} · es el ${f.debit!.n}.º devuelto en 12 meses`;
      btns = askBtn(c, 'debit_fee', f.id, null, `Añadir ${m(f.debit!.fee)}…`, '', '', `al próximo pago de ${f.name}`)
        + actBtn(c, 'debit_waive', f.id, null, 'Lo asume el dojo', 'alt', '', `el recibo devuelto de ${f.name}`);
      break;
    case 'money':
      who = f.name;
      what = `${f.failedAmount != null ? m(f.failedAmount) : ''}${f.method ? ` · ${f.method}` : ''}${f.debit && f.debit.state !== 'ask' ? ` · ${debitText(f.debit)}` : ''}`;
      btns = stripeLink(stripeUrl(f.id));
      break;
  }
  return `<li class="task" data-k="${t.kind}"><span class="av" aria-hidden="true">${esc(initials(p ? p.name : f.name))}</span>
<div class="tx"><b>${famLink(f, o.title ?? who)}</b>${o.kind ? `<span class="late kind">${KIND[t.kind]}</span>` : ''}${late ? '<span class="late">Con retraso</span>' : ''}${tag}<span>${esc(o.inCard && what.startsWith(inFamily(f)) ? what.slice(inFamily(f).length) : what)}</span></div><div class="btns">${btns}</div></li>`;
}

// What was marked in the last two weeks, each with its Deshacer. The message
// after a button is gone with the next page; a mistake is often seen later.
const RECENT_MAX = 10;
function recentGroup(recent: Recent[], c: Ctx, names: Map<string, string>, now: number, more: { t: number; html: string }[]): string {
  if (!recent.length && !more.length) return '';
  const rows = [...more, ...recent.slice(0, RECENT_MAX).map((r) => {
    const by = r.by === 'email' ? 'desde el correo' : whoBy(names, r.by);
    return { t: r.t, html: `<li class="task"><span class="av" aria-hidden="true">${esc(initials(r.person.name))}</span>
<div class="tx"><b>${famLink(r.fam, r.person.name)}</b><span>${esc(`${inFamily(r.fam)}${DONE[r.mark].text} · ${ago(r.t, now)} · ${by}`)}</span></div>
<div class="btns">${actBtn(c, UNDO[r.mark]!, r.fam.id, r.person.slot, 'Deshacer', 'alt', 'undo', `${DONE[r.mark].what} de ${r.person.name}`)}</div></li>` };
  })].sort((a, b) => b.t - a.t).map((r) => r.html).join('');
  return `<section class="group" aria-labelledby="g-recent"><div class="gh"><span class="ic sc">${icon('check')}</span>
<div><h2 id="g-recent">Hecho hace poco</h2><p>Lo marcado en los últimos ${RECENT_DAYS} días. Si fue un error, Deshacer lo devuelve a la lista. Lo anterior se deshace en la ficha de cada persona, en Miembros.</p></div></div>
<ul class="tasks">${rows}</ul></section>`;
}

let STRIPE_BASE = 'https://dashboard.stripe.com/test/';
export function setStripeBase(live: boolean) { STRIPE_BASE = `https://dashboard.stripe.com/${live ? '' : 'test/'}`; }
const stripeUrl = (id: string) => `${STRIPE_BASE}subscriptions/${id}`;

// Who pressed it: the panel's name for a mailbox, or a first name when it was done in the members' app.
export const whoBy = (names: Map<string, string>, by: string) => (by.startsWith('app:') ? `${by.slice(4)}, en la app` : names.get(by) || by.split('@')[0]);

// Pendiente in three arrangements, on trial (31 December 2026): by where the
// work is done, by what cannot wait, and by family. The choice stays in a cookie.
export type Vista = 'lugar' | 'urgencia' | 'persona';
export const VISTAS: [Vista, string, string][] = [['lugar', 'Por lugar', 'vplace'], ['urgencia', 'Por urgencia', 'vurgent'], ['persona', 'Por persona', 'vperson']];
export const vistaOf = (x: string | null | undefined): Vista | null => VISTAS.find(([k]) => k === x)?.[0] ?? null;

interface Box { id: string; title: string; ic: string; tone: string; items: Task[]; how: TaskKind[]; total?: boolean; kind?: boolean; title1?: (t: Task) => string }
const cashTotal = (items: Task[]) => items.reduce((s, t) => s + (t.kind === 'cash' ? t.fam.cashDue?.amount ?? 0 : 0), 0);
const how = (kinds: TaskKind[]) => (kinds.length ? `<details class="how"><summary>Cómo se hace</summary>${kinds.map((k) => `<p>${kinds.length > 1 ? `<b>${KIND[k]}.</b> ` : ''}${esc(GROUPS[k].sub)}</p>`).join('')}</details>` : '');

function box(b: Box, c: Ctx): string {
  if (!b.items.length) return '';
  const present = b.how.filter((k) => b.items.some((t) => t.kind === k));
  // What the treasurer has to have in hand once everybody has paid.
  const total = b.total ? `<p><b>En total: ${m(cashTotal(b.items))}.</b></p>` : '';
  return `<section class="group" aria-labelledby="g-${b.id}"><div class="gh"><span class="ic ${b.tone}">${icon(b.ic)}</span>
<div><h2 id="g-${b.id}">${esc(b.title)}</h2>${total}${how(present)}</div><span class="cnt" aria-label="${b.items.length} por hacer">${b.items.length}</span></div>
<ul class="tasks">${b.items.map((t) => taskRow(t, c, { kind: b.kind, title: b.title1?.(t) })).join('')}</ul></section>`;
}

// Nothing to press yet: a charge Stripe is trying again, a keikogi bought whose day has not come.
function waitingBox(list: Task[], c: Ctx): string {
  const items = list.filter((t) => t.wait || t.kind === 'money');
  if (!items.length) return '';
  return `<details class="group fold"><summary><span class="ic sc">${icon('sync')}</span><h2 id="g-wait">En espera</h2><span class="cnt">${items.length}</span></summary>
<p class="foldp">Nada que marcar aquí: Stripe vuelve a intentar los cobros, y un keikogi pedido se entrega desde su fecha.</p>
<ul class="tasks">${items.map((t) => taskRow(t, c, { kind: true })).join('')}</ul></details>`;
}

// The day after which a task costs something: late money, a missed deadline, the old fee charged once more.
const deadline = (t: Task) => (t.kind === 'cash' ? t.fam.cashDue!.by : t.kind === 'withdrawal' ? t.fam.withdrawalAt! + 14 * 86400000 : t.kind === 'age' ? t.person!.ageFrom! : Infinity);
const rank = (t: Task) => (t.kind === 'cash' && t.fam.cashDue?.late ? 0 : deadline(t));
const soonest = (a: Task, b: Task) => rank(a) - rank(b) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.since - b.since;
const byKind = (a: Task, b: Task) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.since - b.since;

interface Money { deposit: string; pay: string }

function arrange(vista: Vista, list: Task[], money_: Money, c: Ctx): string {
  const open = list.filter((t) => !t.wait && t.kind !== 'money');
  const of = (...k: TaskKind[]) => open.filter((t) => k.includes(t.kind)).sort(byKind);
  const bank = money_.deposit + money_.pay;
  if (vista === 'urgencia') {
    const now = open.filter((t) => Number.isFinite(deadline(t))).sort(soonest);
    const later = open.filter((t) => !Number.isFinite(deadline(t))).sort(byKind);
    const body = box({ id: 'now', title: 'Ahora: con retraso o con fecha', ic: 'alert', tone: 'cash', items: now, how: ORDER, kind: true }, c)
      + bank + box({ id: 'later', title: 'Cuando puedas', ic: 'list', tone: 'sc', items: later, how: ORDER, kind: true }, c) + waitingBox(list, c);
    return body && `<div class="one">${body}</div>`;
  }
  if (vista === 'persona') {
    const fams = new Map<string, Task[]>();
    for (const t of [...open].sort(soonest)) fams.set(t.fam.id, [...(fams.get(t.fam.id) ?? []), t]);
    const cards = [...fams.values()].map((items, i) => {
      const f = items[0].fam, many = f.people.length > 1;
      return `<section class="group" aria-labelledby="g-fam-${i}"><div class="gh"><span class="av" aria-hidden="true">${esc(initials(f.people.length > 1 ? f.name.replace(/^Familia /, '') : f.name))}</span>
<div><h2 id="g-fam-${i}">${famLink(f, f.name)}</h2></div><span class="cnt" aria-label="${items.length} por hacer">${items.length}</span></div>
<ul class="tasks">${items.map((t) => taskRow(t, c, { inCard: true, ...(many && t.person ? { kind: true } : { title: KIND[t.kind] }) })).join('')}</ul></section>`;
    }).join('');
    const body = (bank ? `<p class="zone">Banco</p><div class="two">${bank}</div>` : '')
      + (cards ? `<p class="zone">Personas y familias</p><div class="cols">${cards}</div>` : '') + waitingBox(list, c);
    return body;
  }
  const keikogi = of('keikogi'), hand = keikogi.filter((t) => t.person!.keikogiReceived), order = keikogi.filter((t) => !t.person!.keikogiReceived);
  const here = box({ id: 'cash', title: 'Cobrar', ic: 'cash', tone: 'cash', items: of('cash'), how: ['cash'], total: true }, c)
    + box({ id: 'collect', title: 'Recoger y comprobar', ic: 'paper', tone: 'paper', items: of('paper', 'sc'), how: ['paper', 'sc'], kind: true }, c)
    + box({ id: 'hand', title: 'Entregar keikogi', ic: 'keikogi', tone: 'keikogi', items: hand, how: ['keikogi'] }, c);
  const home = bank + box({ id: 'decide', title: 'Decidir', ic: 'debit', tone: 'debit', items: of('withdrawal', 'debit', 'age'), how: ['withdrawal', 'debit', 'age'], kind: true }, c)
    + box({ id: 'order', title: 'Pedir y recibir keikogi', ic: 'keikogi', tone: 'keikogi', items: order, how: ['keikogi'] }, c);
  const col = (label: string, x: string) => `<div><p class="zone">${label}</p>${x || '<p class="none">Nada que hacer aquí.</p>'}</div>`;
  const body = here || home ? `<div class="two">${col('En el dojo · con el móvil', here)}${col('En casa · banco y ordenador', home)}</div>` : '';
  return body + waitingBox(list, c);
}

export function pendingPage(user: Session, fams: Family[], list: Task[], now: number, flash: Flash | null, recent: Recent[] = [], names: Map<string, string> = new Map(), ins: { n: number; deposit: string; pay: string; toast: string; recent?: { t: number; html: string }[] } = { n: 0, deposit: '', pay: '', toast: '' }, vista: Vista = 'lugar'): string {
  const c: Ctx = { csrf: user.csrf, back: 'p' };
  const people = fams.reduce((s, f) => s + f.people.length, 0);
  const { y, m: mo } = madrid(now);
  const thisMonth = fams.filter((f) => { const d = madrid(f.created); return d.y === y && d.m === mo; }).length;
  const ending = fams.filter((f) => f.endsAt).length;
  const n = toDo(list).length + ins.n;
  const groups = arrange(vista, list, ins, c);
  const body = groups || `<div class="empty"><div class="okc">${icon('check')}</div><h2>Todo al día</h2>
<p>No hay nada pendiente. Cuando alguien se inscriba, o haya un cumpleaños, aparecerá aquí.</p></div>
<p class="help">${icon('info')}<span>El día 20 llega además un resumen por correo con lo que siga pendiente.</span></p>`;
  const views = `<nav class="vistas" aria-label="Cambiar de vista"><span>Vista ${esc(VISTAS.find(([k]) => k === vista)![1].toLowerCase())}</span><div>${VISTAS.map(([k, label, ic]) =>
    `<a href="/panel/?vista=${k}" title="${label}"${k === vista ? ' aria-current="true"' : ''}>${icon(ic)}<span class="sr">${label}</span></a>`).join('')}</div></nav>`;
  return `${ins.toast}${toast(flash, c)}<h1 class="hello">${esc(greeting(now, isSuper(user) ? user.name : ''))}</h1>
<p class="sub">${n ? `Hay <b>${n} ${n === 1 ? 'cosa' : 'cosas'}</b> por hacer.` : 'Nada por hacer ahora mismo.'}</p>
<p class="facts"><a href="/panel/miembros">${fams.length} cuotas activas</a> · <a href="/panel/miembros">${people} personas entrenando</a> · ${thisMonth} ${thisMonth === 1 ? 'inscripción' : 'inscripciones'} este mes · <a href="/panel/miembros?f=bajas">${ending} ${ending === 1 ? 'baja en curso' : 'bajas en curso'}</a></p>
${views}${body}${recentGroup(recent, c, names, now, ins.recent ?? [])}`;
}

// ---------------------------------------------------------------------------
export type Filter = 'todos' | 'pendiente' | 'cobros' | 'efectivo' | 'bajas' | 'abono' | 'antiguos';
// Each filter is asked about one PERSON, in their family: the list shows
// people, and a family shows only those of its people a filter keeps.
export const FILTERS: [Filter, string, (f: Family, p: Person, t: Task[]) => boolean][] = [
  ['todos', 'Todos', () => true],
  ['pendiente', 'Con algo pendiente', (f, p, t) => toDo(t).some((x) => x.fam.id === f.id && (!x.person || x.person.slot === p.slot))],
  ['cobros', 'Cobros pendientes', (f) => f.status === 'failed' || Boolean(f.cashDue?.late)],
  ['efectivo', 'Pagan en efectivo', (f) => f.cash],
  ['bajas', 'Bajas en curso', (f) => Boolean(f.endsAt)],
  ['abono', 'Con abono municipal', (_f, p) => p.rate === 'sc'],
  // Read from the former memberships, not the current ones: see membersPage.
  ['antiguos', 'Antiguos miembros', () => true]
];
export const peopleIn = (fams: Family[]) => fams.reduce((n, f) => n + f.people.length, 0);

export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// A family's name, payer or email finds the whole family; a person's name, that person.
// Not the word "Familia" itself: searching "lia" would find every family.
const famText = (f: Family) => fold([f.name.replace(/^Familia /, ''), f.holder, f.email].join(' '));

const REASON: Record<string, string> = { withdrawal: 'desistimiento', baja: 'baja', impago: 'impago' };

// What is waiting for one person, for their row in the list.
function personChips(p: Person): string[] {
  const out: string[] = [];
  if (p.paper === 'due') out.push('<li class="chip todo">Hoja por recoger</li>');
  if (p.keikogi === 'ready' || p.keikogi === 'later') {
    out.push(p.keikogiReceived ? '<li class="chip todo">Keikogi recibido, por entregar</li>'
      : p.keikogiOrdered ? '<li class="chip info">Keikogi pedido</li>' : '<li class="chip todo">Keikogi por pedir</li>');
  }
  if (p.sc === 'pending') out.push('<li class="chip todo">Abono por comprobar</li>');
  if (p.ageFrom) out.push('<li class="chip todo">Cumple 17</li>');
  return out;
}

// The chips about the membership as a whole: how it stands and how it is paid.
function payChips(f: Family): string[] {
  if (f.status === 'ended') return [statusChip(f, 'li')];
  const out: string[] = [statusChip(f, 'li')];
  if (f.withdrawalAt) out.unshift('<li class="chip bad">Desistimiento por resolver</li>');
  if (f.before.length) out.push('<li class="chip info">Vuelve</li>');
  if (f.cash) out.push(f.cashDue ? `<li class="chip ${f.cashDue.late ? 'bad' : 'todo'}">Efectivo: ${f.cashDue.late ? 'con retraso' : 'por cobrar'}</li>` : '<li class="chip info">Efectivo</li>');
  return out;
}

// One person's line: their fee, and who pays when it is somebody else.
function personMeta(f: Family, p: Person, inFamily: boolean): string {
  const fee = `${feeLabel(p)}${Number.isFinite(p.amount) ? ` · ${m(p.amount)} ${UNIT[f.period]}` : ''}`;
  if (inFamily) return f.holderSlot === p.slot ? `Paga la cuota · ${fee}` : fee;
  const payer = f.holderSlot == null && f.holder && fold(f.holder) !== fold(p.name) ? ` · paga ${f.holder}` : '';
  return `${famMeta(f)}${payer}`;
}

function statusChip(f: Family, tag = 'span') {
  if (f.status === 'ended') return `<${tag} class="chip wait">Terminó el ${esc(short(f.ended!))} · ${REASON[f.endReason ?? 'baja']}</${tag}>`;
  if (f.status === 'failed') return `<${tag} class="chip bad">Cobro pendiente</${tag}>`;
  if (f.endsAt) return `<${tag} class="chip info">Baja el ${esc(short(f.endsAt))}</${tag}>`;
  return `<${tag} class="chip ok">Al día</${tag}>`;
}

function famMeta(f: Family) {
  const many = f.people.length > 1;
  if (f.ended) return `${PERIOD[f.period]}${many ? ` · ${f.people.length} personas` : ''} · de ${short(f.created)} a ${short(f.ended)}`;
  const when = f.endsAt ? `termina el ${short(f.endsAt)}` : f.cash ? `próxima cuota del ${short(f.next)} al ${short(cashByMs(f.next))}` : `próximo cobro ${short(f.next)}`;
  return `${PERIOD[f.period]} · ${m(f.total)}${many ? ` entre las ${f.people.length}` : ''} · ${when}`;
}

export interface Detail { fam: Family; log: LogEntry[]; invoices: Stripe.Invoice[]; names: Map<string, string> }

export function membersPage(user: Session, fams: Family[], former: Family[], list: Task[], q: string, filter: Filter, detail: Detail | null, flash: Flash | null): string {
  const c: Ctx = { csrf: user.csrf, back: 'm' };
  const test = FILTERS.find(([k]) => k === filter)?.[2] ?? (() => true);
  const qf = fold(q.trim());
  const pool = filter === 'antiguos' ? former : fams;
  // One row per PERSON. A membership that covers more than one person is a
  // family, drawn as one box with its people in it, the payer first: the
  // count is of people, and nobody can read a family as one member.
  const units = pool.map((f) => {
    const hit = !qf || famText(f).includes(qf);
    return { f, people: f.people.filter((p) => test(f, p, list) && (hit || fold(p.name).includes(qf))) };
  }).filter((u) => u.people.length)
    .sort((a, b) => filter === 'antiguos' ? b.f.ended! - a.f.ended! : a.f.people[0].name.localeCompare(b.f.people[0].name, 'es'));
  const shown = units.reduce((n, u) => n + u.people.length, 0);
  const chips = FILTERS.map(([k, label, fn]) => {
    const n = k === 'antiguos' ? peopleIn(former) : fams.reduce((t, f) => t + f.people.filter((p) => fn(f, p, list)).length, 0);
    const qs = new URLSearchParams({ ...(k !== 'todos' ? { f: k } : {}), ...(q ? { q } : {}) }).toString();
    return `<li><a href="/panel/miembros${qs ? '?' + esc(qs) : ''}"${k === filter ? ' aria-current="true"' : ''}>${esc(label)} · ${n}</a></li>`;
  }).join('');
  const href = (f: Family) => `/panel/miembros?${esc(new URLSearchParams({ id: f.id, ...(filter !== 'todos' ? { f: filter } : {}), ...(q ? { q } : {}) }).toString())}`;
  const cards = units.map(({ f, people }) => {
    const sel = detail?.fam.id === f.id ? ' aria-current="true"' : '';
    const ds = (p: Person) => ` data-search="${esc(fold(p.name) + ' ' + famText(f))}"`;
    const ul = (xs: string[]) => (xs.length ? `<ul class="chips">${xs.join('')}</ul>` : '');
    if (f.people.length === 1) {
      const p = f.people[0];
      return `<li class="fam"${ds(p)}${sel}><a class="open" href="${href(f)}">
<h3>${esc(p.name)}</h3><div class="meta">${esc(personMeta(f, p, false))}</div>${ul([...payChips(f), ...personChips(p)])}</a></li>`;
    }
    const payer = f.holderSlot == null && f.holder ? ` · paga ${f.holder}` : '';
    const rows = people.map((p) => `<li class="mem"${ds(p)}><a class="open" href="${href(f)}">
<h3>${esc(p.name)}</h3><div class="meta">${esc(personMeta(f, p, true))}</div>${ul(personChips(p))}</a></li>`).join('');
    return `<li class="fam group"${sel}><a class="fhead" href="${href(f)}"><span class="ftag">${icon('people')}${esc(f.name)} · ${f.people.length} personas</span>
<span class="meta">${esc(famMeta(f) + payer)}</span>${ul(payChips(f))}</a>
<ul class="mems" aria-label="${esc(f.name)}">${rows}</ul></li>`;
  }).join('');
  const what = (n: number) => `${n} ${n === 1 ? 'persona' : 'personas'}`;
  const listHtml = `<div class="list"><h1 class="page">Miembros</h1>
<form class="search" method="get" action="/panel/miembros" role="search">
<label>${icon('search')}<span class="sr">Buscar</span><input id="q" type="search" name="q" value="${esc(q)}" placeholder="Busca por nombre, apellido o correo" autocomplete="off"></label>
${filter !== 'todos' ? `<input type="hidden" name="f" value="${filter}">` : ''}<button class="btn alt" type="submit">Buscar</button></form>
<ul class="filters" aria-label="Filtros">${chips}</ul>
<p class="count" id="shown" aria-live="polite">${what(shown)}${units.some((u) => u.f.people.length > 1) ? ` · ${units.length} ${units.length === 1 ? 'cuota' : 'cuotas'}` : ''}</p>
<ul class="fams">${cards}</ul>
<p class="none"${shown ? ' hidden' : ''}>${filter === 'antiguos' && !qf ? 'Todavía no ha terminado ninguna cuota.' : 'Nadie coincide.'}${q || filter !== 'todos' ? ' <a href="/panel/miembros">Ver todos</a>' : ''}</p></div>`;
  return `${toast(flash, c)}<div class="split${detail ? ' detail' : ' solo'}">${listHtml}${detail ? detailPanel(detail, c, filter, q) : ''}</div>`;
}

function personRow(f: Family, p: Person, c: Ctx): string {
  const chips: string[] = [];
  const btns: string[] = [];
  if (f.status === 'ended') {
    return `<li class="person"><span class="av" aria-hidden="true">${esc(initials(p.name))}</span><b>${esc(p.name)}</b>
<span class="fee">${esc(feeLabel(p))}</span></li>`;
  }
  if (f.endsAt) chips.push(`<li class="chip info">Baja el ${esc(short(f.endsAt))}</li>`);
  if (p.paper === 'due') {
    chips.push('<li class="chip todo">Hoja por recoger</li>');
    btns.push(actBtn(c, 'paper', f.id, p.slot, 'Hoja recibida', 'alt', 'paper', `de ${p.name}`));
  } else if (p.paper === 'done') chips.push('<li class="chip ok">Hoja recibida</li>');
  if (p.keikogi === 'ready' || p.keikogi === 'later') {
    const [chip, act, label, to] = p.keikogiReceived ? ['<li class="chip todo">Keikogi recibido, por entregar</li>', 'keikogi', 'Keikogi entregado', 'a'] as const
      : p.keikogiOrdered ? ['<li class="chip info">Keikogi pedido</li>', 'keikogi_received', 'Keikogi recibido', 'para'] as const
      : ['<li class="chip todo">Keikogi por pedir</li>', 'keikogi_ordered', 'Keikogi pedido', 'para'] as const;
    chips.push(chip);
    btns.push(actBtn(c, act, f.id, p.slot, label, 'alt', 'keikogi', `${to} ${p.name}`));
  }
  if (p.keikogi === 'delivered') chips.push('<li class="chip ok">Keikogi entregado</li>');
  if (p.sc === 'pending') {
    chips.push(`<li class="chip todo">Abono por comprobar</li>`);
    btns.push(actBtn(c, 'sc_ok', f.id, p.slot, 'Abono comprobado', 'alt', 'sc', `de ${p.name}`));
    btns.push(askBtn(c, 'sc_no', f.id, p.slot, 'No es válido…', 'warn', '', `el abono de ${p.name}`));
  } else if (p.sc === 'verified') chips.push('<li class="chip ok">Abono comprobado</li>');
  if (p.ageFrom) {
    chips.push(`<li class="chip todo">Cumple 17: nueva cuota</li>`);
    btns.push(askBtn(c, 'age', f.id, p.slot, 'Aplicar cuota de 17 o más…', 'alt', 'age', `a ${p.name}`));
  }
  // Last, and quieter than what is still to do: taking back what is done.
  for (const k of doneMarks(p)) {
    btns.push(actBtn(c, UNDO[k]!, f.id, p.slot, `Deshacer: ${DONE[k].text.toLowerCase()}`, 'quiet', 'undo', `de ${p.name}`));
  }
  return `<li class="person"><span class="av" aria-hidden="true">${esc(initials(p.name))}</span><b>${esc(p.name)}</b>
<span class="fee">${f.people.length > 1 && f.holderSlot === p.slot ? 'Paga la cuota · ' : ''}${esc(feeLabel(p))}${Number.isFinite(p.amount) ? ` · ${esc(m(p.amount))} ${UNIT[f.period]}` : ''}</span>
${chips.length ? `<ul class="chips">${chips.join('')}</ul>` : ''}${btns.length ? `<div class="do">${btns.join('')}</div>` : ''}</li>`;
}

const ACT_TEXT: Record<ActionKind, (who: string) => string> = {
  paper: (w) => `Hoja de ${w} recibida`,
  paper_undo: (w) => `Hoja de ${w}: deshecho, otra vez por recoger`,
  keikogi_ordered: (w) => `Keikogi de ${w} pedido`,
  keikogi_received: (w) => `Keikogi de ${w} recibido`,
  keikogi_ordered_undo: (w) => `Keikogi de ${w}: deshecho, otra vez por pedir`,
  keikogi_received_undo: (w) => `Keikogi de ${w}: deshecho, otra vez por recibir`,
  keikogi: (w) => `Keikogi de ${w} entregado`,
  keikogi_undo: (w) => `Keikogi de ${w}: deshecho, otra vez por entregar`,
  sc_ok: (w) => `Abono de ${w} comprobado`,
  sc_undo: (w) => `Abono de ${w}: deshecho, otra vez por comprobar`,
  sc_no: (w) => `Abono de ${w} no válido: pasa a la cuota general`,
  age: (w) => `${w} pasa a la cuota de 17 o más`,
  cancel: () => 'Baja pedida',
  resume: () => 'Baja anulada',
  withdraw: () => 'Desistimiento resuelto: dinero devuelto y cuota terminada',
  withdraw_dismiss: () => 'Desistimiento quitado de la lista',
  leave: () => 'Baja con devolución de los meses no empezados',
  cash_paid: () => 'Cobrado en efectivo',
  cash_receipt: () => 'Recibo reenviado',
  to_cash: () => 'Pasará a efectivo el día 1',
  to_card: () => 'Enlace enviado para pasar a tarjeta o domiciliación',
  method_keep: () => 'Cambio de forma de pago anulado',
  debit_fee: () => 'Gasto del recibo devuelto añadido a su próximo pago, y correo enviado',
  debit_waive: () => 'Recibo devuelto: lo asume el dojo',
  debit_undo: () => 'Recibo devuelto: deshecho, otra vez por decidir',
  lang: () => 'Idioma de los correos cambiado'
};

interface Event { t: number; html: string; cls: string }

export function historyOf(d: Detail): Event[] {
  const f = d.fam;
  const ev: Event[] = [{ t: f.created, cls: 'g', html: `<b>Inscripción en línea</b>${f.invited ? ' · con invitación' : ''}` }];
  for (const inv of d.invoices) {
    const amt = inv.amount_due / 100;
    if (!amt) continue;
    const paidAt = inv.status_transitions?.paid_at;
    if (inv.status === 'paid' && inv.metadata?.cash === 'true') {
      const by = inv.metadata.cash_by ?? '';
      const who = by ? (d.names.get(by) || by.split('@')[0] + '@') : '';
      ev.push({ t: Date.parse(inv.metadata.cash_at ?? '') || (paidAt ?? 0) * 1000, cls: 'g',
        html: `<b>Cobrado en efectivo</b> · ${esc(m(amt))}${inv.number ? ` · recibo ${esc(inv.number)}` : ''}${who ? `<small> · ${esc(who)}</small>` : ''}` });
    } else if (inv.status === 'paid' && paidAt) {
      ev.push({ t: paidAt * 1000, cls: 'g', html: `${inv.billing_reason === 'subscription_create' ? (f.cash ? 'Primera cuota' : graceStart(inv) ? `Primera cuota, cuenta desde el ${date(graceStart(inv)!, 'es', false)}` : 'Primer cobro, hasta el primer día 5') : 'Cobrado'} · ${esc(m(amt))}` });
    } else if (inv.status === 'open' && f.cash) {
      ev.push({ t: (inv.created ?? 0) * 1000, cls: '', html: `Cuota en efectivo por cobrar · ${esc(m(amt))}` });
    } else if (inv.status === 'open' && (inv.attempt_count ?? 0) > 0) {
      ev.push({ t: (inv.created ?? 0) * 1000, cls: 'r', html: `<b>Cobro no pasado</b> · ${esc(m(amt))} · ${inv.attempt_count} ${inv.attempt_count === 1 ? 'intento' : 'intentos'}` });
    }
  }
  for (const e of d.log) {
    // A cash payment is already in the list, from its invoice, with the number.
    if (e.a === 'cash_paid') continue;
    const p = e.n ? f.people.find((x) => x.slot === e.n) : null;
    const by = e.by === 'email' ? 'desde el correo' : e.by === 'automático' ? 'automático' : (whoBy(d.names, e.by));
    const text = ACT_TEXT[e.a]?.(p?.first ?? 'una persona') ?? e.a;
    ev.push({ t: e.t, cls: e.a.endsWith('_undo') ? '' : 'g', html: `${esc(text)} <span class="sr">·</span><small> · ${esc(by)}</small>` });
  }
  return ev.sort((a, b) => b.t - a.t).slice(0, 14);
}

function detailPanel(d: Detail, c: Ctx, filter: Filter, q: string): string {
  const f = d.fam;
  const backQs = new URLSearchParams({ ...(filter !== 'todos' ? { f: filter } : {}), ...(q ? { q } : {}) }).toString();
  const contact = [f.holder && `Titular: ${esc(f.holder)}`, f.email && `<a href="mailto:${esc(f.email)}">${esc(f.email)}</a>`,
    f.phone && `<a class="tel" href="tel:${esc(f.phone.replace(/\s/g, ''))}">${esc(f.phone)}</a>`].filter(Boolean).join(' · ');
  const hist = historyOf(d).map((e) => `<li class="${e.cls}"><time datetime="${new Date(e.t).toISOString().slice(0, 10)}">${esc(short(e.t))}</time>${e.html}</li>`).join('');
  const rows: [string, string][] = f.ended ? [
    ['Periodo', `${PERIOD[f.period]} · ${m(f.total)}`],
    ['Desde', short(f.created)], ['Hasta', short(f.ended)],
    ...(f.refunded != null ? [['Devuelto', m(f.refunded)] as [string, string]] : [])
  ] : [
    ['Periodo', `${PERIOD[f.period]} · ${m(f.total)}`],
    f.endsAt ? ['Termina', short(f.endsAt)]
      : f.cash ? ['Próxima cuota', `del ${short(f.next)} al ${short(cashByMs(f.next))}`] : ['Próximo cobro', short(f.next)],
    ...(f.debit ? [[`Recibo devuelto el ${short(f.debit.at)}`, debitText(f.debit)] as [string, string]] : []),
    ...(f.method ? [['Pago', f.method] as [string, string]] : []),
    ...(f.methodNext ? [['Cambio', f.methodNext === 'cash' ? `Pasa a efectivo el día 1` : 'Pasa a tarjeta o domiciliación el día 5'] as [string, string]] : []),
  ];
  const leave = f.ended ? ''
    : f.withdrawalAt && f.withdrawalInWindow ? askBtn(c, 'withdraw', f.id, null, 'Resolver el desistimiento…', 'warn', 'withdrawal')
    : (f.endsAt ? askBtn(c, 'resume', f.id, null, 'Anular la baja…', 'alt', 'door')
      : askBtn(c, 'cancel', f.id, null, `Dar de baja al final del ${periodWordOf(f)}…`, 'warn', 'door'))
      + (f.canLeaveEarly ? askBtn(c, 'leave', f.id, null, 'Baja ahora, devolviendo los meses no empezados…', 'warn', 'money') : '');
  // How the family pays: Cobrado and the receipt for cash, and changing
  // method, which waits for that method's day (see src/cash.ts).
  const hasCashPaid = d.invoices.some((i) => i.status === 'paid' && i.metadata?.cash === 'true');
  const pay = f.ended ? '' : [
    f.cashDue ? askBtn(c, 'cash_paid', f.id, null, `Cobrado: ${m(f.cashDue.amount)}…`, '', 'cash') : '',
    hasCashPaid ? actBtn(c, 'cash_receipt', f.id, null, 'Reenviar el último recibo', 'alt', 'mail') : '',
    // A returned debit: decide it here too, or take the decision back.
    f.debit?.state === 'ask' ? askBtn(c, 'debit_fee', f.id, null, `Añadir los ${m(f.debit.fee)} del recibo…`, '', 'money') + actBtn(c, 'debit_waive', f.id, null, 'Lo asume el dojo', 'alt', '')
      : f.debit?.state === 'added' ? actBtn(c, 'debit_undo', f.id, null, `Deshacer los ${m(f.debit.fee)} del recibo`, 'quiet', 'undo')
      : f.debit?.state === 'waived' ? actBtn(c, 'debit_undo', f.id, null, 'Deshacer «paga el dojo»', 'quiet', 'undo') : '',
    f.methodNext ? actBtn(c, 'method_keep', f.id, null, 'Anular el cambio de forma de pago', 'alt', 'swap')
      : f.cash ? askBtn(c, 'to_card', f.id, null, 'Pasar a tarjeta o domiciliación…', 'alt', 'swap')
      : askBtn(c, 'to_cash', f.id, null, 'Pasar a pago en efectivo…', 'alt', 'swap')
  ].join('');
  return `<section class="panel" aria-labelledby="fam-h">
<div class="ph"><a class="back" href="/panel/miembros${backQs ? '?' + esc(backQs) : ''}">${icon('left')}Volver a la lista</a>
<h2 id="fam-h">${esc(f.name)}</h2><p>${contact}</p></div>
${banner(f)}<div class="pb"><h3>${f.ended ? 'Quién entrenaba' : 'Quién entrena'}</h3><ul class="people">${f.people.map((p) => personRow(f, p, c)).join('')}</ul>
<h3>Cuota</h3><dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}<dt>Correos en</dt><dd lang="${f.lang}">${esc(LANG_LABEL[f.lang])}</dd><dt>Estado</dt><dd>${statusChip(f)}</dd></dl>
${f.ended ? '' : langForm(f, c)}<h3>Historia, lo último arriba</h3><ul class="tl">${hist}</ul></div>
<div class="actions">${pay}${leave}${stripeLink(stripeUrl(f.id), 'Pagos y recibos en Stripe')}
${f.ended ? '<p>Si vuelve, se inscribe en la web con el mismo correo, y su historia sigue en Stripe.</p>' : '<p>Añadir o quitar personas, o cambiar de periodo, recalcula la cuota de toda la familia: de momento lo hace quien mantiene la web. Pásale el nombre de la familia y lo que piden.</p>'}</div>
</section>`;
}

// The language our emails go in: what they chose when signing up, or what they
// have asked for since.
function langForm(f: Family, c: Ctx): string {
  return `<details class="fix"><summary>Cambiar el idioma de los correos</summary><form method="post" action="/panel/accion">
<input type="hidden" name="csrf" value="${esc(c.csrf)}"><input type="hidden" name="a" value="lang"><input type="hidden" name="s" value="${esc(f.id)}"><input type="hidden" name="back" value="${c.back}">
<label>Idioma <select class="tin" name="v">${Object.entries(LANG_LABEL).map(([k, l]) => `<option value="${k}" lang="${k}"${k === f.lang ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label><button class="btn" type="submit">Guardar</button>
</form></details>\n`;
}

// The one thing to know about a family before anything else, said at the top.
function banner(f: Family): string {
  const span = (b: { from: number; to: number }) => `de ${short(b.from)} a ${short(b.to)}`;
  const items: [string, string][] = [];
  if (f.ended) {
    items.push(['done', f.endReason === 'withdrawal'
      ? `Esta cuota terminó el ${short(f.ended)} por desistimiento${f.refunded != null ? `: se devolvieron ${m(f.refunded)}` : ''}.`
      : f.endReason === 'impago' ? `Esta cuota terminó el ${short(f.ended)} por impago.`
      : `Esta cuota terminó el ${short(f.ended)}: se dieron de baja${f.refunded != null ? `, y se devolvieron ${m(f.refunded)} de los meses no empezados` : ''}.`]);
  } else if (f.withdrawalAt) {
    items.push(['bad', f.withdrawalInWindow
      ? `Desistimiento recibido el ${short(f.withdrawalAt)}. Resuélvelo antes del ${short(f.withdrawalAt + 14 * 86400000)}: devolver el dinero y terminar la cuota es un solo botón, abajo.`
      : `Pidieron desistir el ${short(f.withdrawalAt)}, pasados los 14 días: es una baja. Dales de baja al final del periodo, abajo, o quítalo de Pendiente.`]);
  } else if (f.endsAt) {
    items.push(['info', `Baja: la cuota termina el ${short(f.endsAt)}. Hasta entonces pueden seguir entrenando, y después no se cobra nada más.`]);
  }
  if (f.cashDue) items.push([f.cashDue.late ? 'bad' : 'info', f.cashDue.late
    ? `Paga en efectivo y tiene ${m(f.cashDue.amount)} por pagar desde el ${short(f.cashDue.by)}. Ya ha recibido un recordatorio; habla con la familia en su próxima clase.`
    : `Paga en efectivo: ${m(f.cashDue.amount)} por cobrar, hasta el ${short(f.cashDue.by)}. Cuando te paguen, pulsa Cobrado, abajo.`]);
  if (f.status === 'failed') items.push(['bad', `Cobro pendiente${f.failedAmount != null ? ` de ${m(f.failedAmount)}` : ''}. Stripe lo reintenta cuando el banco lo permite; si no pasa, habla con la familia.`]);
  if (f.before.length) items.push(['info', `Ya fue miembro ${f.before.map(span).join(' y ')}. No recibe otro keikogi: el regalo es solo para altas nuevas.`]);
  return items.map(([k, t]) => `<p class="banner ${k}">${icon(k === 'bad' ? 'alert' : 'info')}<span>${esc(t)}</span></p>`).join('');
}

const periodWordOf = (f: Family) => ({ monthly: 'mes', quarterly: 'trimestre', annual: 'año' }[f.period] ?? 'periodo');

// ---------------------------------------------------------------------------
export interface RefundView { lines: { start: number; end: number; paid: number; keep: number; refund: number }[]; total: number; pending: boolean }
export interface LeaveView { applies: boolean; paid: number; start: number; end: number; months: number; started: number; monthly: number; keikogi: number; keikogiCount: number; keep: number; refund: number }
export interface CashView { lines: { number: string | null; amount: number; start: number; end: number; first: boolean }[]; total: number }
export interface Confirm { a: ActionKind; fam: Family; person: Person | null; before?: number; after?: number; totalBefore?: number; totalAfter?: number; refund?: RefundView; leave?: LeaveView; cash?: CashView; fee?: number }

export function confirmPage(c: Ctx, x: Confirm): string {
  const f = x.fam;
  const p = x.person;
  const unit = UNIT[f.period];
  const sum = x.before != null ? `<div class="sum"><div><span>${esc(p!.first)}</span><b>${esc(m(x.before))} → ${esc(m(x.after!))} ${unit}</b></div>
${f.people.length > 1 ? `<div><span>Total de la familia</span><b>${esc(m(x.totalBefore!))} → ${esc(m(x.totalAfter!))} ${unit}</b></div>` : ''}</div>` : '';
  let title = '', text = '', yes = '', cls = '';
  let extra = '';
  switch (x.a) {
    case 'withdraw': {
      const r = x.refund!;
      title = `¿Resolver el desistimiento de ${f.name}?`;
      if (r.pending) {
        const backHref = c.back === 'm' ? `/panel/miembros?id=${esc(f.id)}` : '/panel/';
        return `<div class="sheet" role="group" aria-labelledby="ask-h"><h1 id="ask-h">Todavía no se puede</h1>
<p>Hay un cobro de esta familia que el banco aún está confirmando (una domiciliación tarda unos días). Hasta que se confirme no se puede devolver, y si terminaras la cuota ahora se cobraría igualmente. Vuelve en unos días: seguirá aquí, y el importe no cambia.</p>
<a class="btn alt big" href="${backHref}">Volver</a></div>`;
      }
      text = `Pidieron desistir el <b>${esc(short(f.withdrawalAt!))}</b>. Pagan los días hasta esa fecha y se les devuelve el resto, ya calculado; aunque lo resuelvas otro día, el importe es el mismo. La cuota termina ahora, no habrá más cobros, y la familia recibe un correo con el importe.`;
      extra = `<div class="sum">${r.lines.map((l) => `<div><span>Cobro del ${esc(short(l.start))}: ${esc(m(l.paid))}, se quedan ${esc(m(l.keep))}</span><b>${esc(m(l.refund))}</b></div>`).join('')}
<div class="tot"><span>Se devuelve</span><b>${esc(m(r.total))}</b></div></div>
<p class="note">${f.cash ? 'Paga en efectivo: el dinero se le devuelve <b>en efectivo en el dojo</b>, y en Stripe queda apuntada la devolución. Si debía alguna cuota, se anula.' : 'Se devuelve por el mismo medio de pago. Con domiciliación bancaria tarda unos días en verse en su cuenta.'}</p>`;
      yes = r.total > 0 ? `Sí, devolver ${m(r.total)} y terminar` : 'Sí, terminar la cuota'; cls = 'warn';
      break;
    }
    case 'leave': {
      const q = x.leave!;
      const backHref = c.back === 'm' ? `/panel/miembros?id=${esc(f.id)}` : '/panel/';
      if (!q.applies) {
        return `<div class="sheet" role="group" aria-labelledby="ask-h"><h1 id="ask-h">No hay nada que devolver ahora</h1>
<p>No hay un cobro de este ${periodWordOf(f)} ya confirmado que se pueda devolver: o el periodo en curso aún no se ha cobrado, o el cobro se está confirmando. Si quieren irse, dales de baja al final del periodo.</p>
<a class="btn alt big" href="${backHref}">Volver</a></div>`;
      }
      title = `¿Dar de baja a ${f.name} ahora y devolver los meses no empezados?`;
      text = `Hazlo solo si la familia lo ha pedido. Se calcula como si hubieran pagado mes a mes: de lo pagado por este ${periodWordOf(f)} se queda la cuota mensual de cada mes ya empezado. La cuota termina ahora, no habrá más cobros, y la familia recibe un correo con el importe.`;
      extra = `<div class="sum"><div><span>Pagado por el ${periodWordOf(f)}, del ${esc(short(q.start))} al ${esc(short(q.end - 86400000))}</span><b>${esc(m(q.paid))}</b></div>
<div><span>${q.started} ${q.started === 1 ? 'mes empezado' : 'meses empezados'} × ${esc(m(q.monthly))} al mes</span><b>− ${esc(m(Math.min(q.paid, q.started * q.monthly)))}</b></div>
${q.keikogi > 0 ? `<div><span>${q.keikogiCount} ${q.keikogiCount === 1 ? 'keikogi ya entregado' : 'keikogi ya entregados'}</span><b>− ${esc(m(q.keikogi))}</b></div>` : ''}
<div class="tot"><span>Se devuelve</span><b>${esc(m(q.refund))}</b></div></div>
<p class="note">${f.cash ? 'Paga en efectivo: se le devuelve <b>en efectivo en el dojo</b>, y en Stripe queda apuntada la devolución.' : 'Se devuelve por el mismo medio de pago.'} ${q.keikogi > 0 ? 'Los keikogi entregados se descuentan a lo que costaron, porque no se pueden devolver; se los quedan.' : 'Si se hubiera entregado algún keikogi, se descontaría lo que costó.'}</p>`;
      yes = q.refund > 0 ? `Sí, dar de baja y devolver ${m(q.refund)}` : 'Sí, dar de baja ahora'; cls = 'warn';
      break;
    }
    case 'cash_paid': {
      const v = x.cash!;
      const backHref = c.back === 'm' ? `/panel/miembros?id=${esc(f.id)}` : '/panel/';
      if (!v.lines.length) {
        return `<div class="sheet" role="group" aria-labelledby="ask-h"><h1 id="ask-h">No hay nada por cobrar</h1>
<p>Esta familia no tiene ninguna cuota en efectivo pendiente: o ya está apuntada, o todavía no ha empezado el mes. Si te han pagado por adelantado, apúntalo a partir del día 1, cuando la cuota ya exista.</p>
<a class="btn alt big" href="${backHref}">Volver</a></div>`;
      }
      title = `¿Has cobrado ${m(v.total)} en efectivo de ${f.name}?`;
      text = `${v.lines.length > 1 ? `Son <b>${v.lines.length} cuotas</b> pendientes, y se apuntan todas.` : v.lines[0].first ? 'Es la <b>primera cuota</b>, por los días hasta el primer día 1.' : `Cuota ${esc(PERIOD[f.period].toLowerCase())}.`} Al confirmar queda apuntada como pagada en Stripe y ${esc(f.holder.split(' ')[0] || 'la familia')} recibe el recibo en <b>${esc(f.email)}</b>.`;
      extra = `<div class="sum">${v.lines.map((l) => `<div><span>${l.first ? 'Primera cuota' : 'Cuota'}, del ${esc(short(l.start))} al ${esc(short(l.end - 86400000))}</span><b>${esc(m(l.amount))}</b></div>`).join('')}
<div class="tot"><span>Total en efectivo</span><b>${esc(m(v.total))}</b></div></div>
<p class="note">Cuenta el dinero con la persona delante antes de confirmar. Un cobro apuntado no se borra desde aquí: si te equivocas, avisa a quien mantiene la web.</p>`;
      yes = 'Sí, cobrado: enviar el recibo';
      break;
    }
    case 'debit_fee': {
      const fee = x.fee ?? f.debit!.fee, first = f.holder.split(' ')[0] || 'la familia';
      title = `¿Añadir ${m(fee)} al próximo pago de ${f.name}?`;
      text = `El banco no pagó el recibo del <b>${esc(short(f.debit!.at))}</b>. Es el ${f.debit!.n}.º en 12 meses. Al confirmar, el gasto va en su próximo pago, en una línea aparte, y ${esc(first)} recibe <b>ahora mismo</b> un correo en <b>${esc(f.email)}</b> que se lo explica.`;
      extra = `<div class="sum"><div><span>Cuota, el ${esc(short(f.next))}</span><b>${esc(m(f.total))}</b></div><div><span>Lo que nos ha costado el recibo devuelto</span><b>${esc(m(fee))}</b></div>
<div class="tot"><span>Próximo pago</span><b>${esc(m(f.total + fee))}</b></div></div>
<p class="note">Si el error fue nuestro o del banco, vuelve atrás y pulsa «Lo asume el dojo». Se puede deshacer hasta que se haga ese pago: entonces la familia recibe otro correo que lo corrige.</p>`;
      yes = `Sí, añadir ${m(fee)} y enviar el correo`;
      break;
    }
    case 'to_cash':
      title = `¿Pasar a ${f.name} a pago en efectivo?`;
      text = `Desde el próximo <b>día 1</b> la cuota ya no se cobra sola: la familia la paga en el dojo del 1 al 5 de cada ${periodWordOf(f)} y recibe el recibo cuando la apuntes. Lo que ya pagaron con ${esc(f.method.toLowerCase() || 'tarjeta')} por los días que quedan se descuenta de esa primera cuota en efectivo.`;
      yes = 'Sí, pasar a efectivo';
      break;
    case 'to_card':
      title = `¿Pasar a ${f.name} a tarjeta o domiciliación?`;
      text = `La familia recibe en <b>${esc(f.email)}</b> un enlace para dar la tarjeta o la cuenta en la página de Stripe; tú no ves los datos. Desde el <b>día 5</b> siguiente la cuota se cobra sola ese día, descontando lo ya pagado en efectivo. Si aún deben algo en efectivo, el cambio espera a que lo apuntes.`;
      yes = 'Sí, enviar el enlace';
      break;
    case 'withdraw_dismiss':
      title = '¿Quitar el desistimiento de Pendiente?';
      text = 'Hazlo solo si la familia ha dicho que fue un error, o si ya lo habéis resuelto de otra forma. La cuota sigue como estaba y no se devuelve nada.';
      yes = 'Sí, quitarlo';
      break;
    case 'age':
      title = `¿Pasar a ${p!.first} a la cuota de 17 o más?`;
      text = `Desde el próximo cobro, el <b>${esc(short(f.next))}</b>. La familia recibe un correo que se lo explica, y se borra la fecha de nacimiento, que ya no hace falta.`;
      yes = 'Sí, aplicar y avisar';
      break;
    case 'sc_no':
      title = `¿El abono de ${p!.first} no es válido?`;
      text = `${esc(p!.first)} pasa a la cuota general, que vale en todos los espacios, desde el próximo cobro, el <b>${esc(short(f.next))}</b>. La familia recibe un correo con la cuota nueva.`;
      yes = 'Sí, pasar a la cuota general'; cls = 'warn';
      break;
    case 'cancel':
      title = `¿Dar de baja a ${f.name}?`;
      text = `Hazlo solo si la familia lo ha pedido. La cuota termina el <b>${esc(short(f.next))}</b>, al final del ${periodWordOf(f)} ya pagado: hasta entonces pueden seguir entrenando, y no se cobra nada más. La familia recibe un correo de confirmación.`;
      yes = 'Sí, dar de baja'; cls = 'warn';
      break;
    case 'resume':
      title = `¿Anular la baja de ${f.name}?`;
      text = `La cuota sigue, y el <b>${esc(short(f.next))}</b> se cobran ${esc(m(f.total))} como siempre.`;
      yes = 'Sí, la cuota sigue';
      break;
    default:
      return '';
  }
  const backHref = c.back === 'm' ? `/panel/miembros?id=${esc(f.id)}` : '/panel/';
  return `<div class="sheet" role="group" aria-labelledby="ask-h"><h1 id="ask-h">${esc(title)}</h1><p>${text}</p>${sum}${extra}
${actBtn(c, x.a, f.id, p ? p.slot : null, yes, `big ${cls}`, '')}
<a class="btn alt big" href="${backHref}">No, volver</a></div>`;
}

// ---------------------------------------------------------------------------
export function loginPage(step: 'email' | 'code', opts: { email?: string; error?: string } = {}): string {
  if (step === 'email') {
    return `<div class="login"><div class="card"><h1>Entrar en el panel de cuotas</h1>
<p>Escribe tu correo. Te enviamos un código de 6 cifras; no hay contraseña.</p>
${opts.error ? `<p class="err" role="alert">${esc(opts.error)}</p>` : ''}
<form method="post" action="/panel/entrar"><label for="email">Correo</label>
<input id="email" name="email" type="email" autocomplete="email" required value="${esc(opts.email ?? '')}">
<button class="btn big" type="submit">Enviar código</button></form></div>
<p class="note">Solo pueden entrar los correos de la asociación que están autorizados.</p></div>`;
  }
  return `<div class="login"><div class="card"><h1>Escribe el código</h1>
<p>Si <b>${esc(opts.email ?? '')}</b> está autorizado, acaba de recibir un correo con un código de 6 cifras. Caduca en 10 minutos.</p>
${opts.error ? `<p class="err" role="alert">${esc(opts.error)}</p>` : ''}
<form method="post" action="/panel/codigo"><input type="hidden" name="email" value="${esc(opts.email ?? '')}">
<label for="code">Código</label><input id="code" class="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required autofocus>
<button class="btn big" type="submit">Entrar</button></form>
<a class="again" href="/panel/entrar">No me ha llegado: volver a empezar</a></div>
<p class="note">Mira también en la carpeta de spam. Puedes pedir un código nuevo pasado un minuto.</p></div>`;
}

export function messagePage(title: string, text: string, link = '/panel/'): string {
  return `<div class="sheet"><h1>${esc(title)}</h1><p>${esc(text)}</p><a class="btn alt big" href="${link}">Volver al panel</a></div>`;
}

// ---------------------------------------------------------------------------
// Kept up to date with the panel: whoever adds or changes a button changes its
// answer here in the same commit, and says so under Novedades. Newest first,
// and the oldest go when there are more than six or so.
const NEWS: [string, string][] = [
  ['1 de enero', 'Las tres vistas de «Pendiente» se eligen ahora en un solo <b>selector redondeado</b>, como el del calendario de la web. Hacen lo mismo.'],
  ['1 de enero', 'El panel tiene ahora las mismas <b>letras, colores y esquinas</b> que la web y la app, y el texto que seleccionas se marca en amarillo. Nada cambia de sitio.'],
  ['31 de diciembre', 'Los <b>iconos</b> se han redibujado, todos con las puntas y las esquinas redondeadas. Cada botón hace lo mismo que antes.'],
  ['31 de diciembre', 'En el historial de una familia, todos los puntos van rellenos: negro, verde o rojo.'],
  ['31 de diciembre', 'El keikogi tiene ahora <b>tres pasos</b>: <b>Pedido</b> (lo has pedido), <b>Recibido</b> (ha llegado) y <b>Entregado</b> (se lo has dado). Ya no se muestra ni se espera ninguna fecha de entrega.'],
  ['31 de diciembre', 'El keikogi de regalo es <b>solo para altas nuevas</b>. Quien ya ha estado apuntado antes no lo recibe, tuviera la cuota que tuviera y haga el tiempo que haga. La web lo comprueba sola con la hoja de socios, y el correo de la inscripción te dice a quién no le toca.'],
  ['31 de diciembre', 'En el móvil, <b>Miembros</b> ya no se sale de la pantalla y el iPhone ya no amplía la página al escribir en un campo.'],
  ['31 de diciembre', 'El código para entrar tiene ahora un <b>máximo al día</b>: 5 desde la misma conexión y 20 por correo. Con entrar una vez basta: la sesión dura 30 días.'],
  ['31 de diciembre', '«Pendiente» tiene <b>tres vistas</b>, a prueba: por lugar, por urgencia y por persona. Se cambia con los tres botones de arriba a la derecha. Las tareas son las mismas.'],
  ['31 de diciembre', 'Arriba a la derecha ya no sale tu nombre, solo tu papel: <b>Superadmin</b> o <b>Admin</b>.'],
  ['2 de enero', 'El reparto con los instructores queda en el <b>50 %</b>, <b>descontadas las comisiones de Stripe</b>. Y cada mes tienen un <b>extracto</b> con cada pago de sus alumnos, para imprimir o guardar en PDF, en Dinero → Instructores.'],
  ['27 de diciembre', 'Quien ya es miembro y se inscribe con su enlace <b>durante enero</b>, aunque sea después del día 5, puede elegir cualquier cuota. La paga entera y cuenta <b>desde el 5 de enero</b> (desde el 1 si paga en efectivo), como si se hubiera inscrito a tiempo.'],
  ['27 de diciembre', 'Quien se inscribe en la web por primera vez <b>aparece solo</b> en el Registro de socios y en la app del dojo, unos minutos después. Si se parece a alguien que ya está, espera a que se revise. No le llega la invitación a la app hasta que dirección la envía desde su ficha.'],
  ['26 de diciembre', 'Nuevo en «Pendiente»: <b>Recibos devueltos</b>. Cada domiciliación que el banco no paga nos cuesta 3,50 €. La primera en 12 meses la asume el dojo; desde la segunda, un botón los <b>añade a su próximo pago y les escribe el correo</b>, y otro los deja a cargo del dojo. Los dos se pueden deshacer.'],
  ['26 de diciembre', 'Nuevo en «Pendiente»: <b>Ingresar efectivo</b>. Cuando está cobrado el efectivo del mes, desde el <b>día 5</b>, dice cuánto hay que llevar al banco y de quién es, y sigue ahí hasta que pulses <b>Ingresado</b>. Los meses sin efectivo no sale.'],
  ['26 de diciembre', 'El <b>día 1</b> llega un correo con quién tiene que pagar en efectivo, cuánto y el total. Si alguien debe dos meses, sale la suma de los dos.'],
  ['26 de diciembre', '<b>Dinero</b> tiene más detalle: un gráfico con filtros en el que cada mes se abre, las <b>Comisiones</b> de Stripe una a una, todos los <b>Movimientos</b> con su nombre, y una comprobación de que todo cuadra con Stripe.'],
  ['26 de diciembre', 'El botón <b>Pago enviado</b> está siempre a la vista en Dinero → Instructores. Se puede pulsar desde el día 15, y después descansa hasta el 15 siguiente.'],
  ['26 de diciembre', 'Nueva página <b>Dinero</b>: lo que Stripe ingresa en el banco el <b>día 10</b> de cada mes, lo cobrado mes a mes con tarjeta y en efectivo, y una previsión. Se apunta solo.'],
  ['26 de diciembre', 'Nueva página <b>Instructores</b>, dentro de Dinero: los alumnos de cada instructor, lo que ha entrado de ellos y lo que le toca. Desde el <b>día 15</b> de cada mes sale en «Pendiente» el importe exacto de cada uno. El primero es el 15 de enero, y ese día llega también un correo.'],
  ['25 de diciembre', 'Quien ya es miembro y se inscribe <b>con su enlace</b> no recibe otro keikogi, elija lo que elija: ya tiene el suyo. Los que ya salen en «Pendiente» sí se piden y se entregan: se les prometió al inscribirse.'],
  ['25 de diciembre', 'Quien se va una temporada puede tener la <b>cuota en pausa</b>: sigue siendo miembro y no paga. En el Registro de socios su estado es <b>pausado</b>, y en Transición sale así en vez de «No sigue».'],
  ['24 de diciembre', 'Cuando alguien elige <b>su idioma en la app del dojo</b>, los correos de su cuota pasan a ese idioma y queda escrito en el Registro de socios. No hace falta preguntarlo.'],
  ['24 de diciembre', 'Lo que se marca en la <b>app del dojo</b> también sale aquí, con el nombre de quien lo hizo y «en la app». Las dos listas son la misma: da igual dónde lo hagas.'],
  ['24 de diciembre', 'El keikogi sale en «Pendiente» <b>desde el día de la inscripción</b>, como «Por pedir». Pasa a <b>Pedido</b> cuando lo compras y a <b>Entregado</b> cuando se lo das. Los dos se pueden deshacer.'],
  ['24 de diciembre', 'Quien se inscribe por trimestre o por año dice cuánto mide. La altura llega en el correo de la inscripción, para pedir la talla, y no se guarda en ningún otro sitio.'],
  ['24 de diciembre', 'En la ficha de cada familia puedes <b>cambiar el idioma de los correos</b>.']
];

// `sup`: only for the maintainer, whose panel has one more page.
interface Faq { q: string; a: string; sup?: boolean }
const FAQ: [string, Faq[]][] = [
  ['El día a día', [
    { q: '¿Qué tengo que hacer, y cuándo?', a: `<ul>
<li><b>Una o dos veces por semana:</b> abre «Pendiente» y haz lo que salga. Si pone «Todo al día», has terminado.</li>
<li><b>Del día 1 al 5:</b> cobra las cuotas en efectivo en el dojo y márcalas con <b>Cobrado</b> en el momento. El día 1 te llega un correo con quién paga así y cuánto.</li>
<li><b>Desde el día 5:</b> si ha habido efectivo, llévalo al banco y pulsa <b>Ingresado</b>.</li>
<li><b>Día 5:</b> Stripe cobra solo las tarjetas y domiciliaciones. No tienes que hacer nada.</li>
<li><b>Día 6:</b> quien paga en efectivo y no ha pagado recibe un recordatorio y sale aquí como «Con retraso».</li>
<li><b>Día 10:</b> Stripe envía al banco lo cobrado con tarjeta y domiciliación. Lo ves en <b>Dinero</b>; no tienes que hacer nada.</li>
<li><b>Día 15:</b> paga a los instructores que tienen alumnos propios. El importe de cada uno sale en «Pendiente»; al hacer la transferencia, pulsa <b>Pago enviado</b>. El mes siguiente vuelve a salir.</li>
<li><b>Día 20:</b> te llega un resumen por correo con lo que siga pendiente.</li></ul>` },
    { q: 'Las tres vistas de «Pendiente»', a: `<p>Los tres botones de arriba a la derecha cambian solo <b>cómo se ordena</b> la lista: las tareas y los botones son los mismos. El panel recuerda la que elijas en ese aparato.</p>
<p><b>Por lugar:</b> a un lado lo que haces en el dojo (cobrar, recoger, comprobar y entregar) y al otro lo que haces en casa (banco, decidir y pedir).</p>
<p><b>Por urgencia:</b> primero lo que va con retraso o tiene fecha; debajo, lo que puede esperar.</p>
<p><b>Por persona:</b> una caja para cada persona o familia, con todo lo suyo.</p>
<p>En las tres, <b>En espera</b> (cerrado, abajo) guarda lo que todavía no tiene nada que pulsar.</p>` },
    { q: '¿Qué significa cada tarea de «Pendiente»?', a: `<p><b>Desistimiento:</b> alguien ha pedido su dinero dentro de los 14 días. Es lo primero que hay que resolver.</p>
<p><b>Efectivo:</b> familias que pagan en mano y tienen la cuota por pagar. Cuando te paguen, <b>Cobrado</b>.</p>
<p><b>Ingresar efectivo:</b> el dinero en mano de este mes ya está cobrado y hay que llevarlo al banco. Al hacerlo, <b>Ingresado</b>.</p>
<p><b>Recibo devuelto:</b> el banco no pagó una domiciliación por segunda vez en 12 meses, y hay que decidir quién paga los 3,50 €: <b>Añadir</b> o <b>Lo asume el dojo</b>.</p>
<p><b>Hoja:</b> cada persona que se inscribe en línea tiene que entregar además la hoja en papel, firmada. Cuando la tengas, pulsa <b>Recibida</b>.</p>
<p><b>Keikogi:</b> quien se ha inscrito por trimestre o por año y espera el suyo. Pone <b>Por pedir</b> hasta que lo compres y pulses <b>Pedido</b>; cuando llegue, <b>Recibido</b>; y cuando se lo des, <b>Entregado</b>.</p>
<p><b>Abono:</b> quien paga la cuota con abono del polideportivo tiene que enseñar el carné. Si es válido, <b>Comprobado</b>; si no, <b>No es válido</b>, y pasa a la cuota general.</p>
<p><b>Cumple 17:</b> aparece antes del cobro en que cambia la cuota. <b>Aplicar y avisar</b> la cambia y avisa a la familia.</p>
<p><b>Cobro que no ha pasado:</b> solo para que lo sepas; está en <b>En espera</b>. Stripe lo vuelve a intentar.</p>` },
    { q: 'Los keikogi: pedir y entregar', a: `<p>Quien se inscribe por primera vez <b>por trimestre o por año</b> recibe un keikogi. Son cuatro pasos:</p>
<ol><li><b>Se inscribe.</b> Aparece en «Pendiente» como <b>Por pedir</b>, y te llega un correo con su nombre y <b>cuánto mide</b>. La altura está solo en ese correo: no la busques aquí ni en la hoja de socios. Si falta, pregúntasela.</li>
<li><b>Lo pides</b> a la tienda y pulsas <b>Pedido</b>, en ese mismo correo, en «Pendiente» o en su ficha. Si lo pides y desiste en los 14 días, el keikogi se queda en el dojo.</li>
<li><b>Lo recibes</b> y pulsas <b>Recibido</b>.</li>
<li><b>Se lo das</b> y pulsas <b>Entregado</b>. Sale de la lista.</li></ol>
<p>Es uno por persona, solo en la primera inscripción. Quien ya había estado apuntado antes no aparece, aunque nunca tuviera uno: la web lo compara con la hoja de socios, y el correo de la inscripción te lo dice. Si es otra persona con el mismo nombre, o la apuntaste a mano en la hoja antes de que se inscribiera y es nueva, dáselo tú.</p>` },
    { q: '¿Cómo funciona el pago en efectivo?', a: `<p>Hay familias que pagan la cuota en mano, en el dojo, en lugar de con tarjeta o domiciliación. Pagan <b>del día 1 al 5</b> de cada mes (o trimestre, o año); la primera vez, en los 5 días después de inscribirse.</p>
<p>Cuando alguien te pague, cuenta el dinero con la persona delante y pulsa <b>Cobrado…</b>: en «Pendiente», en la línea de la familia, o en su ficha. Te enseña el importe, que sale de Stripe. Al confirmar queda apuntado y la familia recibe el recibo por correo. <b>No se puede deshacer desde aquí</b>: si te equivocas, avisa a info@.</p>
<p>Si pierden el recibo, abre su ficha y pulsa <b>Reenviar el último recibo</b>.</p>
<p>Si alguien te paga <b>antes del día 1</b>, guarda el dinero y apúntalo a partir del día 1, cuando la cuota ya exista.</p>
<p>Si pasa el día 5 sin pagar, la familia recibe un recordatorio el día 6 y sale como <b>Con retraso</b>. No se da de baja a nadie automáticamente: habla con la familia.</p>` },
    { q: 'Llevar el efectivo al banco', a: `<p>Cuando han pagado todos los que pagan en efectivo ese mes, o como tarde el <b>día 6</b>, sale en «Pendiente» <b>Ingresar efectivo</b>, y te llega un correo. Pone el importe exacto, de quién es cada parte y quién falta por pagar.</p>
<ol><li>Ingresa ese dinero en la cuenta de la asociación.</li><li>Pulsa <b>Ingresado</b>. Desaparece hasta el mes siguiente.</li></ol>
<p>Si alguien paga después, su dinero queda apuntado y entra en el ingreso del mes que viene. Si se ha devuelto algo en efectivo, ya está descontado. Un mes sin efectivo no sale nada.</p>
<p>Si lo pulsas por error, <b>Deshacer</b>: arriba, justo después, o durante dos semanas en «Hecho hace poco». También se puede hacer desde la app del dojo: es la misma lista.</p>` },
    { q: 'Me he equivocado al pulsar un botón', a: `<p>Una hoja recibida, un keikogi pedido, recibido o entregado, o un abono comprobado se pueden <b>deshacer siempre</b>, aunque los marcaras desde un correo:</p>
<ul><li>justo después, en el aviso de arriba: <b>Deshacer</b>;</li>
<li>durante dos semanas, al final de <b>Pendiente</b>, en «Hecho hace poco»;</li>
<li>en cualquier momento, en <b>Miembros</b>: abre a la persona y pulsa <b>Deshacer</b> debajo de su nombre.</li></ul>
<p>Vuelve a salir en Pendiente, la familia no recibe ningún correo, y en la historia queda apuntado quién lo hizo.</p>
<p>Los botones que cambian lo que paga una familia (abono no válido, 17 o más, baja) siempre piden confirmación antes, con los importes. Un cobro en efectivo o una devolución no se pueden deshacer desde aquí: avisa a info@.</p>` }
  ]],
  ['Las familias', [
    { q: '¿Cómo busco a alguien?', a: `<p>En <b>Miembros</b>, escribe parte del nombre, del apellido o del correo; no importan los acentos. Los botones de debajo filtran: con algo pendiente, cobros pendientes, efectivo, bajas, abono, antiguos.</p>
<p>Cada línea es una persona. Las que comparten una cuota salen juntas en un recuadro, con quien paga primero. Toca un nombre para abrir su ficha: cuota, teléfono, historia y todos los botones.</p>` },
    { q: 'Cambiar el idioma de los correos de una familia', a: `<p>Abre su ficha en <b>Miembros</b> y pulsa <b>Cambiar el idioma de los correos</b>. Desde ese momento les escribimos en el idioma nuevo.</p>
<p>También cambia solo cuando quien paga elige otro idioma en la app del dojo.</p>
<p>Los recibos los envía Stripe, que no tiene catalán: a las familias en catalán les llegan en español.</p>` },
    { q: 'Quieren pasar de efectivo a tarjeta, o al revés', a: `<p>Abre la familia en <b>Miembros</b> y usa el botón de abajo.</p>
<ul><li><b>A efectivo:</b> empieza el próximo día 1.</li>
<li><b>A tarjeta o domiciliación:</b> la familia recibe un enlace para dar sus datos en la página de Stripe; tú no los ves. Empieza el día 5 siguiente.</li></ul>
<p>Lo que ya hayan pagado se descuenta. Si cambian de idea antes de ese día, pulsa <b>Anular el cambio de forma de pago</b>.</p>` },
    { q: 'Alguien se va una temporada y volverá', a: `<p>Se le pone la <b>cuota en pausa</b>: sigue siendo miembro, conserva la app del dojo y no paga nada mientras esté fuera.</p>
<ol><li>Si tiene una cuota en curso, abre su ficha en <b>Miembros</b> y pulsa <b>Dar de baja al final del periodo</b>, para que no se le cobre más.</li><li>En el Registro de socios, pon <b>pausado</b> en la columna <code>estado</code>.</li><li>En la app del dojo, abre su ficha en Miembros y pulsa <b>Poner su cuota en pausa</b>.</li></ol>
<p>Cuando vuelva, se inscribe en la web con el mismo correo. La app le quita la pausa sola, y en Registro solo hay que aceptar que su estado pase a <b>activo</b>.</p>` },
    { q: 'Una familia quiere darse de baja', a: `<p>Pueden hacerlo ellos mismos desde <b>Mi cuota</b>; el enlace está en todos sus correos. Si te lo piden a ti, abre la familia en <b>Miembros</b> y pulsa <b>Dar de baja al final del periodo</b>. Siguen entrenando hasta esa fecha y no se cobra nada más. Mientras no llegue, puedes <b>Anular la baja</b>.</p>
<p>Si tienen cuota <b>trimestral o anual</b> y piden que les devolvamos los meses que no han empezado, pulsa en cambio <b>Baja ahora, devolviendo los meses no empezados</b>. El panel lo calcula como si hubieran pagado mes a mes, descuenta los keikogi que ya se les entregaron (a lo que costaron), te enseña el importe antes de confirmar, devuelve el dinero y les escribe. No hace falta que den explicaciones.</p>
<p>Si quieren <b>desistir</b> dentro de los 14 días y recuperar el dinero, es otra cosa: que usen el formulario de desistimiento de la web.</p>` },
    { q: 'Ha llegado un desistimiento', a: `<p>Aparece en <b>Pendiente</b>, y es lo primero que hay que resolver. Pulsa <b>Resolver…</b>: verás lo que se devuelve, ya calculado. Al confirmar se devuelve el dinero por el mismo medio de pago, la cuota termina y la familia recibe un correo con el importe. No hace falta entrar en Stripe.</p>
<p>El importe se calcula a la hora en que lo pidieron, así que no cambia aunque lo resuelvas otro día. Eso sí, hay que hacerlo antes de 14 días desde la solicitud.</p>
<p>Si llega pasados los 14 días, ya no es un desistimiento sino una baja: el panel te lo dice y te ofrece darles de baja al final del periodo.</p>` },
    { q: 'Alguien que se dio de baja quiere volver', a: `<p>Que se inscriba otra vez en la web, con el mismo correo. Su historia sigue junta, y en su ficha verás «Ya fue miembro». No recibe keikogi de regalo, tuviera la cuota que tuviera y haga el tiempo que haga. Las cuotas que terminaron están en <b>Miembros → Antiguos miembros</b>.</p>` },
    { q: 'Quieren añadir o quitar a alguien, o cambiar a trimestral o anual', a: `<p>Hay que recalcular la cuota de toda la familia, y de momento lo hace quien mantiene la web. Pásale el nombre de la familia y lo que piden.</p>` },
    { q: 'Los miembros de antes de 2027', a: `<p>Se pasan al sistema nuevo con un enlace personal que reciben por correo. En <b>Transición</b> ves quién lo ha hecho ya, a quién le falta y hasta cuándo tiene pagado cada uno; desde ahí puedes reenviar el enlace o marcar que alguien no sigue. La pestaña desaparece cuando hayan pasado todos.</p>
<p>Enero es un <b>mes de gracia</b>: quien se inscribe con su enlace después del día 5 paga entera la cuota que elija (mes, trimestre o año) y cuenta desde el 5 de enero, o desde el 1 si paga en efectivo.</p>` }
  ]],
  ['El dinero', [
    { q: '¿Cuándo llega el dinero al banco, y cuánto?', a: `<p>Stripe envía el <b>día 10</b> de cada mes a la cuenta de la asociación lo que ya está libre de tarjetas y domiciliaciones, sin sus comisiones. En <b>Dinero</b> ves los ingresos hechos, qué incluye cada uno, y los próximos.</p>
<p>No todo está libre a la vez. Un pago con <b>tarjeta</b> tarda unos 3 días laborables y una <b>domiciliación</b>, 6 o más. Por eso las tarjetas del día 5 suelen entrar en el ingreso del 10, y las domiciliaciones del día 5, en el siguiente. No falta nada.</p>
<p>Si el día 10 cae en fin de semana o festivo, llega el primer día laborable. En Stripe se queda siempre un mínimo de 10 €, por si hay que devolver algo.</p>
<p>El <b>efectivo</b> no pasa por ahí. Está en «Cobrado», junto a lo demás.</p>` },
    { q: '¿Cuánto se queda Stripe?', a: `<p>De cada cobro con <b>tarjeta</b>, el 1,5 % y 0,25 €. De cada <b>domiciliación</b>, 0,35 €, sea la cuota que sea. Y aparte, el 0,7 % por gestionar las cuotas. Enviar el dinero al banco no cuesta nada. Lo descuenta solo: no hay que pagar ninguna factura.</p>
<p>En <b>Dinero → Comisiones</b> está lo pagado de verdad, por tipo y por mes, y la lista de precios, con lo que cuesta una domiciliación devuelta o una tarjeta reclamada. Lo que una familia paga por un recibo devuelto sale aparte en cada mes, y no cuenta para la parte de los instructores.</p>` },
    { q: '¿Cómo sé que las cifras son las de Stripe?', a: `<p>El panel no guarda ninguna: las lee de Stripe cada vez que abres la página. Abajo, en <b>¿Cuadra con Stripe?</b>, suma todos los movimientos y los compara con el saldo, con cada ingreso y con los recibos de las cuotas. Si algo no cuadra, sale en rojo con la diferencia: avisa a info@.</p>
<p>Para buscar un pago, usa <b>Dinero → Movimientos</b>: por mes, por tipo y por forma de pago.</p>` },
    { q: '¿De dónde sale la previsión?', a: `<p>De las cuotas que hay hoy: cada una se vuelve a contar en su próxima fecha, sin las que ya tienen fecha de baja. Se le quitan las comisiones, según cómo paga cada uno, y la parte de los instructores.</p>
<p>No cuenta altas ni bajas futuras, ni a quien todavía paga la cuota antigua. Un mes con varias cuotas anuales sube mucho: no es que haya entrado gente.</p>` },
    { q: 'Cuánto se paga a cada instructor, y cuándo', a: `<p>Algunos instructores tienen <b>alumnos propios</b> y reciben una parte de lo que pagan: el <b>50 %</b>, una vez descontadas las comisiones de Stripe (las de la tarjeta o la domiciliación, y el 0,7 % por gestionar las cuotas; el efectivo no tiene). En <b>Dinero → Instructores</b> ves quiénes son sus alumnos, qué ha pagado cada uno y cuánto suma.</p>
<ol><li>El <b>día 15</b> te llega un correo, y sale en «Pendiente» una línea por instructor, con el importe exacto. Es la mitad de lo recibido de sus alumnos desde el día 15 del mes anterior hasta el 14, sin las comisiones.</li>
<li>Haz la transferencia desde el banco. El panel no mueve dinero.</li>
<li>Pulsa <b>Pago enviado</b>. Queda guardado en «Pagos hechos», con el detalle, y el botón descansa hasta el 15 siguiente. Si te equivocas, <b>Deshacer</b>.</li></ol>
<p>Una cuota trimestral o anual cuenta entera el mes en que se cobra. Si un pago llega más tarde (una domiciliación lenta, efectivo con retraso), cuenta para el mes siguiente. Si se devuelve dinero, se descuenta. En una familia solo cuenta la parte del alumno.</p>
<p>Cada mes hay un <b>extracto</b> por instructor, con cada pago, su fecha, su comisión y el total: está en su tarjeta y en «Pagos hechos». Ábrelo y pulsa <b>Imprimir o guardar en PDF</b> para dárselo.</p>
<p>Solo cuenta lo que se cobra por el sistema nuevo. Quien todavía tiene pagada la cuota antigua sale en la lista, sin importe.</p>
<p>Quién es alumno de quién se decide en el Registro de socios, en la columna <code>alumno_de</code>. Un instructor aparece en cuanto tiene un alumno. Los cambios conviene hacerlos antes del día 15: un pago ya marcado no se vuelve a calcular.</p>` },
    { q: 'Un cobro no ha pasado', a: `<p>La familia recibe un correo, y Stripe lo reintenta unos días después si el banco lo permite. Si al final no pasa, la cuota no se cancela sola: queda pendiente de pago. Si ves a la familia en el dojo, coméntaselo.</p>` },
    { q: 'El banco ha devuelto un recibo: ¿quién paga los 3,50 €?', a: `<p>Es lo que nos cobra Stripe por cada domiciliación que el banco no paga.</p>
<ul><li><b>La primera en 12 meses:</b> el dojo, siempre. No tienes que hacer nada.</li>
<li><b>Desde la segunda:</b> sale en «Pendiente» como <b>Recibo devuelto</b>, y eliges. <b>Añadir 3,50 €</b> los pone en su próximo pago, en una línea aparte, y le envía el correo que lo explica: es un solo botón, después de confirmar. <b>Lo asume el dojo</b> no cobra ni escribe a nadie.</li>
<li><b>Si el error fue nuestro o del banco,</b> lo asume el dojo. Es lo que dicen las condiciones.</li></ul>
<p>Los dos se pueden <b>deshacer</b> en la ficha de la familia, en Miembros, hasta su próximo pago. Si ya se le había escrito, recibe otro correo que lo corrige. Si no eliges nada antes de ese pago, lo asume el dojo.</p>
<p>Quien se da de baja no lo paga. Y a quien se inscribió antes de este cambio no le sale el botón hasta que pase un mes desde que se le avise.</p>` },
    { q: 'Alguien dice que ha pagado dos veces, o pide una devolución', a: `<p>Los pagos y las devoluciones se miran en Stripe: abre la familia y pulsa <b>Pagos y recibos en Stripe</b>. Si no lo ves claro, no toques nada y pregunta.</p>` }
  ]],
  ['El panel', [
    { q: '¿Qué correos me llegan?', a: `<p>Uno por cada inscripción (con la altura de quien recibe keikogi), otro cuando a alguien le toca ya el keikogi, uno por cada cobro fallido o baja, uno el día 1 con el efectivo por cobrar, otro cuando toca llevarlo al banco, uno el día 15 con lo que hay que pagar a los instructores, y un resumen el día 20 con lo que siga pendiente.</p>
<p>Los botones de esos correos hacen lo mismo que los del panel y valen 45 días. Si uno ha caducado, hazlo desde aquí.</p>` },
    { q: 'El código para entrar no llega', a: `<p>Mira en spam y espera un minuto antes de pedir otro. El código dura 10 minutos y solo llega a los correos autorizados de la asociación. Con cualquier otro la página dice lo mismo, pero no envía nada.</p><p>Hay un máximo al día (5 códigos desde la misma conexión y 20 por correo). Si ya no llega ninguno, espera a mañana o avisa a quien mantiene la web.</p>` },
    { q: 'El panel no se abre', a: `<p>Durante los partidos de LaLiga algunas compañías de internet bloquean direcciones que no tienen nada que ver con el fútbol, y a veces la nuestra. Prueba con los datos del móvil en lugar del wifi, o espera a que termine el partido. Los cobros siguen funcionando: no pasan por tu conexión.</p>` },
    { q: 'Tenerlo a mano en el móvil', a: `<p>En iPhone, abre el panel en Safari, toca <b>Compartir</b> y <b>Añadir a pantalla de inicio</b>. En Android, en Chrome, menú de los tres puntos y <b>Añadir a pantalla de inicio</b>.</p>` },
    { q: '¿Quién puede entrar en el panel?', a: `<p>Solo los correos autorizados de la asociación, con un código que llega por correo. Si usas un ordenador compartido, pulsa <b>Salir</b> al terminar.</p>` },
    { q: 'La página «Registro»', sup: true, a: `<p>Solo la ves tú. Compara la hoja «Registro de socios» con el panel cada pocos minutos y enseña lo que no coincide. En cada diferencia eliges si vale la hoja, si vale el panel, corriges a mano o la ignoras.</p>
<p>Dos cosas se escriben solas, y quedan en la Actividad. El <b>idioma</b>: el que alguien elige en la app, y el de la página de inscripción si la celda estaba vacía. Y la <b>fila de quien se inscribe</b>, unos minutos después, si nadie de la hoja se le parece. Si alguien se le parece o falta el apellido, espera aquí. En la hoja sale con «completar datos» en <code>revisar</code>.</p>
<p><b>Ficha en la app:</b> si a la app le falta la fecha de nacimiento, el nombre en japonés, la fecha de alta o el grado, lo toma de la hoja. Nunca cambia lo que ya tiene. Lo que alguien corrige en la app sale aquí, para pasarlo a la hoja con un botón.</p>
<p>Lo que va a la hoja se escribe en su próxima vuelta, en unos minutos. Al final de la página está la <b>Actividad</b>: todo lo que se ha pulsado, cuándo y quién.</p>
<p>Si dice «Sin noticias de la hoja», revisa los activadores del script en Google.</p>` }
  ]]
];

export function helpPage(sup = false): string {
  const groups = FAQ.map(([title, items], i) => `<section aria-labelledby="h-${i}"><h2 class="faqh" id="h-${i}">${esc(title)}</h2>
<div class="faq">${items.filter((x) => sup || !x.sup).map((x) => `<details><summary>${esc(x.q)}</summary><div>${x.a}</div></details>`).join('')}</div></section>`).join('');
  return `<h1 class="page">Ayuda</h1>
<section class="news" aria-labelledby="h-news"><h2 class="faqh" id="h-news">Novedades</h2>
<ul>${NEWS.map(([d, text]) => `<li><time>${esc(d)}</time><span>${text}</span></li>`).join('')}</ul></section>
${groups}`;
}

export const APP_JS = `(function(){
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[data-g]');
if(!a||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();var g=a.getAttribute('data-g'),v=a.getAttribute('data-v');
[].forEach.call(document.querySelectorAll('[data-g="'+g+'"]'),function(x){if(x.hasAttribute('data-p'))x.hidden=x.getAttribute('data-p')!==v;
else if(x.getAttribute('data-v')===v)x.setAttribute('aria-current','true');else x.removeAttribute('aria-current');});
var s=new URLSearchParams(location.search);s.set(g,v);history.replaceState(null,'','?'+s);see();});
function see(){[].forEach.call(document.querySelectorAll('.plotbox'),function(b){var c=b.querySelector('.col.now');
if(c&&b.scrollWidth>b.clientWidth&&!b.scrollLeft)b.scrollLeft=c.offsetLeft-b.clientWidth/3;});}see();
[].forEach.call(document.querySelectorAll('[data-print]'),function(b){b.addEventListener('click',function(){window.print();});});
[].forEach.call(document.querySelectorAll('form[data-auto]'),function(f){f.addEventListener('change',function(){f.submit();});});
var q=document.getElementById('q');if(!q)return;
var rows=[].slice.call(document.querySelectorAll('[data-search]'));
var groups=[].slice.call(document.querySelectorAll('.fam.group'));
var out=document.getElementById('shown');var none=document.querySelector('.none');
function fold(s){return s.normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase();}
q.addEventListener('input',function(){var v=fold(q.value.trim());var n=0;
rows.forEach(function(c){var ok=!v||c.getAttribute('data-search').indexOf(v)>-1;c.hidden=!ok;if(ok)n++;});
groups.forEach(function(g){g.hidden=!g.querySelector('.mem:not([hidden])');});
if(out)out.textContent=n+(n===1?' persona':' personas');if(none)none.hidden=n>0;});
})();`;

// ---------------------------------------------------------------------------
// /panel/registro — the maintainer's page (role `super`). The register sheet
// and the panel are compared, and every difference waits here for a decision:
// nothing moves on its own (Juanma, 20 December 2026).
// ---------------------------------------------------------------------------
type Reg = typeof import('../register.ts');
export interface RegisterView {
  sheet: string | null;
  csrf: string;
  review: import('../register.ts').Review;
  groups: Reg['GROUPS'];
  venues: Record<string, string>;
  langs: Record<string, string>;
  split: Reg['split'];
  activity: import('../actions.ts').Activity[];
  fams: Family[];
  names: Map<string, string>;
  flash: string | null;
  now: number;
}

const TR_TEXT: Record<string, string> = {
  tr_resend: 'Transición: enlace reenviado', tr_assisted: 'Transición: alta asistida', tr_leaving: 'Transición: no sigue',
  tr_back: 'Transición: sí sigue', tr_settled: 'Transición: deuda saldada', tr_date: 'Transición: fecha corregida',
  reg_sheet: 'Registro: como en la hoja', reg_panel: 'Registro: como en el panel', reg_edit: 'Registro: corregido a mano',
  reg_link: 'Registro: persona enlazada a su fila', reg_ignore: 'Registro: diferencia ignorada', reg_restore: 'Registro: diferencia vuelta a mostrar',
  cash_bank: 'Efectivo ingresado en el banco', cash_unbank: 'Efectivo: ingreso deshecho',
  ins_paid: 'Instructores: pago apuntado', ins_undo: 'Instructores: pago deshecho',
  reg_all_fees: 'Registro: cuota 2027 escrita en la hoja', reg_all_langs: 'Registro: idiomas que faltaban, escritos en la hoja', reg_app_lang: 'Registro: idioma elegido en la app', reg_web_lang: 'Registro: idioma de la inscripción', reg_auto_row: 'Registro: fila nueva por su inscripción', reg_all_app: 'Registro: datos de la app escritos en la hoja', signed_in: 'Entrada en el panel'
};

const when = (t: number, now: number) => {
  const d = madrid(t), n = madrid(now);
  const day = d.y === n.y && d.m === n.m && d.d === n.d ? 'hoy' : `${d.d}/${d.m}${d.y === n.y ? '' : `/${d.y}`}`;
  return `${day}, ${d.time}`;
};

const REG_FLASH: Record<string, [string, string]> = {
  ok: ['', 'Hecho. Lo que va a la hoja se escribe en su próxima vuelta, en unos minutos.'],
  gone: ['err', 'Esa diferencia ya no está: alguien la resolvió, o la hoja cambió. Revisa la lista.'],
  bad: ['err', 'No se ha podido hacer: revisa lo que has escrito.']
};

export function registerPage(v: RegisterView): string {
  const rv = v.review;
  const st = rv.snap;
  const age = st ? Math.round((v.now - st.at) / 60000) : null;
  const status = !st
    ? `<div class="banner info">${icon('info')}<span>La hoja aún no ha enviado nada. Falta instalar su script: <code>docs/membership/REGISTRO.md</code>.</span></div>`
    : age! > 30
      ? `<div class="banner bad">${icon('alert')}<span>Sin noticias de la hoja desde ${esc(when(st.at, v.now))}. Su script debería llamar cada cinco minutos: revisa sus activadores en Google.</span></div>`
      : `<div class="banner done">${icon('check')}<span>Hoja leída ${age! < 1 ? 'hace menos de un minuto' : `hace ${age} min`}. Llama cada cinco minutos y cuando alguien la edita.</span></div>`;
  const hidden = `<input type="hidden" name="csrf" value="${esc(v.csrf)}">`;
  const form = (d: string, choice: string, label: string, cls = 'alt', extra = '') =>
    `<form method="post" action="/panel/registro">${hidden}<input type="hidden" name="d" value="${esc(d)}"><input type="hidden" name="choice" value="${choice}">${extra}<button class="btn ${cls}" type="submit">${label}</button></form>`;
  const isoDay = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : /^\d{4}-\d{2}$/.test(s) ? `${s}-01` : '');

  const editor = (d: import('../register.ts').Diff) => {
    const id = `e-${d.id}`;
    let fields = '';
    switch (d.edit) {
      case 'name': {
        const sp = v.split(d.panel.split(' · ')[0] || d.sheet, d.given);
        fields = `<label>Nombre <input class="tin" name="nombre" value="${esc(sp.nombre)}" required autocomplete="off"></label>
<label>Apellidos <input class="tin" name="apellidos" value="${esc(sp.apellidos)}" required autocomplete="off"></label>`;
        break;
      }
      case 'email': fields = `<label>Correo <input class="tin wide" type="email" name="v" value="${esc(d.panel || d.sheet)}" required autocomplete="off"></label>`; break;
      case 'tel': fields = `<label>Teléfono <input class="tin" type="tel" name="v" value="${esc(d.panel || d.sheet)}" required autocomplete="off"></label>`; break;
      case 'date': fields = `<label>Fecha <input class="tin" type="date" name="v" value="${esc(isoDay(d.sheet) || isoDay(d.panel))}" required></label>`; break;
      case 'money': fields = `<label>Debe (€) <input class="tin" inputmode="decimal" name="v" value="${esc(d.sheet.replace(/[€\s]/g, ''))}" required pattern="[0-9]+([.,][0-9]{1,2})?" size="7"></label>`; break;
      case 'venue': fields = `<label>Centro <select class="tin" name="v">${Object.entries(v.venues).map(([k, l]) => `<option value="${k}"${l === d.panel ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`; break;
      case 'lang': fields = `<label>Idioma <select class="tin" name="v">${Object.entries(v.langs).map(([k, l]) => `<option value="${k}"${l === d.panel ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`; break;
      default: return '';
    }
    const what = d.kind === 'no_row' ? 'Añadir a la hoja con este nombre' : 'Guardar en los dos';
    return `<details class="fix"><summary>Editar</summary><form method="post" action="/panel/registro" id="${id}">${hidden}<input type="hidden" name="d" value="${esc(d.id)}"><input type="hidden" name="choice" value="edit">${fields}<button class="btn" type="submit">${what}</button></form></details>`;
  };
  const linker = (d: import('../register.ts').Diff) => d.candidates?.length
    ? `<details class="fix"><summary>Ya tiene fila</summary><form method="post" action="/panel/registro">${hidden}<input type="hidden" name="d" value="${esc(d.id)}"><input type="hidden" name="choice" value="link">
<label>Es la fila de <select class="tin" name="row">${d.candidates.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.id)})</option>`).join('')}</select></label><button class="btn" type="submit">Enlazar</button></form></details>` : '';

  const side = (label: string, val: string) => `<div><dt>${label}</dt><dd>${val ? esc(val) : '<i>vacío</i>'}</dd></div>`;
  const row = (d: import('../register.ts').Diff) => {
    const sheetBtn = d.kind === 'tr_new' ? 'Añadir a la transición' : d.kind === 'tr_gone' ? 'Marcar «No sigue»' : 'Usar lo de la hoja';
    const panelBtn = d.kind === 'no_row' ? 'Añadir fila a la hoja' : d.kind === 'fee' ? 'Escribir en la hoja' : d.kind.startsWith('app_') ? (d.sheet ? 'Usar lo de la app' : 'Escribir en la hoja') : 'Usar lo del panel';
    const btns = [
      d.can.includes('sheet') ? form(d.id, 'sheet', `${icon('sheet')}${sheetBtn}`) : '',
      d.can.includes('panel') ? form(d.id, 'panel', panelBtn) : '',
      d.can.includes('edit') ? editor(d) : '',
      d.can.includes('link') ? linker(d) : '',
      form(d.id, 'ignore', 'Ignorar', 'quiet')
    ].join('');
    return `<li class="task diff"><span class="av" aria-hidden="true">${esc(initials(d.who))}</span>
<div class="tx"><b><a href="${esc(d.href)}">${esc(d.who)}</a></b><span>${esc(d.label)}${d.row && !d.row.startsWith('+') ? ` · fila <code>${esc(d.row)}</code>` : ''}</span>
<dl class="vs">${side('Hoja', d.sheet)}${side(d.kind.startsWith('app_') ? 'App' : 'Panel', d.panel)}</dl>${d.note ? `<span class="note">${esc(d.note)}</span>` : ''}</div>
<div class="btns">${btns}</div></li>`;
  };

  const groups = v.groups.map((g, i) => {
    const ds = rv.diffs.filter((d) => g.kinds.includes(d.kind)).sort((a, b) => g.kinds.indexOf(a.kind) - g.kinds.indexOf(b.kind));
    if (!ds.length) return '';
    const all = g.kinds.includes('fee') && ds.length > 1
      ? `<div class="pb">${form('-', 'all_fees', `Escribir las ${ds.length} en la hoja`, '')}</div>` : '';
    // The sheet's language is empty for most: one press fills those in. Where
    // the sheet says a different language, that is a decision, line by line.
    const blank = ds.filter((d) => d.kind === 'lang' && !d.sheet).length;
    const langs = blank > 1 ? `<div class="pb">${form('-', 'all_langs', `Escribir en la hoja los ${blank} idiomas que le faltan`)}</div>` : '';
    const empty = ds.filter((d) => d.kind.startsWith('app_') && !d.sheet).length;
    const app = empty > 1 ? `<div class="pb">${form('-', 'all_app', `Escribir en la hoja los ${empty} datos que le faltan`)}</div>` : '';
    return `<section class="group" aria-labelledby="rg-d${i}"><div class="gh"><span class="ic paper">${icon('swap')}</span><div><h2 id="rg-d${i}">${esc(g.title)}</h2><p>${esc(g.sub)}</p></div><span class="cnt">${ds.length}</span></div>
${all}${langs}${app}<ul class="tasks tr">${ds.map(row).join('')}</ul></section>`;
  }).join('');
  const none = st && !rv.diffs.length
    ? `<div class="empty"><div class="okc">${icon('check')}</div><h2>La hoja y el panel dicen lo mismo</h2><p>No hay nada que revisar.</p></div>` : '';

  const queue = rv.ops.length
    ? `<ul class="tl">${rv.ops.map((o) => `<li><time>${esc(when(o.at, v.now))}</time><b>${esc(o.what)}</b> · ${o.op === 'set'
      ? `fila <code>${esc(o.id)}</code>, <code>${esc(o.col)}</code> = «${esc(o.value)}»`
      : `fila nueva: ${esc(`${o.row.nombre} ${o.row.apellidos}`)}`}</li>`).join('')}</ul>`
    : '<p class="none">Nada: la hoja tiene todo lo que se ha aceptado.</p>';
  const problems = st?.problems.length
    ? `<ul class="tl">${st.problems.map((p) => `<li class="${p.level === 'error' ? 'r' : ''}"><b>${esc(p.family)}</b> · ${esc(p.text)}</li>`).join('')}</ul>`
    : '<p class="none">Ninguno.</p>';
  const ignoredList = rv.hidden.length
    ? `<ul class="tasks tr">${rv.hidden.map((d) => `<li class="task"><span class="av" aria-hidden="true">${esc(initials(d.who))}</span><div class="tx"><b>${esc(d.who)}</b><span>${esc(d.label)} · hoja «${esc(d.sheet)}» · panel «${esc(d.panel)}»</span></div><div class="btns">${form(d.id, 'restore', 'Volver a mostrar')}</div></li>`).join('')}</ul>`
    : '';
  const famName = (s?: string) => (s ? v.fams.find((f) => f.id === s) : undefined);
  const acts = [...v.activity].reverse().slice(0, 80).map((e) => {
    const f = famName(e.s);
    const p = f && e.n ? f.people.find((x) => x.slot === e.n) : null;
    const text = TR_TEXT[e.a] ?? (ACT_TEXT[e.a as ActionKind] ? ACT_TEXT[e.a as ActionKind](p?.first ?? '') : e.a);
    const target = f ? famLink(f, e.a.startsWith('reg_') && e.who ? e.who : f.name) : e.who ? esc(e.who) : '';
    const by = e.by === 'email' ? 'desde el correo' : whoBy(v.names, e.by);
    return `<li><time>${esc(when(e.t, v.now))}</time><b>${esc(text)}</b>${target ? ` · ${target}` : ''}<small> · ${esc(by)}</small></li>`;
  }).join('');
  const fl = v.flash ? REG_FLASH[v.flash] : null;
  return `<h1 class="hello">Registro</h1>
<p class="sub">La hoja «Registro de socios» y el panel se comparan cada pocos minutos. Dos cosas se escriben solas: el idioma que cada persona elige, y la fila de quien se inscribe por primera vez y no se parece a nadie de la hoja. Todo lo demás espera aquí a que decidas qué vale, y entonces se escribe donde haga falta, en la hoja o en el panel.</p>
${fl ? `<div class="toast ${fl[0]}" role="status">${icon(fl[0] ? 'alert' : 'check')}<span>${esc(fl[1])}</span></div>` : ''}
${v.sheet ? `<p><a class="btn alt" href="${esc(v.sheet)}" target="_blank" rel="noopener noreferrer">${icon('sheet')}Abrir el Registro de socios<span class="sr"> (Google Sheets, en otra pestaña)</span></a></p>` : ''}
<section class="group" aria-labelledby="rg-sync"><div class="gh"><span class="ic sc">${icon('sync')}</span><div><h2 id="rg-sync">Por revisar</h2><p>Lo que la hoja y el panel no dicen igual.</p></div><span class="cnt">${rv.diffs.length}</span></div>${status}</section>
${none}${groups}
<div class="cols">
<section class="group" aria-labelledby="rg-q"><div class="gh"><span class="ic keikogi">${icon('swap')}</span><div><h2 id="rg-q">Por escribir en la hoja</h2><p>Aceptado aquí; la hoja lo escribe en su próxima vuelta.</p></div><span class="cnt">${rv.ops.length}</span></div>
<div class="pb">${queue}</div></section>
<section class="group" aria-labelledby="rg-p"><div class="gh"><span class="ic paper">${icon('alert')}</span><div><h2 id="rg-p">Avisos sobre la hoja</h2><p>Lo que la última lectura no pudo entender del todo.</p></div><span class="cnt">${st?.problems.length ?? 0}</span></div>
<div class="pb">${problems}</div></section>
${ignoredList ? `<section class="group" aria-labelledby="rg-i"><div class="gh"><span class="ic sc">${icon('info')}</span><div><h2 id="rg-i">Ignoradas</h2><p>Vuelven solas si la hoja o el panel cambian.</p></div><span class="cnt">${rv.hidden.length}</span></div>${ignoredList}</section>` : ''}
<section class="group" aria-labelledby="rg-a"><div class="gh"><span class="ic sc">${icon('list')}</span><div><h2 id="rg-a">Actividad</h2><p>Todo lo que se ha pulsado en el panel y en los correos, lo último arriba.</p></div></div>
<div class="pb">${acts ? `<ul class="tl">${acts}</ul>` : '<p class="none">Todavía nada.</p>'}</div></section>
</div>`;
}
