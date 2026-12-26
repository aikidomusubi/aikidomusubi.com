// npm run terms-notice -- --mode test|live --from 2027-02-15 [--only sub_...] [--apply] [--notify]
//
// Section 11 of the terms: a change that affects a member is told in writing at
// least ONE MONTH ahead. Whoever signed up before `returned_debit.terms`
// (_data/fees.yml) is not asked for the cost of a returned debit until then.
//
//   without --apply            the list, and nothing else
//   --apply                    writes the date in each membership (debit_from)
//   --apply --notify           and sends each payer the notice (`terms_notice`)
//
// The date without its email would be a rule nobody was told, so --apply alone
// is refused in live mode. Safe to repeat: whoever has a date is left out.
import Stripe from 'stripe';
import { RULE, agreed } from '../src/debitfee.ts';
import { Pricing } from '../src/pricing.ts';
import { isCurrent } from '../src/panel/model.ts';
import { ctxFor } from '../src/context.ts';
import * as member from '../src/email/member.ts';
import { args, die, env, mode, stripeFor, vars } from './_cli.ts';

const a = args(), m = mode(a), v = vars(m), st = stripeFor(m, v.STRIPE_SECRET_KEY), e = env(m, v);
if (typeof a.from !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(a.from)) die('--from YYYY-MM-DD: the day the change applies');
const from = String(a.from), at = Date.parse(from + 'T12:00:00Z');
if (!(at >= Pricing.addMonths(Date.now(), 1))) die('--from must be at least one month from today: that is what the terms promise');
if (a.apply && !a.notify && m === 'live') die('in live mode --apply goes with --notify: nobody gets a date without being told');

let n = 0;
for await (const s of st.subscriptions.list({ status: 'all', limit: 100, expand: ['data.customer'] })) {
  if (!isCurrent(s) || s.metadata.debit_from || agreed(s.metadata, from) || (typeof a.only === 'string' && a.only !== s.id)) continue;
  const ctx = ctxFor(e, s);
  console.log(`  ${((s.customer as Stripe.Customer)?.name ?? s.id).padEnd(30)} ${(s.metadata.terms_version ?? 'no version').padEnd(12)} ${ctx ? ctx.lang : 'NO EMAIL ADDRESS'}`); n++;
  if (!a.apply || !ctx) continue;
  if (a.notify) await member.termsNotice(ctx, at);
  await st.subscriptions.update(s.id, { metadata: { debit_from: from } });
}
console.log(`\n  ${n} ${n === 1 ? 'membership' : 'memberships'} under terms older than ${RULE.terms}, from ${from}.${a.apply ? '' : ' Dry run: add --apply --notify to write the date and send the emails.'}\n`);
