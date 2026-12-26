// The Worker on a local port, with the demo families and no Stripe, for
// scripts/a11y.mjs to drive the panel in a real browser: sign in with the
// emailed code, press a button, undo it, open a family, sign out.
//
// A real browser, because the bug it exists for was in the browser's own
// headers: under a no-referrer policy Chrome posts `Origin: null`, the
// panel's same-origin check refused its own sign-in form, and every unit test
// passed because the tests wrote the header themselves (15 October 2026).
//
//   node --experimental-strip-types scripts/panel-serve.ts
//   -> prints {"port": N}; GET /__code answers the last code "emailed"
import { createServer } from 'node:http';
import worker from '../src/index.ts';
import { outbox } from '../src/email/send.ts';
import { pendingPage, shell } from '../src/panel/views.ts';
import type { Env } from '../src/env.ts';

const kv = new Map<string, string>();
const SYNC_KEY = 'panel-serve-register-key-not-a-secret-000';

import { HEADER, ROWS } from './panel-register-demo.ts';
import * as Roster from '../src/roster.ts';

const env = {
  KV: {
    get: async (k: string) => kv.get(k) ?? null,
    put: async (k: string, v: string) => { kv.set(k, v); },
    delete: async (k: string) => { kv.delete(k); },
    list: async () => ({ keys: [], list_complete: true, cursor: '' })
  } as unknown as KVNamespace,
  ENVIRONMENT: 'dev', SITE_ORIGIN: 'http://localhost:4000', API_ORIGIN: 'http://localhost',
  ADMIN_EMAIL: 'admin@aikidomusubi.com', FROM_EMAIL: 'no-reply@aikidomusubi.com', REPLY_TO: 'info@aikidomusubi.com',
  PUBLIC_PRORATION: 'create_prorations', RENEWAL_NOTICE_MONTHLY: 'true', AUTO_AGE_UPGRADE: 'false',
  MEMBER_FAILED_EMAIL_SEPA: 'true', MIGRATION_REMITTANCE_LIST: 'true',
  PANEL_USERS: 'admin@aikidomusubi.com:Tesorero,info@aikidomusubi.com:Juanma:super',
  REGISTER_SHEET_ID: 'demo-register', REGISTER_SYNC_KEY: SYNC_KEY,
  STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '', BREVO_API_KEY: '',
  INVITE_SIGNING_KEY: 'panel-serve-invite-key-not-a-secret-0000', ADMIN_ACTION_KEY: 'panel-serve-action-key-not-a-secret-0000'
} satisfies Env;

const server = createServer(async (req, res) => {
  const url = `http://${req.headers.host}${req.url}`;
  if (req.url === '/__code') {
    res.end(/(\d{6})/.exec(outbox.at(-1)?.subject ?? '')?.[1] ?? '');
    return;
  }
  if (req.url === '/__empty') {
    // "Todo al día", which the demo families never reach.
    const info = { email: 'info@aikidomusubi.com', name: '', role: 'treasurer' as const, id: 'demo', csrf: 'demo' };
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(shell({ title: 'Pendiente', tab: 'p', user: info, test: false, nav: { counts: { pending: 0, members: 41 }, review: 0, transition: false, instructors: false, sheet: null }, body: pendingPage(info, [], [], Date.now(), null) }));
    return;
  }
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const r = await worker.fetch(new Request(url, {
    method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks)
  }), env);
  const out: Record<string, string | string[]> = {};
  r.headers.forEach((v, k) => { out[k] = v; });
  const cookies = r.headers.getSetCookie();
  if (cookies.length) out['set-cookie'] = cookies;
  res.writeHead(r.status, out);
  res.end(Buffer.from(await r.arrayBuffer()));
});
server.listen(Number(process.env.PORT ?? 0), async () => {
  const a = server.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  // The transition as `npm run roster` would have loaded it some days ago, so
  // that Registro has differences to review: one family the roster never had,
  // and one whose paid-until the sheet has since moved.
  const { households } = Roster.fromRows([HEADER, ...ROWS], Date.now());
  const older = households.filter((h) => h.key !== 'F06');
  const elena = older.find((h) => h.key === 'F05');
  if (elena) elena.old.until = '2026-12-31';
  await Roster.load(env, older, 'demo', Date.now());
  // Marks made on earlier days, for "Hecho hace poco": one in the panel, one
  // from an email, and one too old to be listed.
  const DAY = 86400000;
  kv.set('act:all', JSON.stringify([
    { t: Date.now() - 30 * DAY, a: 'paper', by: 'admin@aikidomusubi.com', s: 'sub_demoVidal001', n: 1 },
    { t: Date.now() - 3 * DAY, a: 'keikogi', by: 'email', s: 'sub_demoGarcia01', n: 2 },
    { t: Date.now() - DAY, a: 'paper', by: 'admin@aikidomusubi.com', s: 'sub_demoSoler001', n: 1 }
  ]));
  // The register's first call, through the real endpoint.
  const r = await fetch(`http://localhost:${port}/registro/sync`, {
    method: 'POST', headers: { authorization: `Bearer ${SYNC_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ header: HEADER, rows: ROWS, applied: [] })
  });
  if (!r.ok) throw new Error(`register sync: ${r.status} ${await r.text()}`);
  console.log(JSON.stringify({ port }));
});
