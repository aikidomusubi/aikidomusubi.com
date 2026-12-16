// The morning report on the transition, to admin@ (asked for 16 December 2026):
// who moved to the new system with their link since the last run, and where
// everybody else stands.
//
// It runs from the daily job, after the transition's own emails. A day with
// nobody new sends nothing, so admin@ is not handed thirty identical emails a
// month; on Mondays it goes out regardless, so that a quiet week never looks
// the same as a broken report. Names only, as every admin email: no phones,
// no dates of birth, no payment details.
import type { Env } from './env.ts';
import { esc } from './data.ts';
import * as R from './roster.ts';
import { admin, B } from './email/admin.ts';

const DAY = 86400000;
const SIGNED = 'Alta hecha con su enlace';   // what invite.ts writes in the household's log

const month = (ym: string | null) => {
  if (!ym) return 'sin fecha';
  const [y, m] = ym.split('-').map(Number);
  return new Intl.DateTimeFormat('es', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)));
};
const weekday = (ms: number) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'Europe/Madrid' }).format(new Date(ms));
const signedAt = (h: R.Household) => {
  const e = [...h.log].reverse().find((l) => l.what === SIGNED);
  return e ? e.at : h.status === 'signed' ? 0 : null;
};

export async function report(env: Env, now: number) {
  const at = await R.startAt(env);
  if (!at || now < at) return;
  const hs = await R.all(env);
  if (!hs.length) return;

  // The window is the day since the last run; a little more than a day, so a
  // run that starts a few seconds late never drops an evening signup.
  const fresh = hs.filter((h) => h.status === 'signed' && (signedAt(h) ?? 0) > now - DAY - 3600000)
    .sort((a, b) => (signedAt(a) ?? 0) - (signedAt(b) ?? 0));
  const monday = weekday(now) === 'Mon';
  if (!fresh.length && !monday) return;

  const count = (s: R.Status) => hs.filter((h) => h.status === s).length;
  const signed = count('signed');
  const waiting = hs.filter((h) => h.status === 'linked')
    .sort((a, b) => (a.switchMonth ?? '').localeCompare(b.switchMonth ?? '') || a.name.localeCompare(b.name, 'es'));

  const blocks = [
    B.h(fresh.length ? `${fresh.length === 1 ? 'Una familia más' : `${fresh.length} familias más`} en el sistema nuevo` : 'Resumen de la semana'),
    B.big(`${signed} de ${hs.length}`),
    B.small('familias ya se han dado de alta con su enlace.')
  ];
  if (fresh.length) {
    blocks.push(B.h4('Desde ayer'), B.table(fresh.map((h) => [
      `${esc(h.name)}${h.people.length > 1 ? ` (+${h.people.length - 1})` : ''}`, `desde ${month(h.switchMonth)}`] as [string, string])));
  }
  blocks.push(B.h4('Cómo va'), B.table([
    ['Alta hecha', String(signed)],
    ['Con enlace, sin alta todavía', String(waiting.length)],
    ['Esperando su mes (aún sin enlace)', String(count('pending'))],
    ['Retenidas por una deuda', String(count('held'))],
    ['No siguen', String(count('leaving'))]
  ]));
  if (waiting.length) {
    blocks.push(B.h4('Tienen el enlace y no lo han usado'), B.table(waiting.map((h) => [
      esc(h.name),
      `${month(h.switchMonth)}${h.sent.reminders.length ? ` · ${h.sent.reminders.length === 1 ? '1 recordatorio' : `${h.sent.reminders.length} recordatorios`}` : ''}`] as [string, string])));
    blocks.push(B.small('Los recordatorios salen solos: 10 días después del enlace y 3 días antes de su mes. Si alguien prefiere hacerlo en persona, «Alta asistida» en la pestaña Transición.'));
  }
  blocks.push(B.button('Abrir la pestaña Transición', `${env.API_ORIGIN}/panel/transicion`));

  const subject = fresh.length
    ? `Cambio de cuotas: ${fresh.length === 1 ? `${fresh[0].name} ya está` : `${fresh.length} familias más`} · ${signed} de ${hs.length}`
    : `Cambio de cuotas: resumen semanal · ${signed} de ${hs.length}`;
  await admin(env, subject, 'Cambio de cuotas', blocks, 'transition_report');
}

