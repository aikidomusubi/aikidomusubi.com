// Guessing the panel's code: many guesses at the same instant (src/panel/auth.ts).
import { describe, expect, it } from 'vitest';
import { checkCode } from '../src/panel/auth.ts';
import { sha256 } from '../src/crypto.ts';
import { testEnv } from './helpers.ts';
import type { Env } from '../src/env.ts';

const WHO = 'a@example.com';
// Counts like Cloudflare's: ten a minute for each key.
const limiter = () => {
  const n = new Map<string, number>();
  return { limit: async ({ key }: { key: string }) => { n.set(key, (n.get(key) ?? 0) + 1); return { success: n.get(key)! <= 10 }; } };
};
async function setup(code: string) {
  const env = testEnv({ PANEL_USERS: `${WHO}:X`, RL_FORMS: limiter() } as unknown as Partial<Env>);
  await env.KV.put(`pc:${await sha256(WHO)}`, JSON.stringify({ h: await sha256(`s:${code}`), salt: 's', tries: 0, at: Date.now() }));
  return env;
}
const from = (ip: string) => new Request('https://api.example/panel/codigo', { method: 'POST', headers: { 'cf-connecting-ip': ip } });
const n6 = (i: number) => String(i).padStart(6, '0');

describe('the panel code', () => {
  it('lets the right code in', async () => {
    expect(await checkCode(from('1.1.1.1'), await setup('000003'), WHO, '000003')).toBe(true);
  });
  it('does not check hundreds of guesses sent at once from one address', async () => {
    const env = await setup('000499');
    const r = await Promise.all([...Array(500)].map((_, i) => checkCode(from('1.1.1.1'), env, WHO, n6(i))));
    expect(r.some(Boolean)).toBe(false);
  });
  it('nor from hundreds of addresses', async () => {
    const env = await setup('000499');
    const r = await Promise.all([...Array(500)].map((_, i) => checkCode(from(`10.0.${i >> 8}.${i & 255}`), env, WHO, n6(i))));
    expect(r.some(Boolean)).toBe(false);
  });
});
