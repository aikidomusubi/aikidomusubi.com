# The member register and the panel: review, then sync

The Google Sheet «Registro de socios» says **who is a member**. Stripe says
**who pays what**, and the transition roster says what each family that has
not moved over yet will be asked for. Since 20 December 2026 the three are
compared every few minutes, and **nothing changes by itself**, with two
exceptions of Juanma's: the language people pick for themselves (see `idioma`
below), and the row of somebody new who completes the signup and resembles
nobody in the sheet (27 December 2026). Every other
difference waits on the panel's **Registro** page (Juanma's account only) until
it has been decided there. Code: `services/membership/src/register.ts` (the
Worker's side) and `docs/membership/registro-sync.gs` (the sheet's side).

## How it works

1. Every five minutes, and about twenty seconds after the sheet is edited, the
   sheet's script sends the Socios tab to the Worker. The Worker stores it, and
   answers with the rows and cells waiting to be written.
2. The **Registro** page compares it with Stripe and with the transition, and
   lists every difference with the sheet's value beside the panel's. The tab
   carries a badge with how many are waiting.
3. For each one: **Usar lo de la hoja**, **Usar lo del panel**, **Editar**
   (type the right value; it goes to both), or **Ignorar** (it stays out of the
   list until either side changes; **Volver a mostrar** brings it back). A
   person who paid online and has no row also has **Ya tiene fila**, to say
   which row is theirs when the names do not match.
4. What goes to the panel is done at once (Stripe, or the transition). What
   goes to the sheet waits in **Por escribir en la hoja** until the script's
   next run writes it, and then leaves the list.

## What is compared, and which way it can go

| What | Sheet column | Panel side | Way |
|---|---|---|---|
| a person's name | `nombre` + `apellidos` | the name on the membership (and the Stripe customer, if it was the same name) | both |
| payer's email | `email_de_quien_paga`, on the payer's row and, if wanted, on the row of everybody they pay for. The payer is the one of those rows with the payer's name; a change from the panel is written on all of them | the Stripe customer's email: where receipts go, and the portal sign-in | both |
| payer's phone | `telefono` of the payer's row, or `tutor_telefono` of the children's when the payer does not train. Any number of the family's counts as a match, and a cell may hold two | the Stripe customer's phone | both |
| the language of our emails to them | `idioma`, on the payer's row (español · català · english · 日本語) | `lang` on the membership and the Stripe customer: chosen at signup, or changed on the family's page. Stripe's own receipts follow it too, in Spanish for a Catalan family | both; **Escribir en la hoja los N idiomas que le faltan** fills in the empty ones, and never one that disagrees. **The one column written without asking** (Juanma, 24 December 2026): the language somebody picks in the members' app goes on their own row and, if they pay, on their emails; the language of the signup page fills an empty cell |
| where they train | `centro` | the venue on the membership. Never moves a price; for a municipal-pass member only the panel's can go to the sheet | both |
| birth month (minors) | `nacimiento` | the year and month on the membership, which decide when the fee changes | sheet → panel, or edit |
| the 2027 fee and its state | `cuota_2027` (mes · trimestre · año · efectivo mes/trimestre/año), `estado_2027` (pendiente · enlace enviado · inscrito · no sigue) | Stripe, and the transition for families not yet moved over | panel → sheet; **Escribir las N en la hoja** does them all |
| a membership that ended | `estado` = baja | Stripe | panel → sheet |
| a paused fee (away for a while, will be back) | `estado` = pausado | the sheet, by hand | never written by the panel; nobody is charged or emailed about fees, and on return the row below proposes `activo` |
| active in Stripe, not in the sheet | `estado` = activo | Stripe | panel → sheet (to end it, use the family's page) |
| paid online, no row | a new row | Stripe | **by itself** when the signup is less than a month old, its first payment has gone through, there is a surname, and no row (nor anybody who left) resembles the person. Otherwise panel → sheet, or link to a row; the page says who they resemble |
| birth date, Japanese name, member since, grade | `nacimiento`, `nombre_kana` + `apellidos_kana`, `alta_dojo`, `grado` | the members' app | the sheet fills what the app has **empty**, by itself, and never changes what it has. What differs, or the sheet lacks: app → sheet with a button, or correct it in the app |
| a paying family not in the transition | — | the transition | sheet → panel (it then gets the transition's emails) |
| a family gone from the sheet | — | the transition | sheet → panel: «No sigue» |
| transition: email, paid-until, debt, `sigue`, language | the same columns | the transition | both (paid-until moves the switch month) |
| transition: the people | `nombre`, `apellidos` of the family | the transition | sheet → panel |

The script writes only the columns in that table. Anything else the Worker
asked for would be refused, and it is logged.

**What leaves the sheet**: the columns above and nothing else. No DNI,
passport, address, Aikikai number or paper. A phone is sent only for adults, and
for a minor only `tutor_telefono`. Birth dates, Japanese names and grades are sent for
everybody since 27 December 2026, for the members' app. The
`notas` column is not sent, and the Worker discards it if an older copy of the
script still does: it is free text about people.

`cuota_2027` and `estado_2027` take only the words of their dropdowns, because
the Resumen tab counts them: the amounts and payment details stay in the panel.
The script keeps those two dropdown lists up to date itself (`LISTS` in the
script), and gives every row down to row 100 the same look: font, height, the
line under each row, the `edad`/`menor` formulas, and the filter. It does both
once whenever `LAYOUT_VERSION` changes, and the look again after adding a row.

**The look never includes a number format.** On 20 December 2026 the script
set each column to its "most common" format, and Sheets re-read every cell
under the new format: phones became broken formulas (#ERROR!), postal codes
lost their leading 0, and the years in `alta_dojo` showed as dates in 1905.
Formats are set only by `clean()`, cell by cell.

**`cleanPreview()` and `clean()`** keep the data tidy. Run the preview first:
it lists every cell it would change and everything it will not guess at
(`REVISAR · …`). Then `clean()` makes exactly those changes:

- phones (`telefono`, `tutor_telefono`) as text, `+34 600 000 000`, grouped by
  country (`PHONE_GROUPS`); a 9-digit Spanish number gets `+34`;
- `cp` as five-digit text: `08911`, with the 0 (Barcelona's codes all start 08);
- dates as `yyyy-mm-dd`; a bare year in `alta_dojo` stays a year;
- stray spaces in names and addresses, e-mails in lower case;
- a dropdown cell with stray spaces or a line break takes the word it means;
- a person with no `id` gets the next free one (`A-0064`…), bajas included;
- and it reports any cell outside its dropdown, any formula error, any repeated
  id.

The sheet lives in My Drive › Aikido Musubi › **Registro de socios**, a folder
with inherited sharing switched off: «Aikido Musubi» is shared with other
accounts and the register holds DNI and passport numbers. Never move the sheet
out of that folder on its own. Nothing here depends on the folder; the Worker,
this script and the roster import all use the sheet's id.

It never touches DNI, passport or Aikikai numbers.

**Copy the script with UTF-8 intact.** `pbcopy` in a shell with no `LANG`
reads the file as Mac Roman and turns `año` into `a√±o`. That reached the
dropdown once. The code is ASCII now (`\u00f1`), but copy it with
`LANG=en_US.UTF-8 pbcopy < docs/membership/registro-sync.gs` all the same.

**What is not compared**: everything the panel does not hold (documents,
Aikikai, tutors, addresses). Those stay the sheet's alone.

**The members' app** sends the Worker what it has of each active member every 15
minutes (`register()` in `src/app-api.ts`, `appSync()` in `src/register.ts`) and gets back
what the sheet has for its empty fields. A row and a member are paired by name, or by given name
and email. The sheet's script has to be the one of 27 December 2026 or later: with an
older one the app is not compared at all, and a new row gets only the columns it knows.

One column is sent and never compared: `alumno_de`, whose student somebody is. The panel uses it
to work out what each instructor is paid (RUNBOOK, "The 15th of the month").

## Setting it up (once)

The key is a password: it goes into the Worker as a secret and into the
script's properties, nowhere else, and nobody needs to read it.

1. From `services/membership`, generate the key and give it to the live Worker:

   ```bash
   npm run -s registro:key
   ```

   It makes a random key, stores it as the Worker's `REGISTER_SYNC_KEY` (Wrangler
   asks nothing; you are already logged in) and leaves it on the clipboard. It
   prints one line saying it is done, never the key. **Do not copy anything else
   until step 3.**
2. Open the sheet → **Extensiones → Apps Script**. Select everything in the
   editor, delete it, paste the whole of `docs/membership/registro-sync.gs`, and
   press the disk icon to save. Name the project «Registro ⇄ panel» if it asks.
3. The gear on the left (**Configuración del proyecto**) → scroll down to
   **Propiedades de la secuencia de comandos** → **Añadir propiedad**.
   Propiedad: `REGISTER_SYNC_KEY`. Valor: paste (⌘V). **Guardar propiedades**.
4. Back in the editor (`< >` on the left): in the function menu at the top
   choose `preview` and press **Ejecutar**. Google asks for permission:
   **Revisar permisos** → your account → "Google no ha verificado esta
   aplicación" → **Configuración avanzada** → **Ir a Registro ⇄ panel** →
   **Permitir**. It asks for the sheet and for connections to an outside
   address; that address is the Worker. The log at the bottom should say
   «Enviadas N filas. Aceptado en el panel y por escribir: 0.»
5. Open the panel → **Registro**. It shows "Hoja leída hace menos de un minuto"
   and the list of differences. Nothing has changed anywhere yet.
6. Back in Apps Script: choose `setup` and **Ejecutar**. It installs the two
   triggers (every five minutes, and on edits). **Activadores** (the clock on
   the left) should list them.

## The reduced copy, once a day

A second spreadsheet, also called «Registro de socios», holds the Socios tab
with only some of its columns. The same script brings it up to date once a day,
between 4 and 5, **one way**, from the register to the copy:

- only the columns **the copy already has**, found by the name in its header row.
  It never adds a column. Delete one from the copy and it stops being copied;
- people are matched by `id`: somebody new is added at the end, somebody who is
  no longer in the register is taken out;
- a column that exists only in the copy is left alone, each cell with its person;
- **anything typed in the copy in one of the copied columns is overwritten the
  next morning.** Correct it in the register;
- `edad` and `menor` stay formulas;
- if the register looks wrong (no headers, a repeated `id`, more than a few
  people missing at once) it changes nothing, and Google emails the script's owner.

It runs from the register's script and not from the copy because a script or an
`IMPORTRANGE` in the copy would let anyone able to edit it read the whole register.

To set it up, or after changing the script:

1. Paste the whole of `registro-sync.gs` into Apps Script, as in step 2 above, and save.
2. **Configuración del proyecto** → **Propiedades de la secuencia de comandos** →
   **Añadir propiedad**. Propiedad: `COPIA_ID`. Valor: the copy's id, the long
   piece of its address between `/d/` and `/edit`. Save.
3. Run `copiaPreview`. The log lists the columns, who would be added or taken out
   (by `id`) and how many cells would change. It writes nothing.
4. Run `setupCopia`. It does the first update and installs the daily trigger,
   without touching the other two.

To stop it, delete the `copia` trigger in **Activadores**. The code is tested in
`services/membership/test/registro-copia.test.ts`, against a stand-in for Sheets.

## Day to day

Open **Registro** when its badge has a number. Decide each line; what goes to
the sheet appears there within five minutes.

If the page says there has been no news for more than half an hour: Apps Script
→ **Ejecuciones** shows what failed. "El panel contesta 401" means the key
changed: steps 1 and 3 again.

To stop it: delete the two triggers in **Activadores**. The panel keeps the
last copy it received for 60 days.
