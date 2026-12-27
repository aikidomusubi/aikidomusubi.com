// The Worker as Cloudflare runs it: the web side (src/index.ts) and, beside
// it, the entrance for the members' app. Apart from index.ts because
// `cloudflare:workers` exists only inside Cloudflare, and index.ts is also run
// by plain Node, in the tests and in scripts/panel-serve.ts.
import { WorkerEntrypoint } from 'cloudflare:workers';
import type { Env } from './env.ts';
import * as api from './app-api.ts';
import { stripe } from './stripe.ts';
import worker from './index.ts';

export default worker;

export class AppApi extends WorkerEntrypoint<Env> {
  snapshot(since: string) { return api.snapshot(this.env, stripe(this.env), since); }
  one(ref: string) { return api.one(this.env, stripe(this.env), ref); }
  act(ref: string, a: string, slot: number | null, by: string, v?: string) { return api.act(this.env, stripe(this.env), ref, a, slot, by, v); }
  quote(ref: string, a: string, slot: number | null) { return api.quote(stripe(this.env), ref, a, slot); }
  events(ref: string) { return api.events(this.env, ref); }
  lang(x: { name: string; email: string; lang: string; by: string; ref?: string | null }) { return api.lang(this.env, stripe(this.env), x); }
  cashbox() { return api.cashbox(this.env, stripe(this.env)); }
  banked(amount: number, by: string) { return api.banked(this.env, stripe(this.env), amount, by); }
  unbank(id: string, by: string) { return api.unbank(this.env, id, by); }
  mail(m: { to: string; subject: string; html: string; from?: string }) { return api.mail(this.env, m); }
  register(people: api.AppMember[]) { return api.register(this.env, people); }
}
