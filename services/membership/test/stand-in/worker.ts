// LOCAL ONLY, never deployed: the app's entrance (src/app-api.ts) over the panel's demo families and a
// pretend Stripe, so that the app can be used against the real code without touching anybody's fee.
//
//   in the app's repository:  npm run dev:fees
import { WorkerEntrypoint } from 'cloudflare:workers';
import * as api from '../../src/app-api.ts';
import { encodeMember, members } from '../../src/meta.ts';
import { demoSubscriptions } from '../../src/panel/demo.ts';
import { fakeStripe } from '../fake-stripe.ts';
import { memoryKV, testEnv } from '../helpers.ts';

const env = testEnv({ KV: memoryKV() });
let st: ReturnType<typeof fakeStripe>['st'] | undefined;
// Three households are people the app's example dojo already has, so that both cases are there to be used:
// a fee that finds its owner by itself, and one whose people have no profile yet.
const KNOWN: Record<string, [email: string, holder: string, names: string[]]> = {
  sub_demoGarcia01: ['marta.vidal@example.com', 'Marta Vidal Serra', ['Marta Vidal Serra', 'Júlia Coll Vidal', 'Pau Coll Vidal']],
  sub_demoFerrer01: ['nil.ferrer@example.com', 'Nil Ferrer', ['Nil Ferrer Mas']],
  sub_demoRoca0001: ['marc.roca@example.com', 'Marc Roca Font', ['Marc Roca Font', 'Laia Roca Vidal', 'Bru Roca Vidal']],
  // a father who pays without training, with an address that is not the one his grown-up son signs in with
  sub_demoMas00001: ['iker.s@example.com', 'Ramon Sanz Vidal', ['Iker Sanz Roig']]
};
/** One of them pays as a member of a sports centre, whose classes are the only ones their fee opens. */
const ABONO = 'sub_demoFerrer01';
function families() {
  const L = demoSubscriptions(Date.now());
  for (const s of L) {
    const k = KNOWN[s.id]; if (!k) continue;
    Object.assign(s.customer as object, { email: k[0], name: k[1] });
    for (const m of members(s.metadata)) Object.assign(s.metadata, encodeMember({ ...m, name: k[2][m.slot - 1] ?? m.name, ...(s.id === ABONO ? { rate: 'sc' as const, kind: 'sc' as const, venue: 'espronceda', sc: 'verified' as const } : {}) }));
  }
  return L;
}
const stripe = () => (st ??= fakeStripe(families(), Date.now()).st);
export default { fetch: () => new Response('only for the app', { status: 404 }) };
export class AppApi extends WorkerEntrypoint {
  snapshot(since: string) { return api.snapshot(env, stripe(), since); }
  one(ref: string) { return api.one(env, stripe(), ref); }
  act(ref: string, a: string, slot: number | null, by: string, v?: string) { return api.act(env, stripe(), ref, a, slot, by, v); }
  quote(ref: string, a: string, slot: number | null) { return api.quote(stripe(), ref, a, slot); }
  events(ref: string) { return api.events(env, ref); }
  lang(x: { name: string; email: string; lang: string; by: string; ref?: string | null }) { return api.lang(env, stripe(), x); }
  cashbox() { return api.cashbox(env, stripe()); }
  banked(amount: number, by: string) { return api.banked(env, stripe(), amount, by); }
  unbank(id: string, by: string) { return api.unbank(env, id, by); }
  mail(m: { to: string; subject: string; html: string; from?: string }) { return api.mail(env, m); }
  register(people: api.AppMember[]) { return api.register(env, people); }
  reset() { st = undefined; }
}
