// /panel/transicion — the treasurer's whole job during the transition, on one
// screen (docs/mockups/transicion.html, section 6): who has been told, who is
// in, who needs a word at the next class. The emails go out by themselves
// (src/transition.ts); this is where the exceptions are handled.
//
//   GET  /panel/transicion          the list, by switch month
//   POST /panel/transicion          one of the buttons below, then back
//
// Buttons, each a small form, as everywhere in the panel:
//   resend     a new link, and the email that carries it, now
//   assisted   a new link, opened here: the signup on whatever phone is to
//              hand, filled in from the sheet (case K takes an email first)
//   leaving    not continuing: nothing more is sent        · back: undo
//   settled    the old debt is paid: the household's emails resume
//   date       corrects the paid-until day, and with it the switch month
import type { Env } from '../env.ts';
import { esc, madrid, money } from '../data.ts';
import { log, readBody } from '../http.ts';
import * as R from '../roster.ts';
import { paused, snapshot } from '../register.ts';
import { issueLink, step } from '../transition.ts';
import { situationLink, turn, deliver } from '../email/transition.ts';
import { icon, initials } from './views.ts';
import type { Session } from './auth.ts';
import { activity } from '../actions.ts';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const monthTitle = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1][0].toUpperCase()}${MONTHS[Number(ym.slice(5, 7)) - 1].slice(1)} ${ym.slice(0, 4)}`;
const dShort = (ms: number) => { const d = madrid(ms); return `${d.d} ${MONTHS[d.m - 1].slice(0, 3)}`; };
const dIso = (s: string) => { const [y, m, d] = s.split('-').map(Number); return `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`; };
const METHOD: Record<string, string> = { remittance: 'domiciliación', cash: 'efectivo', transfer: 'transferencia', '': '' };
const PLAN: Record<string, string> = { monthly: 'mensual', quarterly: 'trimestral', halfyear: 'semestral', annual: 'anual', '': '' };

function form(csrf: string, a: string, h: string, label: string, cls = 'alt', ic = '', extra = '') {
  return `<form method="post" action="/panel/transicion"><input type="hidden" name="csrf" value="${esc(csrf)}">
<input type="hidden" name="a" value="${a}"><input type="hidden" name="h" value="${esc(h)}">${extra}
<button class="btn ${cls}" type="submit">${ic ? icon(ic) : ''}${esc(label)}</button></form>`;
}

function line(h: R.Household, ice: boolean): string {
  const bits: string[] = [];
  if (h.status === 'held') bits.push(`Debe ${money(h.owes, 'es')} · enlace retenido`);
  if (h.status === 'leaving') bits.push(ice ? 'Cuota en pausa: sigue siendo miembro y no paga mientras esté fuera' : 'No sigue');
  if (!h.email) bits.push('Sin correo');
  if (h.sent.link) bits.push(`enlace el ${dShort(h.sent.link)}`);
  else if (h.sent.situation) bits.push(`avisado el ${dShort(h.sent.situation)}`);
  h.sent.reminders.forEach((r) => bits.push(`recordado el ${dShort(r)}`));
  if (h.old.plan || h.old.amount != null) {
    bits.push(`${PLAN[h.old.plan]}${h.old.amount != null ? ` ${money(h.old.amount, 'es')}` : ''}${h.old.method ? `, ${METHOD[h.old.method]}` : ''}`);
  }
  if (h.old.until) bits.push(`pagado hasta ${dIso(h.old.until)}`);
  if (h.switchMonth && h.switchMonth > '2027-01' && !h.sent.link && h.status === 'pending') bits.push(`enlace el 10 ${MONTHS[Number(R.addMonth(h.switchMonth, -1).slice(5, 7)) - 1].slice(0, 3)}`);
  return bits.join(' · ');
}

function row(h: R.Household, csrf: string, now: number, ice: boolean): string {
  const names = h.people.map((p) => p.given).join(', ');
  const btns: string[] = [];
  const soon = h.switchMonth && now >= R.linkDay(h.switchMonth) - 40 * 86400000;
  if (h.status === 'held') btns.push(form(csrf, 'settled', h.id, 'Saldado, enviar enlace', '', 'check'));
  if ((h.status === 'pending' || h.status === 'linked') && h.email && soon) btns.push(form(csrf, 'resend', h.id, h.status === 'linked' ? 'Reenviar enlace' : 'Enviar enlace', 'alt', 'mail'));
  if (h.status === 'pending' || h.status === 'linked' || h.status === 'held') {
    const mail = h.email ? '' : '<label class="sr" for="em-' + esc(h.id) + '">Correo</label><input id="em-' + esc(h.id) + '" class="tin" type="email" name="email" placeholder="correo de quien paga" required>';
    btns.push(form(csrf, 'assisted', h.id, 'Alta asistida', 'alt', 'people', mail));
    btns.push(form(csrf, 'leaving', h.id, 'No sigue', 'alt'));
  }
  if (h.status === 'leaving') btns.push(form(csrf, 'back', h.id, 'Sí sigue', 'alt'));
  if (h.status !== 'signed') {
    btns.push(`<details class="fix"><summary>Corregir fecha</summary>${form(csrf, 'date', h.id, 'Guardar', '', '',
      `<label for="d-${esc(h.id)}">Pagado hasta</label><input id="d-${esc(h.id)}" class="tin" type="date" name="until" value="${esc(h.old.until ?? '')}" required>`)}</details>`);
  }
  return `<li class="task"><span class="av" aria-hidden="true">${esc(initials(h.name || h.key))}</span>
<div class="tx"><b>${esc(h.name || h.key)}${h.people.length > 1 ? ` (${h.people.length})` : ''}</b>${h.people.length > 1 ? `<span>${esc(names)}</span>` : ''}<span>${esc(line(h, ice))}</span>${h.notes ? `<span class="note">${esc(h.notes)}</span>` : ''}</div>
<div class="btns">${btns.join('')}</div></li>`;
}

export const FLASH: Record<string, string> = {
  resend: 'Enlace nuevo enviado. El anterior ya no sirve.',
  leaving: 'Apuntado: no sigue. No recibirá más correos.',
  back: 'Hecho: vuelve a la lista y recibirá sus correos.',
  settled: 'Saldado. Su enlace sale hoy o en su fecha.',
  date: 'Fecha corregida.',
  error: 'No se ha podido hacer. Vuelve a probar; si sigue sin funcionar, avisa a quien mantiene la web.'
};

export async function transitionPage(env: Env, user: Session, now: number, flash: string | null, focus: string | null = null): Promise<string> {
  const hs = await R.all(env);
  if (flash === 'assisted') {
    const h = hs.find((x) => x.id === focus);
    if (h?.link) {
      return `<h1 class="hello">Alta asistida</h1><div class="empty"><div class="okc">${icon('people')}</div><h2>${esc(h.name || h.key)}</h2>
<p>La inscripción se abre con sus datos ya puestos. Revísalos con la familia, elegid periodo y forma de pago, y terminad.</p>
<p><a class="btn big" href="${esc(h.link)}" rel="noreferrer">Abrir su inscripción</a></p></div>
<p><a class="back" href="/panel/transicion">${icon('left')}Volver a Transición</a></p>`;
    }
    flash = 'error';
  }
  const start = await R.startAt(env);
  // The register says who is on pause; nothing about it is kept here.
  const ids = new Set((await snapshot(env))?.rows.filter(paused).map((r) => r.id) ?? []);
  const ice = (h: R.Household) => h.status === 'leaving' && h.people.some((p) => p.row && ids.has(p.row));
  const cold = hs.filter(ice).length;
  const n = (s: R.Status) => hs.filter((h) => h.status === s).length;
  const later = hs.filter((h) => h.status === 'pending' && h.switchMonth && h.switchMonth > '2027-01').length;
  const toast = flash && FLASH[flash] ? `<div class="toast${flash === 'error' ? ' err' : ''}" role="${flash === 'error' ? 'alert' : 'status'}">${icon(flash === 'error' ? 'alert' : 'check')}<span>${esc(FLASH[flash])}</span></div>` : '';
  if (!hs.length) {
    return `${toast}<h1 class="hello">Transición</h1><div class="empty"><div class="okc">${icon('info')}</div><h2>Todavía no hay lista</h2>
<p>Cuando la lista de socios actual esté cargada (<code>npm run roster -- import</code>), aquí estará cada familia con su fecha de paso al sistema nuevo.</p></div>`;
  }
  const open = hs.filter((h) => h.status !== 'signed');
  const months = [...new Set(open.map((h) => h.switchMonth ?? '—'))].sort();
  const groups = months.map((ym) => {
    const items = open.filter((h) => (h.switchMonth ?? '—') === ym)
      .sort((a, b) => ['held', 'linked', 'pending', 'leaving'].indexOf(a.status) - ['held', 'linked', 'pending', 'leaving'].indexOf(b.status));
    const title = ym === '—' ? 'Sin fecha de pago' : monthTitle(ym);
    const sub = ym === '—' ? 'Falta «pagado hasta»: corrígelo para que reciban su correo.' :
      ym === '2027-01' ? 'Pasan en enero: enlace con el correo de diciembre.' : `Enlace el 10 de ${MONTHS[Number(R.addMonth(ym, -1).slice(5, 7)) - 1]}.`;
    const todo = items.filter((h) => h.status !== 'leaving').length;
    return `<section class="group" aria-labelledby="t-${esc(ym)}"><div class="gh"><span class="ic sc">${icon('people')}</span>
<div><h2 id="t-${esc(ym)}">${esc(title)}</h2><p>${esc(sub)}</p></div><span class="cnt" aria-label="${todo} sin alta">${todo}</span></div>
<ul class="tasks tr">${items.map((h) => row(h, user.csrf, now, ice(h))).join('')}</ul></section>`;
  }).join('');
  const signed = hs.filter((h) => h.status === 'signed');
  const startLine = start
    ? (now >= start ? `Los correos salen solos desde el ${dShort(start)}.` : `Los correos empiezan el ${dShort(start)}. Hasta entonces no sale nada.`)
    : 'Aún no hay fecha de inicio: no sale ningún correo hasta que se fije (npm run roster -- start).';
  return `${toast}<h1 class="hello">Transición</h1>
<p class="sub">${esc(startLine)}</p>
<ul class="stats" aria-label="Resumen">
<li class="stat"><b>${n('signed')}</b><span>ya en el sistema nuevo</span></li>
<li class="stat"><b>${n('linked')}</b><span>con enlace, sin alta</span></li>
<li class="stat"><b>${later}</b><span>con periodo pagado en 2027</span></li>
<li class="stat"><b>${n('leaving') - cold}</b><span>no siguen</span></li>${cold ? `<li class="stat"><b>${cold}</b><span>${cold === 1 ? 'cuota en pausa' : 'cuotas en pausa'}</span></li>` : ''}</ul>
<div class="cols">${groups}</div>
${signed.length ? `<section class="group"><div class="gh"><span class="ic sc">${icon('check')}</span><div><h2>Ya de alta</h2><p>Están en Miembros como cualquier otra cuota.</p></div><span class="cnt">${signed.length}</span></div>
<p class="done-list">${esc(signed.map((h) => h.name || h.key).join(' · '))}</p></section>` : ''}
<p class="help">${icon('info')}<span>«Alta asistida» abre la inscripción de esa familia en este dispositivo, ya rellenada: úsalo cuando alguien pida ayuda en el dojo. Las mensualidades de diciembre siguen por el banco como siempre.</span></p>`;
}

export async function transitionAct(req: Request, env: Env, user: Session): Promise<{ to: string }> {
  const body = await readBody(req);
  if (!body || body.csrf !== user.csrf) return { to: '/panel/transicion?r=error' };
  const h = await R.get(env, body.h ?? '');
  if (!h) return { to: '/panel/transicion?r=error' };
  const now = Date.now();
  const who = user.name || user.email.split('@')[0];
  try {
    switch (body.a) {
      case 'resend': {
        if (!h.email || !h.switchMonth) throw new Error('nothing to send');
        const link = await issueLink(env, h, now);
        const built = h.switchMonth === '2027-01' || h.sent.situation == null ? situationLink(h, h.lang, link) : turn(h, h.lang, link);
        await deliver(env, h, built, 'tr_resend');
        h.sent.link = now; h.sent.reminders = []; h.status = 'linked';
        if (!h.sent.situation) h.sent.situation = now;
        R.note(h, who, 'Enlace reenviado desde el panel', now);
        break;
      }
      case 'assisted': {
        const email = (body.email ?? '').trim();
        if (!h.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Error('no email');
        await issueLink(env, h, now, h.email ? undefined : email);
        if (h.status === 'pending' || h.status === 'held') h.status = 'linked';
        h.sent.link ??= now;
        R.note(h, who, 'Alta asistida abierta en el panel', now);
        await R.put(env, h);
        await activity(env, { t: now, a: 'tr_assisted', by: user.email, h: h.id, who: h.name || h.key });
        log({ route: 'panel/transicion', action: 'assisted', household: h.id, outcome: 'done' });
        // Not a redirect: the panel's form-action policy allows only itself,
        // and a browser applies that to where a form's answer redirects.
        // The page shows a button to the link instead.
        return { to: `/panel/transicion?r=assisted&h=${h.id}` };
      }
      case 'leaving':
        h.status = 'leaving';
        R.note(h, who, 'Marcado: no sigue', now);
        break;
      case 'back':
        h.status = h.inviteId ? 'linked' : 'pending';
        R.note(h, who, 'Marcado: sí sigue', now);
        break;
      case 'settled':
        h.owes = 0;
        h.status = 'pending';
        R.note(h, who, 'Deuda saldada', now);
        await R.put(env, h);
        await activity(env, { t: now, a: 'tr_settled', by: user.email, h: h.id, who: h.name || h.key });
        // Whatever is due goes now, rather than tomorrow morning.
        const start = await R.startAt(env);
        if (start != null && start <= now) await step(env, h, now, true);
        log({ route: 'panel/transicion', action: 'settled', household: h.id, outcome: 'done' });
        return { to: '/panel/transicion?r=settled' };
      case 'date': {
        const until = body.until ?? '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new Error('bad date');
        const was = h.old.until;
        h.old.until = until;
        const sw = R.switchMonth(until)!;
        h.switchMonth = sw < '2027-01' ? '2027-01' : sw;
        R.note(h, who, `Pagado hasta: ${was ?? '—'} → ${until}`, now);
        break;
      }
      default:
        throw new Error('unknown action');
    }
    await R.put(env, h);
    await activity(env, { t: now, a: `tr_${body.a}`, by: user.email, h: h.id, who: h.name || h.key });
    log({ route: 'panel/transicion', action: body.a, household: h.id, outcome: 'done' });
    return { to: `/panel/transicion?r=${encodeURIComponent(body.a ?? '')}` };
  } catch (e) {
    log({ route: 'panel/transicion', action: body.a, household: h.id, outcome: 'error', error: (e as Error).message?.slice(0, 200) });
    return { to: '/panel/transicion?r=error' };
  }
}
