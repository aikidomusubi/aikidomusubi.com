// Running the transition: links, the personal emails and the reminders, on
// the schedule of docs/mockups/transicion.html. The daily job calls run();
// the panel calls the single-household actions.
//
// NOTHING GOES OUT UNTIL THE START DATE. `npm run roster -- start --at
// 2026-12-16` writes it, after every household's email has been read in the
// preview. From that morning the 08:00 job sends, per household, whatever
// src/roster.ts next() says is due, once:
//
//   switching in January       email 2 with the link
//   switching later            email 3, then email 4 with the link on the
//                              10th of their last paid month
//   link not used              a reminder 10 days after it, and another 3
//                              days before the switch month; never a third
import type { Env } from './env.ts';
import { url } from './data.ts';
import { log } from './http.ts';
import { createInvite, retire } from './invite.ts';
import { foldName } from './checkout.ts';
import * as R from './roster.ts';
import * as mail from './email/transition.ts';

// A new link for a household, replacing any earlier one. The first charge is
// the 5th of its switch month; the link works to the end of that month.
//
// `email` is for an assisted signup at the dojo by somebody the sheet has no
// address for (case K): checkout only accepts the address an invite was made
// for, so the address they give at the table becomes the household's.
export async function issueLink(env: Env, h: R.Household, now: number, email?: string): Promise<string> {
  if (!h.switchMonth) throw new Error('no switch month');
  if (email) h.email = email.trim().toLowerCase();
  if (!h.email) throw new Error('no email');
  if (h.inviteId) await retire(env, h.inviteId);
  const anchor = R.firstCharge(h.switchMonth);
  const { token, id, expires } = await createInvite(env, {
    email: h.email, name: h.name, lang: h.lang, proration: 'none',
    anchor: anchor > now + 3600_000 ? anchor : null,
    expires: Math.max(R.linkEnd(h.switchMonth), now + 14 * 86400000),
    roster: h.id,
    keikogi: h.people.filter((p) => p.keikogi).map((p) => foldName(`${p.given} ${p.family}`))
  });
  h.inviteId = id;
  h.linkExpires = expires;
  h.link = `${url('signup', h.lang, true, env.SITE_ORIGIN)}?invitacion=${encodeURIComponent(token)}`;
  return h.link;
}

// Whatever is due for this household now, sent and recorded. Returns what was
// sent, for the log and the command line.
export async function step(env: Env, h: R.Household, now: number, isStarted: boolean): Promise<R.Next> {
  const due = R.next(h, now, isStarted);
  if (!due) return null;
  if (due === 'situation_later') {
    await mail.deliver(env, h, mail.situationLater(h, h.lang), 'tr_situation_later');
    h.sent.situation = now;
    R.note(h, 'sistema', 'Correo «tu situación» enviado (periodo pagado en 2027)', now);
  } else if (due === 'situation_link' || due === 'turn') {
    const link = await issueLink(env, h, now);
    await mail.deliver(env, h, due === 'turn' ? mail.turn(h, h.lang, link) : mail.situationLink(h, h.lang, link), `tr_${due}`);
    if (due === 'situation_link') h.sent.situation = now;
    h.sent.link = now;
    h.status = 'linked';
    R.note(h, 'sistema', due === 'turn' ? 'Enlace enviado («te toca»)' : 'Correo «tu situación» enviado, con su enlace', now);
  } else if (due === 'reminder') {
    if (!h.link) return null;
    await mail.deliver(env, h, mail.reminder(h, h.lang, h.link), 'tr_reminder');
    h.sent.reminders.push(now);
    R.note(h, 'sistema', `Recordatorio ${h.sent.reminders.length} enviado`, now);
  }
  await R.put(env, h);
  return due;
}

export async function run(env: Env, now: number) {
  const at = await R.startAt(env);
  if (!at || now < at) return;
  let sent = 0;
  for (const h of await R.all(env)) {
    try {
      if (await step(env, h, now, true)) sent++;
    } catch (e) {
      log({ job: 'transition', household: h.id, outcome: 'error', error: (e as Error).message?.slice(0, 200) });
    }
  }
  if (sent) log({ job: 'transition', sent });
}
