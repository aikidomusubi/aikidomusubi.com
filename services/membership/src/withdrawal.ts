// POST /withdrawal — the online withdrawal function (Directive (EU) 2023/2673,
// from 19 June 2026; spec 11.3).
//
// The person states their name, the email they signed up with and a sentence;
// they get an acknowledgement with the content, the date and the time; the
// dojo gets the request with a suggested refund. The dojo then settles it in
// the panel within 14 days (src/withdraw.ts): the moment of the request is
// stamped on the subscription as `withdrawal_at`, so the refund is always
// worked out at that moment, however late it is settled. Nothing is
// cancelled automatically: a withdrawal
// from an address that matches no membership still reaches the dojo, which
// is where a person who typed the wrong email needs it to go.
//
// NOTHING TYPED goes to an address that matches no membership: the form would
// post anybody's words to anybody's inbox, from the dojo. And only a FIRST
// notice from a real membership is unlimited. Everything else (no membership,
// or a repeat) is one a minute and twenty a day, so the form cannot use up the
// day's email.
//
// THE FIRST DATE STAYS. A second notice must not move `withdrawal_at` forward:
// the refund would shrink by the days in between.
import type { Env } from './env.ts';
import { M, date, esc, isLang, money, time, type Lang, url } from './data.ts';
import { dailyCap, fromSite, json, limited, log, readBody, redirect, tooSoon, wantsJson, page } from './http.ts';
import { stripe } from './stripe.ts';
import { refundFor } from './refund.ts';
import * as member from './email/member.ts';
import { admin, dashboard, B } from './email/admin.ts';
import type Stripe from 'stripe';

const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/;
const KNOWN = new Set(['lang', 'name', 'email', 'statement', 'website']);
const OTHERS_PER_DAY = 20;

// A link in the statement. Only a written-out address counts (http://, https://,
// www.), never a bare domain: a member who signed up with another address may
// well write "me inscribí con marta@gmail.com", and that request has to arrive.
export const LINK = /\bhttps?:\/\/|\bwww\./i;

export async function withdrawal(req: Request, env: Env, now = Date.now()): Promise<Response> {
  if (!fromSite(env, req)) return json(env, req, { error: 'origin' }, 403);
  if (await limited(env, req, 'withdrawal')) return json(env, req, { error: 'rate_limited' }, 429);
  const body = await readBody(req);
  if (!body || Object.keys(body).some((k) => !KNOWN.has(k))) return json(env, req, { error: 'generic' }, 400);
  const lang: Lang = isLang(body.lang) ? body.lang : 'es';
  if (body.website) return json(env, req, { error: 'generic' }, 422);

  const name = (body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const email = (body.email ?? '').trim().toLowerCase();
  const statement = (body.statement ?? '').replace(/\s+/g, ' ').trim().slice(0, 1500);
  const errors: { field: string; code: string }[] = [];
  if (!name) errors.push({ field: 'name', code: 'given_required' });
  if (!EMAIL.test(email) || email.length > 254) errors.push({ field: 'email', code: email ? 'email_invalid' : 'email_required' });
  if (!statement) errors.push({ field: 'statement', code: 'statement_required' });
  if (errors.length) {
    if (wantsJson(req)) {
      return json(env, req, { errors: errors.map((e) => ({ ...e, message: M.errors[e.code]?.[lang] ?? '' })) }, 422);
    }
    return page(lang, M.errors.error_page_title[lang], `<h1>${esc(M.errors.error_page_title[lang])}</h1>
<div class="err"><ul>${errors.map((e) => `<li>${esc(M.errors[e.code]?.[lang] ?? '')}</li>`).join('')}</ul></div>
<p>${esc(M.errors.error_page_back[lang])}</p>`, 422);
  }

  // Which membership, if any. Read-only: the dojo decides.
  let sub: Stripe.Subscription | null = null;
  let refund: Awaited<ReturnType<typeof refundFor>> | null = null;
  let firstAt = now;
  let repeat = false;
  try {
    const st = stripe(env);
    const customers = await st.customers.list({ email, limit: 5 });
    for (const c of customers.data) {
      const subs = await st.subscriptions.list({ customer: c.id, status: 'all', limit: 10 });
      sub = subs.data.find((s) => ['active', 'trialing', 'past_due', 'incomplete'].includes(s.status)) ?? null;
      if (sub) break;
    }
    if (sub) {
      const was = Date.parse(sub.metadata?.withdrawal_at ?? '');
      repeat = Number.isFinite(was) && was < now;
      if (repeat) firstAt = was;
      else await st.subscriptions.update(sub.id, { metadata: { withdrawal_at: new Date(now).toISOString() } });
      refund = await refundFor(st, sub.id, firstAt);
    }
  } catch (e) {
    log({ route: 'withdrawal', outcome: 'lookup_error', error: (e as Error).message?.slice(0, 120) });
  }

  // SELLING, NOT WITHDRAWING. The honeypot stops bots that fill in every field;
  // it cannot stop the ones that fill in only what a person sees, and those post
  // their pitch to any form they find (17 December 2026: a lead-generation
  // company, "I wrote this using the contact form on your website"). A request
  // that matches no membership AND carries a link is that, never a member: it
  // gets the same answer as a real one, so the bot learns nothing, and nothing
  // is sent, to the dojo or to the address it gave. Only the log keeps it.
  if (!sub && LINK.test(statement)) {
    log({ route: 'withdrawal', outcome: 'spam' });
    if (wantsJson(req)) return json(env, req, { receivedAt: now, date: date(now, lang), time: time(now) });
    return redirect(url('withdrawal_ok', lang, true, env.SITE_ORIGIN));
  }

  if ((!sub || repeat) && (await tooSoon(env, 'withdrawal-other') || await dailyCap(env, 'withdrawal-other', OTHERS_PER_DAY, now))) {
    log({ route: 'withdrawal', outcome: 'capped' });
    const message = M.errors.generic[lang];
    if (wantsJson(req)) return json(env, req, { errors: [{ field: 'form', code: 'generic', message }] }, 429);
    return page(lang, M.errors.error_page_title[lang], `<h1>${esc(M.errors.error_page_title[lang])}</h1>
<div class="err"><p>${esc(message)}</p></div>`, 429);
  }

  const refundBy = firstAt + 14 * 86400000;
  await member.withdrawalAck({ env, lang, to: email, toName: sub ? name : '', hello: sub ? name.split(' ')[0] : '' }, {
    atMs: now, name: sub ? name : '', email, statement: sub ? statement : '—', refundBy
  });

  const withinDays = sub ? Math.floor((firstAt - sub.created * 1000) / 86400000) : null;
  await admin(env, `Desistimiento: ${name}${sub ? '' : ' (correo sin cuota)'}`, 'Desistimiento', [
    B.h('Solicitud de desistimiento'),
    B.box(`${date(now, 'es')}, ${time(now)}<br>${esc(name)} · ${esc(email)}<br>«${esc(statement)}»`),
    B.p(sub
      ? `Cuota encontrada, creada hace ${withinDays} días${withinDays !== null && withinDays > 14 ? ' — <b>fuera del plazo de 14 días</b>: es una baja, no un desistimiento' : ''}. Devolución: <b>${money(refund?.total ?? 0, 'es')}</b> (lo pagado menos los días hasta ${repeat ? `el primer aviso, del ${date(firstAt, 'es')}` : 'hoy'}; no cambia aunque se resuelva otro día). Resuélvelo en el panel antes del ${date(refundBy, 'es')}: un botón devuelve el dinero, termina la cuota y escribe a la familia.`
      : 'No hay ninguna cuota activa con ese correo. Puede que se inscribiera con otro: contesta a esta persona.'),
    ...(sub ? [B.button('Resolver en el panel', `${env.API_ORIGIN}/panel/miembros?id=${sub.id}`),
      B.small(`O <a href="${dashboard(env, `subscriptions/${sub.id}`)}">en Stripe</a>.`)] : [])
  ], 'withdrawal');
  log({ route: 'withdrawal', outcome: sub ? 'matched' : 'unmatched' });

  if (wantsJson(req)) return json(env, req, { receivedAt: now, date: date(now, lang), time: time(now) });
  return redirect(url('withdrawal_ok', lang, true, env.SITE_ORIGIN));
}
