// What the dojo receives at admin@, as approved in
// docs/mockups/inscripcion-admin.html. Spanish only: one reader.
//
// Spec 8.1: names, plan, first charge, flags, a link to Stripe, and nothing
// else — no phone numbers, no dates of birth, no payment details.
import type { Env } from '../env.ts';
import { esc } from '../data.ts';
import { B, render, type Block } from './layout.ts';
import { send } from './send.ts';

export interface Todo { title: string; sub?: string; action?: { label: string; href: string } }

// A to-do list: one row per thing to do, with a button where one press does it.
export function todo(items: Todo[]): Block {
  const rows = items.map((i) => `<tr><td style="padding:10px 12px;border:1px solid #e0e0e1;border-right:0;border-radius:8px 0 0 8px;font-size:14px;color:#111314">
${esc(i.title)}${i.sub ? `<br><span style="font-size:12px;color:#586469">${esc(i.sub)}</span>` : ''}</td>
<td style="padding:10px 12px;border:1px solid #e0e0e1;border-left:0;border-radius:0 8px 8px 0;text-align:right;white-space:nowrap">${i.action
    ? `<a href="${esc(i.action.href)}" style="display:inline-block;padding:8px 12px;background:#111314;border-radius:8px;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:18px;font-weight:bold;text-decoration:none">${esc(i.action.label)}</a>`
    : ''}</td></tr>`).join('');
  return {
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0 6px;margin:0 0 14px">${rows}</table>`,
    text: items.map((i) => `  [ ] ${i.title}${i.sub ? ` — ${i.sub}` : ''}${i.action ? `\n      ${i.action.label}: ${i.action.href}` : ''}`).join('\n')
  };
}

export async function admin(env: Env, subject: string, kind: string, blocks: Block[], tag: string) {
  const { html, text } = render('es', kind, blocks, env.SITE_ORIGIN, true);
  await send(env, { to: env.ADMIN_EMAIL, subject, html, text, tag: `admin_${tag}` });
}

export const dashboard = (env: Env, path: string) =>
  `https://dashboard.stripe.com/${env.ENVIRONMENT === 'live' ? '' : 'test/'}${path}`;

export { B };
