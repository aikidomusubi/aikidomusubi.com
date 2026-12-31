// POST /checkout — a validated signup in, a Stripe Checkout Session out (spec 6).
//
// Stateless: nothing is stored here. The Customer and the Subscription Stripe
// creates are the record, and the household travels in the subscription's
// metadata (src/meta.ts).
import type Stripe from 'stripe';
import type { Env } from './env.ts';
import { CATALOG, M, date, esc, isoDay, money, periodName, periodUnit, t, url, type Lang } from './data.ts';
import { randomId, sha256 } from './crypto.ts';
import { encodeMember, members, type Meta } from './meta.ts';
import { Pricing } from './pricing.ts';
import { checkInvite, createInvite } from './invite.ts';
import * as Roster from './roster.ts';
import { errorPage, fromSite, json, limited, log, readBody, redirect, wantsJson } from './http.ts';
import { stripe, priceIds, paymentConfig } from './stripe.ts';
import { toMember, unknownFields, validate, type FieldError, type Signup } from './validate.ts';
import { welcome } from './webhook.ts';
import { heightsOf, keepHeights } from './height.ts';
import { everyMember, formerRow, type Row } from './register.ts';

const LIVE_STATUSES = new Set(['active', 'trialing', 'past_due', 'unpaid', 'incomplete']);

function fail(env: Env, req: Request, lang: Lang, errors: FieldError[], status = 422) {
  if (wantsJson(req)) {
    return json(env, req, {
      errors: errors.map((e) => ({
        field: e.field, code: e.code,
        message: t(M.errors[e.code] ?? M.errors.generic, lang, { url: esc(url('contact', lang, true, env.SITE_ORIGIN)) })
      }))
    }, status);
  }
  return errorPage(lang, errors, env.SITE_ORIGIN);
}

export async function checkout(req: Request, env: Env, now = Date.now()): Promise<Response> {
  if (!fromSite(env, req)) return json(env, req, { error: 'origin' }, 403);
  if (await limited(env, req, 'checkout')) return fail(env, req, 'es', [{ field: 'form', code: 'rate_limited' }], 429);

  const body = await readBody(req);
  if (!body) return fail(env, req, 'es', [{ field: 'form', code: 'generic' }], 400);
  const unknown = unknownFields(body);
  if (unknown.length) {
    log({ route: 'checkout', outcome: 'unknown_fields', count: unknown.length });
    return fail(env, req, 'es', [{ field: 'form', code: 'generic' }], 400);
  }
  // The honeypot: a field no person sees. Filled in means a bot; it gets the
  // same answer a person with a server problem would, and nothing is created.
  if ((body.website ?? '') !== '') {
    log({ route: 'checkout', outcome: 'honeypot' });
    return fail(env, req, 'es', [{ field: 'form', code: 'generic' }], 422);
  }

  const v = validate(body, now);
  if (!v.ok) return fail(env, req, v.lang, v.errors);
  const s = v.value;

  // Invites: a proration mode and, maybe, the 5th of the first charge.
  let proration: 'none' | 'create_prorations' = env.PUBLIC_PRORATION === 'none' ? 'none' : 'create_prorations';
  let anchor = Pricing.nextAnchor(now);
  let inviteId: string | null = null;
  let grace: { start: number; anchor: number } | null = null;
  if (s.invite) {
    const inv = await checkInvite(env, s.invite, s.email, now);
    if (!inv.ok) return fail(env, req, s.lang, [{ field: 'email', code: inv.code }]);
    proration = inv.proration;
    if (inv.anchor) anchor = inv.anchor;
    inviteId = inv.id;
    // Past their first day, while the link works: any plan, paid whole and
    // counted from that day, as if they had signed up in time.
    grace = Pricing.grace(inv.first, now, s.method === 'cash', CATALOG.periods[s.period].months);
    if (grace) { anchor = grace.anchor; proration = 'create_prorations'; }
  } else {
    // A member who is still to move over, coming in without the link they were
    // sent: charged, and asked for nothing, as if they had used it.
    const h = await unlinked(env, s);
    if (h) {
      // Their link is not due yet: they have paid beyond it, and Stripe takes
      // no first charge date that far ahead.
      if (h.status !== 'linked' && now < Roster.linkDay(h.switchMonth!)) {
        log({ route: 'checkout', outcome: 'member_early', household: h.id });
        return fail(env, req, s.lang, [{ field: 'email', code: 'member_early' }]);
      }
      const first = Roster.firstCharge(h.switchMonth!);
      if (!h.inviteId) {
        h.inviteId = (await createInvite(env, { email: h.email, name: h.name, lang: h.lang, proration: 'none', anchor: first, roster: h.id, days: 60 })).id;
        await Roster.put(env, h);
      }
      inviteId = h.inviteId;
      if (first > now + 3600_000) { anchor = first; proration = 'none'; }
      grace = Pricing.grace(first, now, s.method === 'cash', CATALOG.periods[s.period].months);
      if (grace) { anchor = grace.anchor; proration = 'create_prorations'; }
      log({ route: 'checkout', outcome: 'member_without_link', household: h.id });
    }
  }

  const sid = s.sid || randomId(12);
  const lang = s.lang;
  const result = Pricing.price({ period: s.period, members: s.members.map(toMember) }, CATALOG);

  // Local development without Stripe: the flow ends at the thank-you page.
  if (env.ENVIRONMENT === 'dev' && !env.STRIPE_SECRET_KEY) {
    const to = url('thanks', lang, true, env.SITE_ORIGIN);
    return wantsJson(req) ? json(env, req, { url: to, dev: { lineItems: result.lineItems, total: result.total } }) : redirect(to);
  }

  try {
    const st = stripe(env);

    // One active membership per email: a second signup would be a second
    // subscription at full price and the family discount would be lost.
    // A former member coming back is the same Customer again, so their whole
    // history stays in one place, and nobody who was a member before is
    // promised a keikogi (the terms, section 14: a first enrolment only).
    const customers = await st.customers.list({ email: s.email, limit: 10 });
    //
    // NOBODY HAS PROVED this email is theirs, unless they came with an invite
    // sent to it. So without one a past Customer is used again only under the
    // same name, and nothing on it is overwritten: otherwise anybody who knew a
    // former member's email could rename them and change their phone.
    const holderName = `${s.holder.given} ${s.holder.family}`;
    let reuse: Stripe.Customer | null = null;
    const past: Row[] = [];
    for (const c of customers.data) {
      const subs = await st.subscriptions.list({ customer: c.id, status: 'all', limit: 20 });
      if (subs.data.some((x) => LIVE_STATUSES.has(x.status))) {
        log({ route: 'checkout', sid, outcome: 'existing_subscription' });
        return fail(env, req, lang, [{ field: 'email', code: 'existing' }]);
      }
      for (const old of subs.data) past.push(...pastPeople(old, c, s.email));
      if (s.invite || foldName(c.name ?? '') === foldName(holderName)) reuse ??= c;
    }

    const stripeLocale = t(M.stripe_locale, lang) as 'es' | 'en' | 'ja';
    const customerParams = {
      name: holderName,
      email: s.email,
      ...(s.phone ? { phone: s.phone } : {}),
      preferred_locales: [t(M.stripe_locale, s.mailLang)],
      metadata: { source: 'signup', signup_id: sid, lang: s.mailLang }
    };
    // A test clock lets the whole year of a membership be run in minutes
    // (docs/membership/SETUP.md, step 5). Never in live mode.
    const clock = env.ENVIRONMENT === 'test' && env.TEST_CLOCK ? { test_clock: env.TEST_CLOCK } : {};
    const customer = reuse
      ? await st.customers.update(reuse.id, s.invite ? customerParams
        : { metadata: customerParams.metadata, ...(s.phone && !reuse.phone ? { phone: s.phone } : {}) })
      // Keyed on the details as well as the submission, so a retry with a
      // corrected name is a new request rather than a refused one.
      : await st.customers.create({ ...customerParams, ...clock },
          { idempotencyKey: `cust-${sid}-${(await sha256(JSON.stringify(customerParams))).slice(0, 16)}` });

    const ids = await priceIds(st, result.lineItems.map((l) => l.lookupKey));
    const former = new Set<number>();
    if (s.period !== 'monthly' && !inviteId) {
      // Stripe knows past memberships under this email; the sheet knows every
      // member there has been, whatever address they use now.
      const everyone = await everyMember(env);
      if (!everyone.length) log({ route: 'checkout', sid, outcome: 'no_register' });
      s.members.forEach((p, i) => {
        const birth = p.birth ? `${p.birth.y}-${String(p.birth.m).padStart(2, '0')}` : null;
        if (formerRow([...past, ...everyone], { name: `${p.given} ${p.family}`, birth, email: s.email, phone: s.phone }, now)) former.add(i + 1);
      });
    }
    const meta = metadata(s, result.perMember, sid, now, inviteId, former);
    // The day the first period counts from, when it is before the signup: early
    // leavers, withdrawals and the emails read it (src/leave.ts, src/refund.ts).
    if (grace) meta.grace = isoDay(grace.start);
    // Not in the metadata, which stays: see src/height.ts. Losing it must not
    // lose a signup; the notice then says to ask.
    await keepHeights(env, sid, heightsOf(s, meta.keikogi_due)).catch((e) => log({ route: 'checkout', sid, outcome: 'height_error', error: (e as Error).message?.slice(0, 200) }));
    const total = result.total;
    const unit = periodUnit(s.period, stripeLocale);
    const withdrawBy = Pricing.withdrawalDeadline(now);
    const vars = {
      first: date(anchor, stripeLocale), amount: money(total, stripeLocale), unit,
      start: grace ? date(grace.start, stripeLocale) : '',
      withdraw: date(withdrawBy, stripeLocale), url: url('terms', lang, true, env.SITE_ORIGIN)
    };

    // Cash: no Checkout page. The subscription is made here, sending its
    // invoices instead of charging them, renewing on the 1st; the family pays
    // at the dojo and the panel marks each invoice paid (src/cash.ts). The
    // terms were accepted on our own form, recorded in `terms_at`.
    if (s.method === 'cash') {
      meta.method = 'cash';
      const cashAnchor = grace ? grace.anchor : inviteId && firstOfMonth(anchor) > now + 3600000 ? firstOfMonth(anchor) : Pricing.nextAnchor(now, Pricing.CASH.day);
      const params = cashParams({
        customer: customer.id,
        items: result.lineItems.map((l) => ({ price: ids[l.lookupKey], quantity: l.quantity })),
        anchorMs: cashAnchor, proration, from: grace && grace.start < now ? grace.start : null,
        description: t(M.stripe.description, stripeLocale, { period: periodName(s.period, stripeLocale), people: peopleWord(s.members.length, stripeLocale) }).slice(0, 500),
        metadata: meta
      });
      const key = `cash-${sid}-${(await sha256(JSON.stringify(params))).slice(0, 16)}`;
      const sub = await st.subscriptions.create(params, { idempotencyKey: key });
      log({ route: 'checkout', sid, outcome: 'cash', sub: sub.id });
      // What checkout.session.completed does for a card: the confirmation to
      // the family and the notice to the dojo. A failure here must not lose
      // the signup, which exists.
      await welcome(env, st, sub.id, false).catch((e) => log({ route: 'checkout', sid, outcome: 'welcome_error', error: (e as Error).message?.slice(0, 200) }));
      const to = url('thanks', lang, true, env.SITE_ORIGIN) + (inviteId ? '#efectivo-socio' : '#efectivo');
      return wantsJson(req) ? json(env, req, { url: to }) : redirect(to);
    }

    const params: Stripe.Checkout.SessionCreateParams = {
      mode: 'subscription',
      customer: customer.id,
      client_reference_id: sid,
      line_items: result.lineItems.map((l) => ({ price: ids[l.lookupKey], quantity: l.quantity })),
      payment_method_configuration: await paymentConfig(st, env.KV, env.ENVIRONMENT),
      billing_address_collection: 'auto',
      customer_update: { address: 'auto' },
      locale: stripeLocale,
      consent_collection: { terms_of_service: 'required' },
      custom_text: {
        submit: { message: t(grace ? M.stripe.submit_late : proration === 'none' ? M.stripe.submit_none : M.stripe.submit, stripeLocale, vars).slice(0, 1200) },
        terms_of_service_acceptance: { message: t(M.stripe.terms, stripeLocale, vars).slice(0, 1200) }
      },
      subscription_data: {
        billing_cycle_anchor: Math.floor(anchor / 1000),
        proration_behavior: proration,
        description: t(M.stripe.description, stripeLocale, { period: periodName(s.period, stripeLocale), people: peopleWord(s.members.length, stripeLocale) }).slice(0, 500),
        metadata: meta
      },
      allow_promotion_codes: false,
      // #socio: the thank-you page for a current member, without the paper form.
      success_url: url('thanks', lang, true, env.SITE_ORIGIN) + (inviteId ? '#socio' : ''),
      cancel_url: url('signup', lang, true, env.SITE_ORIGIN) + '#volver',
      expires_at: Math.floor(now / 1000) + 30 * 60 + 60
    };

    // The same submission twice (a double click, a retry after a slow network)
    // gets the same session back; a changed one gets a new session.
    const open = async (p: Stripe.Checkout.SessionCreateParams) => st.checkout.sessions.create(p,
      { idempotencyKey: `co-${sid}-${(await sha256(JSON.stringify({ ...p, expires_at: 0 }))).slice(0, 16)}` });
    const session = grace ? await wholeFee(st, open, params, result.lineItems, ids, grace, CATALOG.periods[s.period].months, now) : await open(params);
    log({ route: 'checkout', sid, outcome: 'session', session: session.id });
    return wantsJson(req) ? json(env, req, { url: session.url }) : redirect(session.url!);
  } catch (e) {
    const msg = (e as Error).message ?? '';
    // The usual cause in test mode is a TEST_CLOCK that does not exist in this
    // Stripe account, or one that already has its three customers.
    log({ route: 'checkout', sid, outcome: /test.?clock/i.test(msg) ? 'test_clock_problem' : 'error', error: msg.slice(0, 200) });
    return fail(env, req, lang, [{ field: 'form', code: 'generic' }], 502);
  }
}

// The subscription a cash signup creates. Exported for the tests: it is the
// whole of what makes a membership "cash" in Stripe.
export function cashParams(o: {
  customer: string; items: { price: string; quantity: number }[]; anchorMs: number;
  proration: 'none' | 'create_prorations'; description: string; metadata: Meta;
  from?: number | null;
}): Stripe.SubscriptionCreateParams {
  return {
    customer: o.customer,
    items: o.items,
    // A current member past their first day: the membership starts on that day,
    // so the first invoice is the whole fee of the plan.
    ...(o.from ? { backdate_start_date: Math.floor(o.from / 1000) } : {}),
    collection_method: 'send_invoice',
    // Stripe's own due date, a little after ours, so a payment made on the
    // 5th is never "overdue" in Stripe. The panel and the reminders use the
    // dojo's rule (src/cash.ts), not this.
    days_until_due: Pricing.CASH.firstDays + 1,
    billing_cycle_anchor: Math.floor(o.anchorMs / 1000),
    proration_behavior: o.proration,
    description: o.description,
    metadata: o.metadata
  };
}

// A card or a bank debit in the days of grace: today's charge is the whole fee.
// Checkout cannot start a membership in the past. It charges the days from today
// to the next charge, so the days already gone are added as a line of their own.
// Stripe rounds each line by itself: the total is read back and, if it is not
// the fee to the cent, the line is corrected and the session made again.
async function wholeFee(st: Stripe, open: (p: Stripe.Checkout.SessionCreateParams) => Promise<Stripe.Checkout.Session>,
  params: Stripe.Checkout.SessionCreateParams, lines: { lookupKey: string; quantity: number; unitAmount: number }[],
  ids: Record<string, string>, grace: { start: number; anchor: number }, months: number, now: number): Promise<Stripe.Checkout.Session> {
  const cents = lines.map((l) => Math.round(l.unitAmount * 100) * l.quantity);
  const full = cents.reduce((a, b) => a + b, 0);
  const share = Math.min(1, (grace.anchor - now) / (grace.anchor - Pricing.addMonths(grace.anchor, -months)));
  let gone = full - cents.reduce((a, c) => a + Math.round(c * share), 0);
  const pr = await st.prices.retrieve(ids[lines[0].lookupKey]);
  const product = typeof pr.product === 'string' ? pr.product : pr.product.id;
  const withGone = () => open(gone > 0
    ? { ...params, line_items: [...params.line_items!, { price_data: { currency: 'eur', product, unit_amount: gone }, quantity: 1 }] }
    : params);
  const first = await withGone();
  if (first.amount_total == null || first.amount_total === full) return first;
  gone += full - first.amount_total;
  return withGone();
}

// An invite's first charge is a 5th; a cash membership renews on the 1st of
// the same month instead.
const firstOfMonth = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), Pricing.CASH.day, 8, 0, 0); };

function peopleWord(n: number, lang: 'es' | 'en' | 'ja') {
  if (lang === 'ja') return `${n}名`;
  if (lang === 'en') return n === 1 ? '1 person' : `${n} people`;
  return n === 1 ? '1 persona' : `${n} personas`;
}

// The household of somebody who pays the old way still and signs up with no
// link. Their email AND one of their names, so that a new child of a member,
// signed up by the same parent, is still a new member.
export async function unlinked(env: Env, s: Pick<Signup, 'email' | 'members'>): Promise<Roster.Household | null> {
  const email = s.email.trim().toLowerCase();
  const names = new Set(s.members.map((p) => foldName(`${p.given} ${p.family}`)));
  return (await Roster.all(env)).find((h) => h.email === email && !!h.switchMonth
    && (h.status === 'pending' || h.status === 'linked' || h.status === 'held')
    && h.people.some((p) => names.has(foldName(`${p.given} ${p.family}`)))) ?? null;
}

export const foldName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// The people of a membership Stripe remembers, as rows like the sheet's. One
// whose first payment never went through was never a member.
function pastPeople(sub: Stripe.Subscription, c: Stripe.Customer, email: string): Row[] {
  if (sub.status === 'incomplete_expired') return [];
  return members(sub.metadata ?? {}).map((m) => ({
    nombre: m.name, apellidos: '', nacimiento: m.bym ?? '', email_de_quien_paga: email, telefono: c.phone ?? ''
  }));
}

export function metadata(s: Signup, priced: { slot: number; kind: 'full' | 'family' | 'sc' }[], sid: string, now: number, inviteId: string | null,
  former: Set<number> = new Set()): Meta {
  const iso = new Date(now).toISOString();
  // The keikogi is a gift on a FIRST enrolment. `former` numbers the people who
  // were members before (formerRow in src/register.ts). And whoever comes with an
  // invite is a member already: they had theirs when they joined. So an
  // invited signup carries none, with no exceptions (decided 25 December
  // 2026). There was one, for people who joined from 1 October; a membership
  // that already carries its keikogi from then keeps it.
  const gift = s.period !== 'monthly' && !inviteId;
  const meta: Meta = {
    catalog_version: CATALOG.version,
    period: s.period,
    lang: s.mailLang,
    signup_id: sid,
    holder: s.holder.slot ? `m${s.holder.slot}` : 'other',
    hello: s.holder.given.slice(0, 100),
    terms_version: String(M.terms_version),
    terms_at: iso,
    early_start_at: iso,
    adult_at: iso,
    withdraw_by: new Date(Pricing.withdrawalDeadline(now)).toISOString().slice(0, 10),
    keikogi: gift ? 'due' : '',
    keikogi_due: '',
    // The paper enrolment form, one per person, signed. Not for an existing
    // member moving over by invite: the dojo has theirs.
    paper_due: ''
  };
  if (s.minors) meta.guardian_at = iso;
  if (inviteId) meta.invite_id = inviteId;
  const keikogiSlots: string[] = [], noGift: string[] = [];
  // Members are renumbered 1..n in the order given: the form's slot numbers
  // can have gaps (person 2 removed, person 3 kept), the metadata does not.
  s.members.forEach((p, i) => {
    const n = i + 1;
    const kind = priced[i].kind;
    Object.assign(meta, encodeMember({
      slot: n, name: `${p.given} ${p.family}`, cat: p.cat, rate: p.rate, kind, venue: p.venue,
      sc: p.rate === 'sc' ? 'pending' : null,
      bym: p.birth ? `${p.birth.y}-${String(p.birth.m).padStart(2, '0')}` : null
    }));
    if (gift) (former.has(n) ? noGift : keikogiSlots).push(`m${n}`);
    if (s.holder.slot === p.slot) meta.holder = `m${n}`;
  });
  meta.keikogi_due = keikogiSlots.join(',');
  // Who this membership gives a keikogi to, fixed at signup. keikogi_due
  // shrinks as they are handed over; the difference is what has been given,
  // which a refund for leaving early has to know (src/leave.ts).
  meta.keikogi_for = keikogiSlots.join(',');
  if (!keikogiSlots.length) meta.keikogi = '';
  // Who gets none because they were a member before: the confirmation and the
  // dojo's notice say so.
  if (noGift.length) meta.keikogi_no = noGift.join(',');
  if (!inviteId) meta.paper_due = s.members.map((_, i) => `m${i + 1}`).join(',');
  return meta;
}
