// How tall each person who is getting a keikogi is, on its way from the signup
// form to the notice the dojo gets, and no further (decided 24 December 2026).
//
// It is needed once, to order the right size. So it is never written in
// Stripe, whose metadata stays for years, nor in the register: it waits here
// under the signup's random id until the notice goes out, usually seconds, and
// is deleted then. A signup nobody finishes loses it by itself.
import type { Env } from './env.ts';
import type { Signup } from './validate.ts';
import { slots } from './meta.ts';

export type Heights = Record<string, number>;       // { m1: 172 }, by the metadata's slots
const key = (sid: string) => `kk:${sid}`;
const TTL = 3 * 86400;                              // as long as Stripe goes on retrying a webhook

// Only of those this signup gives a keikogi to.
export function heightsOf(s: Signup, keikogiDue: string | undefined): Heights {
  const due = slots(keikogiDue);
  return Object.fromEntries(s.members.flatMap((p, i) => (p.height && due.includes(`m${i + 1}`) ? [[`m${i + 1}`, p.height]] : [])));
}

export async function keepHeights(env: Env, sid: string, h: Heights) {
  if (Object.keys(h).length) await env.KV.put(key(sid), JSON.stringify(h), { expirationTtl: TTL });
}
export async function readHeights(env: Env, sid: string): Promise<Heights> {
  try { return JSON.parse((await env.KV.get(key(sid))) ?? '{}') as Heights; } catch { return {}; }
}
export const dropHeights = (env: Env, sid: string) => env.KV.delete(key(sid));
