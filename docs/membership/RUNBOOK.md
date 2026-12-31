# Online signup: day to day

What the dojo does by hand, and how. Most of it starts from an email in
`admin@aikidomusubi.com`. Commands run from `services/membership/`; add
`--mode live` for the real thing (and `--mode test` when practising).

## The panel: start here

**`https://membership.aikidomusubi.workers.dev/panel/`** (in test mode,
`https://membership-test.aikidomusubi.workers.dev/panel/`). `api.aikidomusubi.com/panel/`
is the same panel and still works, except on match nights (see "When something goes
wrong"). Everything below that
has a button in an email also has one there, and the panel is the easier way.

- **Signing in:** type `admin@` or `info@aikidomusubi.com` and a six-digit code arrives
  at that address. No password. Nobody else can get a code; who can is `PANEL_USERS` in
  `wrangler.toml` (after the colon, the name the panel greets them by).
- **Pendiente** is the to-do list: cash fees to collect, paper forms to collect,
  keikogi to order and to hand over, sports-centre cards to check, people turning 17, payments
  that failed.
- **Miembros**: search by name or email, filter, open a family: each person's status,
  the plan, a short history (with who pressed what), and the actions.
- Everyday buttons (form received, keikogi ordered or handed over, card checked) work at once and can
  be undone at any time with **Deshacer**: in the message right after, for two weeks at the
  foot of Pendiente (**Hecho hace poco**), and always on the person's page in Miembros. That
  includes the ones pressed from an email. The item goes back to Pendiente and the family
  gets no email.
- The ones that change what a family pays, or end a membership, ask first and show the
  amounts. They have no Deshacer.
- **The language of our emails** to a family: what they chose when signing up, or the
  page's own language. Change it on their page in Miembros. Stripe's receipts and
  the page where they manage the fee follow it too, except that Stripe has no Catalan:
  those come in Spanish.
- **Ayuda** answers the usual questions in the volunteer's own words.

Money (payments, refunds, the card or account) stays in Stripe: every family has a
**Pagos y recibos en Stripe** button. Adding or removing a person or changing the period
is still `npm run plan` (below), because the whole family is re-priced.

## Every new signup

The notice says who, which plan, the first charge, and what is left:

- **The paper enrolment form**, one per person, with the guardian's signature for a
  minor and the image release. Press **Recibida** for each, in the email or the panel.
  The digest on the 20th lists any still missing after two weeks. An invited member
  (moving over from the bank) has one on file already and is not asked.
- **Sports-centre card** (CxEM Espronceda or Marina-Besòs rate): check it at the first
  class, then press **Comprobado** in the email. If it is not valid, press **No válido**:
  that person moves to the general fee from the next charge, the family discount is
  recalculated and the family is told.
- **Keikogi** (quarterly and annual): the notice says how tall each person is, with a
  **Pedido** button for when it is ordered. The height is asked on the signup form to buy
  the right size and exists only in that email: not in Stripe, the panel or the register.
  A second email arrives once the first full period is paid and the 14 days are over. Nobody who was a member before gets one (see below). In
  Pendiente and in the app each keikogi has one button at a time: **Pedido** once it is
  bought, **Recibido** when it arrives and **Entregado** when it is handed over. It stays on
  the list until then, and no delivery date is shown or waited for. One still **Por pedir**
  is yellow, counts in the badge and is repeated in the daily summary of the 20th.
  **Entregado** takes it off the list. Only first enrolments: whoever signs up with an invite is
  a member already, had theirs when they joined, and gets none, whatever period they choose. (Until 25 December 2026 some did; those already
  listed in Pendiente are ordered and handed over as usual.)
- **An invited member**: the notice says from which month to leave them out of the bank
  remittance.

The buttons open a page that asks you to confirm; nothing changes until you do.
Each button works once and lasts 45 days. After that, do it in the Dashboard (below).

## Cash (from the 1st to the 5th)

Some families pay in cash at the dojo instead of by card or direct debit (decided 23
October 2026). In Stripe their membership is the same as anyone's, except that it
sends an invoice on the **1st** instead of charging on the 5th, and waits to be told
it was paid.

- **When they pay**: from the 1st to the 5th of each month (or quarter, or year); the
  first time, within 5 days of signing up, for the days up to the next 1st. The signup
  notice says how much and by when.
- **When someone pays you**: count it with them, then in the panel press **Cobrado…**
  (Pendiente, group "Cuotas en efectivo por cobrar", or on the family). The confirmation
  shows the amount from Stripe; nothing is typed. Confirming marks every unpaid invoice
  of that family as paid outside Stripe, notes who did it, and emails the family the
  receipt with the invoice number and a link to the invoice PDF. **It cannot be undone
  from the panel**: if you press it by mistake, tell info@.
- **Paid early, before the 1st?** The invoice does not exist yet. Keep the money and
  press Cobrado from the 1st.
- **Late**: on the 6th the family gets a reminder email, once, and the row says
  **Con retraso**. Nothing is cancelled: talk to them at their next class. The digest on
  the 20th lists any still unpaid.
- **The receipt again**: open the family, **Reenviar el último recibo**.
- **Changing method**, when a family asks: open the family.
  - *To cash*: **Pasar a pago en efectivo…**. From the next 1st Stripe stops charging
    and sends the invoice instead; the days already paid by card are deducted from it.
  - *To card or direct debit*: **Pasar a tarjeta o domiciliación…** emails them a link
    (valid 14 days) to give the card or account on Stripe's page. From the next 5th it is
    charged automatically, less the days already paid in cash. If they still owe cash,
    the change waits until you mark it. **Anular el cambio** undoes either while it waits.
- **Refunds to a cash family** (a withdrawal, or leaving a quarter or year early): the
  panel works out the amount as for anyone, records it in Stripe as a credit note, and
  the family's email says it is handed back **in cash at the dojo**. Give it to them
  and keep a note of the date. Any invoice they still owed is cancelled.
- **On the 1st** an email to admin@ says who has to pay, how much each and the total. It
  only goes in a month when somebody pays in cash.
- **Taking it to the bank**: on the 5th if everybody has paid by then, otherwise on the
  6th, **Ingresar efectivo** appears in Pendiente (and an email says so once), with the
  amount, whose it is and who has not paid. Pay it into the association's account and
  press **Ingresado**. It stays until somebody does, into the next month if need be.
  What is paid later goes with the next month's; cash handed back is already taken off.
  **Deshacer** is there for two weeks, in "Hecho hace poco". Nothing is written in
  Stripe: the record of deposits is the panel's own, shared with the dojo app.
- **What was received in all**: in Stripe, Invoices, filter *Paid* and look for "Paid out of band"
  for a month's total, or open each family in the panel: every cash payment is in its
  history with the receipt number and who took it.

## The 1st of the month (while members are moving over)

**Remittance list**: who already pays through Stripe this month. Leave them out of the
bank remittance. When nobody is left on the bank, set `MIGRATION_REMITTANCE_LIST =
"false"` in `wrangler.toml` and deploy.

## The 10th of the month: the payout to the bank

Stripe sends what it holds to the association's account on the **10th** of every month
(Stripe → Settings → Payouts, set on 26 December 2026). **Dinero** in the panel reads it from
Stripe each time it is opened: nobody writes anything down.

- **Ingresos hechos**: every payout, with what is in it. Stripe can only say what is in the ones it
  makes itself: one sent by hand is an amount and nothing more. Those of 28 April and 5 May 2026 are
  the Emilio Cardia seminar, sent by hand and in no month's sums. **They were two because a payout can only
  carry what is already released**, not because of a limit: the first took what was free that day, the
  second the last days' cards. Leaving it to Stripe avoids that.
- **When money is released**: a card three working days after it is paid, a direct debit six or
  more (weekends and TARGET holidays do not count). So the cards of the 5th make the payout of the
  10th and **the debits of the 5th never do**: they wait for the next one. A second payout day, such
  as the 20th, would bring them the same month (Stripe → Settings → Payouts); the panel reads the
  days and follows.
- **Stripe always keeps 10 €** (the minimum balance in the same settings), to cover a refund.
- **Mes a mes**: what came in, what reached the bank, what is left for the dojo and the fees. The
  month is the day it was paid, by the clock in Madrid. What is hatched is a forecast: today's
  memberships charged again on their own dates for six months, no joiners, no leavers, nobody
  still on the old fee, and the fees by how each one pays (`src/fees.ts`).
- **Comisiones**: what Stripe has really taken, by kind, beside its price list. The prices are typed
  in `src/fees.ts` with the date they were read: look at https://stripe.com/es/pricing once a year.
  Not known until January: whether the 0.7% for Billing counts cash invoices too.
- **¿Cuadra con Stripe?** adds up every movement and compares it with Stripe's balance, each
  payout with its own contents, and the paid invoices with the charges. A red difference is a bug or a
  kind of movement the code does not know: open Movimientos, all months, and look for it.
- **A message that a permission is missing** means the Stripe key lacks one: SETUP.md, step 1.

## The 15th of the month: paying the instructors

Some instructors have students of their own and are paid a share of what those students pay
(26 December 2026). The panel works it out and reminds the treasurer; the transfer is made at
the bank, and **Pago enviado** only records it. An email with each amount goes to admin@ that
morning, once a month.

- **Whose student is whom** is the column `alumno_de` of the register sheet. An instructor
  appears in the panel, on **Dinero → Instructores**, as soon as one row names them, and goes when none does
  and no payment to them is recorded.
- **What counts** is money really received through Stripe, cash included, from the 15th of the
  month before to the 14th. The first payment, 15 January 2027, takes everything since the new
  system opened. A quarterly or annual fee counts whole in the month it is charged. Money that
  arrives later counts for the next month. In a family, only the student's own part counts.
- **Money given back** (refunds, cash handed back, a direct debit the bank takes back) comes off
  the month it is given back in. If that leaves less than nothing, the rest comes off the next.
- **Who still has the old fee paid** is listed with no amount: that money never came through Stripe.
- **From the 15th** Pendiente shows one line an instructor with the exact amount, until Pago enviado is
  pressed. A payment already marked is frozen: moving a student afterwards changes nothing in it.
- **The share** is `SHARE` in `services/membership/src/instructors.ts`, one number for everybody.
  Changing it does not touch payments already marked.

## The 20th of the month

**The digest**, sent only when there is something in it:

- **Turning 17**: press **Aplicar y avisar**. The person moves to the 17-and-over fee
  from the next charge, after the month of their birthday, never before.
- **Unchecked sports-centre cards** older than 30 days.
- **Paper forms** still missing two weeks after signing up.
- **Overdue payments**: the subscription stays active and past due; talk to the family.

## A direct debit the bank refuses

Stripe charges the dojo **3,50 €** for each one (0,35 € for the debit and 3,15 € for the
failure). The family gets an email the same day, and admin@ another. The terms, section 5:

- **The first in twelve months is always the dojo's.** The panel says so and asks nothing.
- **From the second**, Pendiente shows **Recibos devueltos** with two buttons, here and in
  the members' app. **Añadir 3,50 €…** puts the cost in their next payment, on a line of
  its own, and sends the email that explains it: one press, after a confirmation. **Lo
  asume el dojo** charges nothing and writes to nobody. If the mistake was ours or the
  bank's, it is always this one.
- Both can be undone, in the family's page, until their next invoice exists; undoing the
  first sends a short email that corrects it. Decided by nobody by then, it is the dojo's.
- Whoever leaves does not pay it: it is taken off by itself.

It is a pending *invoice item* in Stripe (customer → Pending invoice items) with
`returned_debit` in its metadata. That is how refunds and the instructors' share leave it
out, and how Dinero shows it apart. **Do not add one by hand in Stripe**: without that
metadata it would count as a fee.

**Members from before terms 2027-01.3** are not asked until a month after being told. The
notice, once its text and date are approved:

```bash
npm run terms-notice -- --mode live --from 2027-02-15
npm run terms-notice -- --mode live --from 2027-02-15 --apply --notify
```

The first line only lists who would get it. If Stripe changes its price, change `amount` in
`returned_debit` (`_data/fees.yml`): the terms, the emails and the panel follow, except the
sentence in the panel's Ayuda and Comisiones. Never above what Stripe charges.

## Changes people ask for

**Add or remove someone, or change the period:**

```bash
npm run plan -- --mode live --sub sub_123 --people "Ana García López:adult,Marc García López:adult,Lía García Ruiz:youth:2014-03" --period annual
```

That shows the before and after. Add `--apply --notify` to do it and email the family.
A change of period is applied at the end of the period already paid, so the billing
date stays on the 5th. **Do not change the period in the Dashboard**: it moves the
billing date to the day of the change.

What a household costs, with no Stripe at all:

```bash
npm run plan -- --people adult,adult,youth
```

**Change the email on a membership:** Dashboard → Customers → the customer → Edit.
The portal cannot.

**Leaving a quarterly or annual plan early, with a refund** (terms, section 8): in the
panel, open the family → **Baja ahora, devolviendo los meses no empezados**. It keeps the
current monthly fee of the household for each month of the period already started and
refunds the rest (annual, 17 and over, leaving in the fourth month: 360 − 4 × 39 = 204 €),
less what any keikogi already handed over cost (`offer.cost` in `_data/fees.yml`: 50 € adult,
30 € child; bought for them and not returnable, so they keep it),
ends the membership at once and emails the family the amount. No reason is needed, and
no health or other evidence should be asked for. A monthly plan has nothing to refund.

**Someone goes away for a while and will be back:** their fee is paused. They stay a
member, keep the members' app and pay nothing. If a fee is running, end it at the end of
its period first. Then put `pausado` in the register's `estado` column and press
**Poner su cuota en pausa** on their page in the app. For everything that charges or emails,
`pausado` counts as not active. When they come back they sign up again with the same
email: the app ends the pause by itself, and the panel's Registro page proposes `activo`.

**Cancel by email or in person:** in the panel, open the family →
**Dar de baja al final del periodo**. (Or Dashboard → Subscriptions → Cancel → **At the
end of the period**.) The family gets the confirmation email by itself either way, and
**Anular la baja** in the panel undoes it before the date.

## A withdrawal (within 14 days)

The email says whether the address has a membership. If it has, the request is first
under **Pendiente → Desistimientos** in the panel. Press **Resolver…**: it shows each
payment, what is kept and what goes back, and one button does the rest, within 14 days
of the request:

- refunds each payment by the same means it was paid,
- ends the membership at once (no more charges),
- emails the family the amount, which the acknowledgement promised.

**The amount does not change with the day you do it.** The law has the member pay for
the days until they told us, so it is worked out at the moment of the request, which
the form stamped on the membership. Settling it a week later gives the same figure.

**After the 14 days** it is a cancellation, not a withdrawal: the panel says so and
offers **Dar de baja…** (end of the paid period, no refund) or **Quitar de la lista…**.

**Sales pitches sent through the form are dropped.** Some bots post an advert to every
form on a site. When the address matches no membership and the text has a web link in
it (`http://`, `https://`, `www.`), nobody is emailed: not admin@, and not the
address the bot gave. Only the Worker log records it (`outcome: spam`). A request
from a member who typed another address still arrives, as long as it has no link in it.

**A first SEPA payment still being confirmed** cannot be refunded yet; the panel says
so and the request waits. Come back in a few days.

Without the panel, the same figure from the command line, then refund and cancel
**Immediately** in the Dashboard:

```bash
npm run refund -- --mode live --sub sub_123 --at 2027-01-27T21:14
```

## Former members, and coming back

**Miembros → Antiguos miembros** lists every membership that has ended, newest first,
with how it ended (baja, desistimiento, impago). Nothing can be pressed there.

Coming back is just signing up again **with the same email**. Stripe keeps one customer,
so the history is together, and the new membership says "Ya fue miembro de … a …".
Under the terms (section 14) the keikogi is for a **first enrolment only**: somebody who
was a member before gets none, whatever they paid then and however long ago, whether or
not they ever had one. Signup checks each person against Stripe's past memberships under
that email and against the register, bajas included (`formerRow` in `src/register.ts`):
the same given name, plus the surname or the same email or phone, with the birth month
telling a parent from a child. The dojo's notice and the family's email say who gets none.
It cannot catch somebody who changes both their name and their email and phone, and it
takes anybody typed into the register before signing up as a member already: in either
case the treasurer decides and hands one over, or not, by hand. A paper form is asked
again, as for any signup.

## Editing the metadata by hand

When a button has expired. Dashboard → Subscriptions → the subscription → Metadata:

| Key | Meaning |
|---|---|
| `m1`, `m2`… | `cat=adult;rate=general;kind=full`; for the members' rate `rate=sc;venue=espronceda;sc=pending` |
| `m1_name` … | the person's name |
| `keikogi` | `due` → `paid` → `ready` → `delivered` |
| `keikogi_due` | who has not had theirs yet: `m1,m3` |
| `keikogi_no` | who gets none, having been a member before: `m1` |
| `keikogi_ordered` | whose has been bought: `m1`. It stays after the handover |
| `paper_due` | whose paper form is still to collect: `m2,m3`. Absent for an invited member |
| `debit_fails` | direct debits the bank refused: invoice, day, `c` charged to the family or `w` the dojo's. Better changed with the panel's buttons |
| `debit_from` | for who joined before terms 2027-01.3: from when the cost of a returned debit can be asked of them |
| `period`, `catalog_version`, `terms_version` | the plan, the price list, the terms accepted |

Change `sc=pending` to `sc=verified` to mark a card checked; remove `mN` from
`keikogi_due` when one is handed over, or from `paper_due` when a form arrives. The
panel does all three; this is for when it cannot be reached.

## The transition: current members moving over (December 2026 to November 2027)

Design: `docs/mockups/transicion.html`. Code: `src/roster.ts`, `src/transition.ts`,
`src/email/transition.ts`, the panel's **Transición** tab. Public page for members:
`/cambio-de-cuotas/` (on master; ca `/ca/canvi-de-quotes/`, en and ja `/fee-change/`), linked from a band on `/cuotas/`.

**1. The sheet.** Alberto fills `docs/membership/transicion-plantilla.csv`, one row per
person, and saves it in `Temp/documents/` (gitignored, never in git). Then, from
`services/membership/`:

```bash
npm run roster -- check   --csv ../../Temp/documents/socios.csv
```

Repeat until it says *Sin errores*. Warnings are fine: they say who owes money, who has
no email, who was given the under-16 fee.

**2. The dry run.** Every household's December email, as they will see it:

```bash
npm run roster -- preview --csv ../../Temp/documents/socios.csv --out ../../Temp/documents/preview
```

Open `Temp/documents/preview/index.html` and read every one. If a fact is wrong, fix the
sheet and preview again. Nothing has been stored or sent.

**3. Load it** (live mode once live is set up; `--mode test` first to try the panel):

```bash
npm run roster -- import --csv ../../Temp/documents/socios.csv --mode live
```

Re-importing a corrected sheet later is safe: it corrects the facts and keeps what has
been sent.

**4. Start.** Nothing goes out until this date. From that morning at 09:00 the daily job
sends each household what is due, once:

```bash
npm run roster -- start --at 2026-12-16 --mode live
npm run roster -- start --clear --mode live      # stops it again
npm run roster -- status --mode live
```

What the system sends by itself: in December, the "tu situación" email (with the link for
those switching in January); on the 10th of each later household's last paid month, its
link; a reminder 10 days after a link if it is unused, and another 3 days before the
switch month. Never a third. January's families get one last reminder, all on 4 January 2027, and nothing after it. The link works until the last day of
the switch month, and that month is a period of grace: whoever signs up in it chooses any plan,
pays it whole, and it counts as if they had signed up in time, from the 5th by card or bank
debit and from the 1st in cash (`grace()` in `scripts/pricing.js`; `grace` in the
subscription's metadata). A quarterly fee paid on 20 January covers January to March and is next charged on 5 April. Signing up with the link marks the household as done.

**The morning report.** Right after those emails, admin@ gets «Cambio de cuotas: …»:
who moved over with their link since the day before, how many have so far, and who has
a link and has not used it. Only on days with somebody new, and every Monday regardless,
so a quiet week still shows the report is alive (`src/transition-report.ts`).

**What the treasurer does, in the Transición tab:** *Saldado* once an old debt is paid
(their emails then start); *No sigue* (no more emails); *Alta asistida* when somebody
asks for help at the dojo, which opens that household's signup already filled in on the device at hand (for
somebody with no email, type theirs first); *Corregir fecha* when a paid-until day is
wrong; *Reenviar enlace* when somebody has lost theirs (the old link stops working).

**When it is over** (the last household has switched, November 2027 at the latest):
delete the sheet and the previews from `Temp/documents/`, set
`MIGRATION_REMITTANCE_LIST = "false"`, and delete `/cambio-de-cuotas/` (four pages) and
`current_until` from `_data/fees.yml`. The roster in KV expires by itself a year after
each household's switch month.

## Invites

```bash
npm run invite -- --mode live --email marta@example.com --name "Marta Vidal" --first 2027-02 --send
```

A member who signs up without their link is recognised by email and name and gets the
link's terms; before their link day, if they are paid further ahead, the form tells them to
wait. Somebody who uses another email, or writes their name differently, is taken as new:
check the panel's notice for a charge or a keikogi they should not have.

`--first` is the month of the first Stripe charge, on the 5th: the first month the person
is **not** in the bank remittance. `--csv members.csv` does a list (columns `email,name,lang,first`).
Keep that CSV out of the repository and delete it after.

## A price change

1. `_data/fees.yml`: the new prices, a new `catalog_version`, the `effective_from` date.
2. `npm run stripe:setup -- --mode live --confirm-live`: creates the new prices.
3. `npm run migrate-prices -- --mode live --to <version>`: the list, nothing changes.
4. At least a month before the date: `... --apply --notify`. Each payer gets their own
   before and after.

## Once a year

- `npm run retention -- --mode live`: customers whose membership ended more than four years
  ago (until the advisor says otherwise). Delete them in the Dashboard.
- Rotate the keys (below). In the Stripe Dashboard, confirm the PCI questionnaire (SAQ A).

## Rotating a secret

Do it once a year, and at once if anybody with access leaves.

| Secret | Where to make a new one | Then |
|---|---|---|
| Stripe restricted key | Developers → API keys → roll | `npx wrangler secret put STRIPE_SECRET_KEY` |
| Stripe secret key (scripts) | Developers → API keys → roll | update `.dev.vars` / `.live.vars` |
| Webhook signing secret | Developers → Webhooks → the endpoint → Roll secret | `npx wrangler secret put STRIPE_WEBHOOK_SECRET` |
| Brevo key | SMTP & API → API keys | `npx wrangler secret put BREVO_API_KEY`, and the vars file |
| `INVITE_SIGNING_KEY` | `openssl rand -base64 48` | secret **and** vars file. Outstanding invites stop working |
| `ADMIN_ACTION_KEY` | `openssl rand -base64 48` | secret. Buttons in old emails stop working |

Add `--env live` for live.

## When something goes wrong

### "The form won't send" on a match night

Spanish ISPs block whole Cloudflare IPs during LaLiga matches. The Worker
answers on two addresses with different IPs, `membership.aikidomusubi.workers.dev`
and `api.aikidomusubi.com`. The custom domain was blocked on 13 and 20 December
2026 while the workers.dev address answered, so since 20 December the
**workers.dev address comes first everywhere**:

- the signup and withdrawal pages try it first and fall back to `api.` (`endpoint`
  and `endpoint_fallback` in `_data/membership.yml`);
- every link the Worker emails (panel buttons, the card-update link, the morning
  report) is built from `API_ORIGIN` in `wrangler.toml`, which is the workers.dev
  address. Emails sent before then still point at `api.`, which works outside match
  nights;
- the register sheet's script calls it (`docs/membership/registro-sync.gs`).

**Keep `workers_dev = true` under `[env.live]` in `wrangler.toml`**, or that address
disappears on the next deploy. Stripe's webhook stays on `api.aikidomusubi.com`:
Stripe does not connect from Spain, and moving it means a new signing secret.

If the workers.dev address is ever blocked too, the pages still fall back to `api.`,
and hayahora.futbol shows whether a block is on. Stripe's own pages, its
notifications to the Worker and the daily cron are never affected.

- **What the Worker is doing:** `npx wrangler tail` (`--env live`) shows each request:
  route, outcome and ids, never names or emails.
- **A webhook that failed:** Dashboard → Developers → Webhooks → the endpoint → the event →
  **Resend**. Every handler is safe to run twice.
- **An email that did not arrive:** Brevo → Transactional → Logs.
- **Signups fail with "no Stripe Price":** `npm run stripe:setup` was not run for this
  catalogue version.
- **A suspected breach:** roll every key above (Stripe first); check Stripe → Developers →
  Logs and `wrangler tail` for what was done; work out who is affected. If there is a risk to
  people, notify the AEPD within 72 hours (sedeagpd.gob.es) and tell those affected.
