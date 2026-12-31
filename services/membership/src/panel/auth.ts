// Signing in to the panel: an email address, a six-digit code sent to it, and
// a session cookie. No password to remember or to leak.
//
// Only the addresses in PANEL_USERS can get a code (decided 15 October 2026:
// admin@ and info@, the dojo's own mailboxes). Anybody else is told exactly
// what an allowed address is told, so the form says nothing about who is on
// the list.
//
// THE CODE is kept only as a hash, for ten minutes, and allows five tries;
// a new one is not sent while the last is less than a minute old, and there
// are only so many a day: five from one network, twenty for one address. So
// the form cannot be used to flood the dojo's inbox or use up the day's email,
// and nobody gets more than a hundred guesses a day at an account.
//
// THE SESSION is a signed cookie naming a session id that must also exist in
// KV: signing out deletes it, and removing an address from PANEL_USERS ends
// every session it has, at the next page.
import type { Env } from '../env.ts';
import { randomId, sha256, sign, verify } from '../crypto.ts';
import { dailyCap, limited, limitedFor, tooSoon } from '../http.ts';
import { B, render } from '../email/layout.ts';
import { send } from '../email/send.ts';

// Two roles (Juanma, 20 December 2026). `super` is the maintainer: everything
// the treasurer does, plus the member register, the sync with it and the log
// of who did what. Everyone else is the treasurer, as the panel has always been.
export type Role = 'super' | 'treasurer';
export interface User { email: string; name: string; role: Role }
export interface Session extends User { id: string; csrf: string }

export const isSuper = (u: { role: Role } | null | undefined) => u?.role === 'super';

const COOKIE = '__Host-cuotas';
const SESSION_DAYS = 30;
const CODE_MIN = 10;
const TRIES = 5;
const CODES_PER_NETWORK = 5;
const CODES_PER_ADDRESS = 20;

export const normEmail = (s: string) => s.trim().toLowerCase().slice(0, 254);

// "admin@aikidomusubi.com:Tesorero,info@aikidomusubi.com:Juanma:super"
function parse(env: Env): Map<string, User> {
  const out = new Map<string, User>();
  for (const part of (env.PANEL_USERS ?? '').split(',')) {
    const [email, name, role] = part.split(':');
    if (!email?.includes('@')) continue;
    const e = normEmail(email);
    out.set(e, { email: e, name: (name ?? '').trim(), role: (role ?? '').trim() === 'super' ? 'super' : 'treasurer' });
  }
  return out;
}

// Address -> the name the panel shows for it.
export function users(env: Env): Map<string, string> {
  return new Map([...parse(env)].map(([e, u]) => [e, u.name]));
}

// The session token is signed with the same key as the email buttons, so it
// carries `k: 'ses'`: an action token can never be presented as a session.
interface SessionToken { k: 'ses'; id: string; e: string; x: number }

export async function session(req: Request, env: Env): Promise<Session | null> {
  const raw = (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
  if (!raw) return null;
  const p = await verify<SessionToken>(decodeURIComponent(raw.slice(COOKIE.length + 1)), env.ADMIN_ACTION_KEY);
  if (!p || p.k !== 'ses' || !p.id || p.x < Date.now()) return null;
  const u = parse(env).get(p.e);
  if (!u) return null;
  if ((await env.KV.get(`ses:${p.id}`)) !== p.e) return null;
  return { ...u, id: p.id, csrf: await csrfFor(env, p.id) };
}

export const csrfFor = async (env: Env, id: string) => (await sha256(`csrf:${id}:${env.ADMIN_ACTION_KEY}`)).slice(0, 32);

// Every POST must come from a page of this panel: same origin, and carrying the
// session's own token. SameSite=Lax on the cookie is the third lock.
//
// A browser that sends `Origin: null` is not refused for that alone: under a
// no-referrer policy, the Fetch standard has a form's own POST say "null",
// and that is what locked the panel's first users out on 15 October 2026.
// The panel's pages now say `same-origin`, and Sec-Fetch-Site, which every
// current browser sends and a page cannot set, answers the same question.
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (origin && origin !== 'null') return origin === new URL(req.url).origin;
  return req.headers.get('sec-fetch-site') === 'same-origin';
}

function cookie(value: string, maxAge: number) {
  return `${COOKIE}=${encodeURIComponent(value)}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

export async function startSession(env: Env, email: string): Promise<string> {
  const id = randomId(18);
  await env.KV.put(`ses:${id}`, email, { expirationTtl: SESSION_DAYS * 86400 });
  const token = await sign({ k: 'ses', id, e: email, x: Date.now() + SESSION_DAYS * 86400000 } satisfies SessionToken, env.ADMIN_ACTION_KEY);
  return cookie(token, SESSION_DAYS * 86400);
}

export async function endSession(env: Env, s: Session | null): Promise<string> {
  if (s) await env.KV.delete(`ses:${s.id}`);
  return cookie('', 0);
}

// ---------------------------------------------------------------------------
interface CodeRecord { h: string; salt: string; tries: number; at: number }

function sixDigits(): string {
  // Rejection sampling, so every code is equally likely.
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < 4_294_000_000) return String(buf[0] % 1_000_000).padStart(6, '0');
  }
}

const codeKey = async (email: string) => `pc:${await sha256(email)}`;

// Returns nothing either way: the page says the same thing to everyone.
export async function sendCode(req: Request, env: Env, emailIn: string): Promise<void> {
  const email = normEmail(emailIn);
  if (!users(env).has(email)) return;
  if (await limited(env, req, 'panel')) return;
  const key = await codeKey(email);
  const prev = await env.KV.get(key);
  if (prev && Date.now() - (JSON.parse(prev) as CodeRecord).at < 60_000) return;
  if (await tooSoon(env, `code:${key}`)) return;
  // The network first: one that has had its five cannot use up the address's.
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  if (await dailyCap(env, `code-from:${await sha256(ip)}`, CODES_PER_NETWORK)) return;
  if (await dailyCap(env, `code:${key}`, CODES_PER_ADDRESS)) return;
  const code = sixDigits();
  const salt = randomId(9);
  await env.KV.put(key, JSON.stringify({ h: await sha256(`${salt}:${code}`), salt, tries: 0, at: Date.now() } satisfies CodeRecord),
    { expirationTtl: CODE_MIN * 60 });
  const { html, text } = render('es', 'Panel de cuotas', [
    B.h(`Tu código: ${code}`),
    B.p(`Escríbelo en el panel de cuotas para entrar. Caduca en ${CODE_MIN} minutos y sirve una sola vez.`),
    B.small('Si no has sido tú, no hagas nada: sin el código nadie puede entrar.')
  ], env.SITE_ORIGIN, true);
  await send(env, { to: email, subject: `${code} es tu código del panel de cuotas`, html, text, tag: 'panel_code' });
}

// THE FIVE TRIES ARE NOT ENOUGH ON THEIR OWN. KV has no atomic counter, so
// guesses sent all at once each read "0 tries" and were all checked (found 22
// December 2026: 500 at once, 500 checked). The rate limiter stands in front:
// ten a minute from one address, and ten a minute for one account.
export async function checkCode(req: Request, env: Env, emailIn: string, codeIn: string): Promise<boolean> {
  const email = normEmail(emailIn);
  const code = codeIn.replace(/\D/g, '');
  if (await limited(env, req, 'panel_code')) return false;
  if (!users(env).has(email) || code.length !== 6) return false;
  const key = await codeKey(email);
  if (await limitedFor(env, 'panel_code', key)) return false;
  const raw = await env.KV.get(key);
  if (!raw) return false;
  const rec = JSON.parse(raw) as CodeRecord;
  if (rec.tries >= TRIES - 1) { await env.KV.delete(key); }
  if ((await sha256(`${rec.salt}:${code}`)) === rec.h) {
    await env.KV.delete(key);
    return true;
  }
  if (rec.tries < TRIES - 1) {
    const left = Math.max(60, Math.round((rec.at + CODE_MIN * 60000 - Date.now()) / 1000));
    await env.KV.put(key, JSON.stringify({ ...rec, tries: rec.tries + 1 }), { expirationTtl: left });
  }
  return false;
}
