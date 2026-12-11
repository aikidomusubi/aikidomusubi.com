// Invite links, for the members moving over from the bank remittance in
// January 2027 and for anybody the dojo wants to treat specially (spec 8.4).
//
// The link carries a signed token: { i: id, p: proration, a: first charge, x:
// expiry }. It carries no email. The email the invite was issued for is in KV
// under `invite:<id>`, and checkout refuses the invite with any other address.
// The token never carries a price: it only chooses a proration mode and,
// optionally, the 5th of the first Stripe charge.
//
// `a` is what stops a migrating member paying twice: the dojo issues the
// invite for the 5th of the first month it leaves them out of the bank
// remittance, so Stripe's first charge and the bank's last one cannot overlap.
import type { Env } from './env.ts';
import { randomId, sign, verify } from './crypto.ts';
import { get as rosterGet, put as rosterPut, note } from './roster.ts';

export interface InvitePayload { i: string; p: 'none' | 'create_prorations'; a?: number; x: number }
// `roster` is the transition household the link was made for (src/roster.ts);
// `keikogi` the folded names in it who joined after the offer appeared, and so
// get one with a quarter or a year (decision 3, 30 October 2026).
export interface InviteRecord { email: string; name?: string; lang?: string; created: number; used?: string; roster?: string; keikogi?: string[] }

export type InviteCheck =
  | { ok: true; id: string; proration: 'none' | 'create_prorations'; anchor: number | null; late: boolean; lateMonth: string | null; record: InviteRecord }
  | { ok: false; code: 'invite_invalid' | 'invite_expired' | 'invite_used' | 'invite_email' };

export async function createInvite(env: Env, o: {
  email: string; name?: string; lang?: string; proration?: 'none' | 'create_prorations'; anchor?: number | null; days?: number;
  expires?: number; roster?: string; keikogi?: string[];
}): Promise<{ token: string; id: string; expires: number }> {
  const id = randomId(9);
  const expires = o.expires ?? Date.now() + (o.days ?? 30) * 86400000;
  const days = Math.ceil((expires - Date.now()) / 86400000);
  const payload: InvitePayload = { i: id, p: o.proration ?? 'none', x: expires };
  if (o.anchor) payload.a = o.anchor;
  const record: InviteRecord = { email: o.email.trim().toLowerCase(), name: o.name, lang: o.lang, created: Date.now(),
    ...(o.roster ? { roster: o.roster } : {}), ...(o.keikogi?.length ? { keikogi: o.keikogi } : {}) };
  await env.KV.put(`invite:${id}`, JSON.stringify(record), { expirationTtl: days * 86400 + 30 * 86400 });
  return { token: await sign(payload, env.INVITE_SIGNING_KEY), id, expires };
}

export async function checkInvite(env: Env, token: string, email: string, now: number): Promise<InviteCheck> {
  const p = await verify<InvitePayload>(token, env.INVITE_SIGNING_KEY);
  if (!p || !p.i || (p.p !== 'none' && p.p !== 'create_prorations')) return { ok: false, code: 'invite_invalid' };
  if (!p.x || p.x < now) return { ok: false, code: 'invite_expired' };
  const raw = await env.KV.get(`invite:${p.i}`);
  if (!raw) return { ok: false, code: 'invite_invalid' };
  const rec = JSON.parse(raw) as InviteRecord;
  if (rec.used) return { ok: false, code: 'invite_used' };
  if (rec.email !== email.trim().toLowerCase()) return { ok: false, code: 'invite_email' };
  const anchor = p.a && p.a > now + 3600_000 ? p.a : null;
  // LATE: the first-charge day has gone by. Somebody switching in January who
  // signs up on the 12th pays the WHOLE of January the day they sign up, and
  // the plan they chose starts on the next 5th (decided 2026-12-11, and said
  // at the assembly of 10 December: "paga el mes de enero entero"). It used
  // to be Stripe's proration from the day of signup, which charged less the
  // later somebody came, the opposite of what the 5th is meant to encourage.
  // No proration: the month is one line of its own, added by checkout.ts.
  const late = !!p.a && !anchor;
  const lateMonth = late ? new Date(p.a!).toISOString().slice(0, 7) : null;
  return { ok: true, id: p.i, proration: late ? 'none' : p.p, anchor, late, lateMonth, record: rec };
}

// Spent on a completed checkout, not on the attempt: somebody who backs out of
// Stripe's page can use their link again.
export async function markUsed(env: Env, id: string, subscriptionId: string) {
  const raw = await env.KV.get(`invite:${id}`);
  if (!raw) return;
  const rec = JSON.parse(raw) as InviteRecord;
  rec.used = subscriptionId;
  await env.KV.put(`invite:${id}`, JSON.stringify(rec), { expirationTtl: 400 * 86400 });
  if (rec.roster) await signed(env, rec.roster, subscriptionId);
}

// A new link for the same household spends the old one, so only one works.
export async function retire(env: Env, id: string) {
  const raw = await env.KV.get(`invite:${id}`);
  if (!raw) return;
  const rec = JSON.parse(raw) as InviteRecord;
  if (rec.used) return;
  rec.used = 'replaced';
  await env.KV.put(`invite:${id}`, JSON.stringify(rec), { expirationTtl: 60 * 86400 });
}

// The details the signup page shows and fills in for an invite: who it is
// for and when their first new fee falls. Whoever holds the link already has
// the email it was sent to, so nothing here is news to them.
export async function inviteView(env: Env, token: string, now: number) {
  const p = await verify<InvitePayload>(token, env.INVITE_SIGNING_KEY);
  if (!p || !p.i || !p.x || p.x < now) return null;
  const raw = await env.KV.get(`invite:${p.i}`);
  if (!raw) return null;
  const rec = JSON.parse(raw) as InviteRecord;
  if (rec.used) return null;
  const h = rec.roster ? await rosterGet(env, rec.roster) : null;
  return {
    email: rec.email,
    hello: (h?.name || rec.name || '').split(' ')[0],
    first: p.a ?? null,
    paidUntil: h?.old.until ?? null,
    keikogi: !!rec.keikogi?.length,
    people: (h?.people ?? []).map((x) => ({
      given: x.given, family: x.family, cat: x.cat,
      by: x.bym ? Number(x.bym.slice(0, 4)) : null, bm: x.bym ? Number(x.bym.slice(5, 7)) : null
    }))
  };
}

async function signed(env: Env, rosterId: string, sub: string) {
  const h = await rosterGet(env, rosterId);
  if (!h) return;
  h.status = 'signed';
  h.sub = sub;
  note(h, 'sistema', 'Alta hecha con su enlace');
  await rosterPut(env, h);
}
