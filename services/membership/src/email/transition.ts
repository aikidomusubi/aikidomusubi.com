// The transition emails: one per household, each written from that
// household's own facts (src/roster.ts). Copy in _data/membership_emails.yml
// under `transition`; layout the same as every other member email.
//
//   situationLink   December, switching in January: what we have on record,
//                   what they will pay, and their link            (email 2)
//   situationLater  December, a period paid into 2027: what we have on
//                   record, and when their link will come          (email 3)
//   turn            the 10th of their last paid month: the link    (email 4)
//   reminder        the link again, at most twice                  (email 5)
//
// Signed by the treasurer and answered by admin@ (decision 5): an email about
// somebody's money reads better from a person than from an organisation.
import type { Env } from '../env.ts';
import { CATALOG, E, M, date, esc, list, money, t, type Lang } from '../data.ts';
import { Pricing } from '../pricing.ts';
import { addMonth, firstCharge, linkDay, linkEnd, monthStart, softDeadline, type Household } from '../roster.ts';
import { B, render, type Block } from './layout.ts';
import { send } from './send.ts';

const T = () => E.transition;

export const monthName = (ym: string, lang: Lang) => {
  const m = Number(ym.slice(5, 7));
  return (M.ui.months[lang]?.[m - 1] ?? M.ui.months.es[m - 1]) as string;
};
// "octubre de 2027", "October 2027", "2027年10月"
export const monthYear = (ym: string, lang: Lang) => {
  const y = ym.slice(0, 4);
  if (lang === 'ja') return `${y}年${Number(ym.slice(5, 7))}月`;
  if (lang === 'en') return `${monthName(ym, lang)} ${y}`;
  return `${monthName(ym, lang)} de ${y}`;
};
const lastDay = (h: Household) => (h.old.until ? Date.parse(`${h.old.until}T12:00:00Z`) : monthStart(h.switchMonth!) - 86400000);

// What the household pays from its switch, priced by the same engine as the
// signup page. Everybody on the general rate: the sports-centre rate needs the
// card shown at the dojo, so it is mentioned, never assumed.
export function newPrices(h: Household) {
  const members = h.people.map((p) => ({ cat: p.cat, rate: 'general' as const, venue: null }));
  const c = Pricing.compare(members, CATALOG);
  const tot = (k: string) => (c[k]?.available ? c[k].total ?? null : null);
  return { monthly: tot('monthly'), quarterly: tot('quarterly'), annual: tot('annual') };
}

function nowLine(h: Household, lang: Lang): string {
  const names = list(h.people.map((p) => esc(`${p.given} ${p.family}`.trim())), lang);
  const parts: string[] = [];
  if (h.old.amount != null && h.old.plan) parts.push(`${money(h.old.amount, lang)} ${t(T().plan[h.old.plan], lang)}`);
  if (h.old.method) parts.push(t(T().method[h.old.method], lang));
  return `<b>${esc(t(T().now_label, lang))}:</b> ${names}${parts.length ? ` · ${esc(parts.join(', '))}` : ''}.`;
}
function untilLine(h: Household, lang: Lang): string {
  return `<b>${esc(t(T().until_label, lang))}:</b> ${esc(date(lastDay(h), lang))}.`;
}
function pricesTable(h: Household, lang: Lang): Block {
  const p = newPrices(h);
  const rows: [string, string][] = [];
  if (p.monthly != null) rows.push([esc(t(T().row_monthly, lang)), money(p.monthly, lang)]);
  if (p.quarterly != null) rows.push([esc(t(T().row_quarterly, lang)), money(p.quarterly, lang)]);
  if (p.annual != null) rows.push([esc(t(T().row_annual, lang)), money(p.annual, lang)]);
  return B.table(rows);
}
function extras(h: Household, lang: Lang): Block[] {
  const out: Block[] = [];
  if (h.people.length > 1) out.push(B.p(esc(t(T().family, lang))));
  if (h.old.plan === 'halfyear') out.push(B.p(esc(t(T().halfyear, lang))));
  if (h.people.some((p) => p.keikogi)) out.push(B.p(esc(t(T().keikogi, lang))));
  if (h.people.some((p) => p.sc)) out.push(B.p(esc(t(T().sc, lang))));
  return out;
}
function practical(h: Household, lang: Lang): Block {
  const last = monthName(addMonth(h.switchMonth!, -1), lang);
  const items: string[] = [];
  if (h.old.method === 'remittance') items.push(esc(t(T().remittance, lang, { month: last })));
  if (h.old.method === 'transfer') items.push(esc(t(T().transfer, lang, { month: last })));
  items.push(esc(t(T().first, lang, { date: date(firstCharge(h.switchMonth!), lang, false) })));
  return B.dates(items);
}
function signature(lang: Lang): Block {
  const role = T().sign_role ? `${esc(t(T().sign_role, lang))} · ` : '';
  return B.p(`${esc(T().sign_name)}<br>${role}${esc(t({ es: '{org}' }, lang))}`);
}
const hello = (h: Household, lang: Lang) => B.p(esc(t(E.common.hello, lang, { name: h.name.split(' ')[0] || h.name })));

export interface Built { subject: string; kind: string; blocks: Block[] }

export function situationLink(h: Household, lang: Lang, link: string): Built {
  const w = T().situation_link;
  const month = monthName(h.switchMonth!, lang);
  return {
    subject: t(w.subject, lang), kind: t(T().kind_situation, lang),
    blocks: [
      hello(h, lang), B.h(t(w.heading, lang, { month })), B.p(esc(t(w.lead, lang))), B.p(esc(t(w.intro, lang))),
      B.box(`${nowLine(h, lang)}<br>${untilLine(h, lang)}`),
      B.h4(t(w.from_h, lang, { month })), pricesTable(h, lang), ...extras(h, lang),
      B.button(t(T().btn, lang), link),
      B.p(esc(t(T().before, lang, { date: date(softDeadline(h.switchMonth!), lang, false), end: date(linkEnd(h.switchMonth!), lang) })) +
        ' ' + esc(t(T().late, lang, { month: monthName(h.switchMonth!, lang) }))),
      practical(h, lang),
      B.p(esc(t(T().in_person, lang))), signature(lang)
    ]
  };
}

export function situationLater(h: Household, lang: Lang): Built {
  const w = T().situation_later;
  const p = newPrices(h);
  const prices = t(T().prices_or, lang, {
    monthly: money(p.monthly ?? 0, lang), quarterly: money(p.quarterly ?? 0, lang), annual: money(p.annual ?? 0, lang)
  });
  return {
    subject: t(w.subject, lang, { until: monthYear(h.old.until!.slice(0, 7), lang) }), kind: t(T().kind_situation, lang),
    blocks: [
      hello(h, lang), B.h(t(w.heading, lang)), B.p(esc(t(w.intro, lang))),
      B.box(`${nowLine(h, lang)}<br>${esc(t(w.covers, lang, { date: date(lastDay(h), lang) }))}`),
      B.p(esc(t(w.check, lang))),
      B.h4(t(w.what_h, lang)),
      B.dates([
        esc(t(w.link_on, lang, { date: date(linkDay(h.switchMonth!), lang) })),
        esc(t(w.from, lang, { date: date(monthStart(h.switchMonth!) + 43200000, lang), prices }))
      ]),
      ...(h.old.plan === 'halfyear' ? [B.p(esc(t(T().halfyear, lang)))] : []),
      B.p(esc(t(w.meanwhile, lang))), signature(lang)
    ]
  };
}

export function turn(h: Household, lang: Lang, link: string): Built {
  const w = T().turn;
  const month = monthName(h.switchMonth!, lang);
  const day = date(lastDay(h), lang, false);
  return {
    subject: t(w.subject, lang, { date: day }), kind: t(T().kind_turn, lang),
    blocks: [
      hello(h, lang), B.h(t(w.heading, lang)), B.p(esc(t(w.body, lang, { date: day, month }))),
      B.button(t(T().btn, lang), link),
      pricesTable(h, lang), ...extras(h, lang),
      B.p(esc(t(T().before, lang, { date: date(softDeadline(h.switchMonth!), lang, false), end: date(linkEnd(h.switchMonth!), lang) })) +
        ' ' + esc(t(T().late, lang, { month: monthName(h.switchMonth!, lang) }))),
      practical(h, lang), B.p(esc(t(T().in_person, lang))), signature(lang)
    ]
  };
}

export function reminder(h: Household, lang: Lang, link: string): Built {
  const w = T().reminder;
  return {
    subject: t(w.subject, lang), kind: t(T().kind_reminder, lang),
    blocks: [
      hello(h, lang), B.p(esc(t(w.body, lang, { month: monthName(h.switchMonth!, lang) }))),
      B.button(t(T().btn, lang), link),
      B.p(esc(t(T().late, lang, { month: monthName(h.switchMonth!, lang) }))),
      B.p(esc(t(w.ignore, lang))), signature(lang)
    ]
  };
}

export function rendered(env: Env, b: Built, lang: Lang) {
  return render(lang, b.kind, b.blocks, env.SITE_ORIGIN, false, env.ADMIN_EMAIL);
}

export async function deliver(env: Env, h: Household, b: Built, tag: string) {
  const { html, text } = rendered(env, b, h.lang);
  await send(env, { to: h.email, toName: h.name, subject: b.subject, html, text, tag, replyTo: env.ADMIN_EMAIL });
}
