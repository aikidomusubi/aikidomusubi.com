# Mockups

Every design that was reviewed and approved before it was built, kept here so
it survives.

**Why here.** They used to be generated straight into `_site/mockups/`, and
`npx gulp build` begins with `rm -rf _site`. The whole set was lost that way and
had to be recovered out of a conversation transcript. `docs/` is in `exclude:`
in `_config.yml`, so this directory is in git, is never deployed, and no build
can touch it.

## Looking at them

They reference `/styles/all.min.css`, so they need the site's own stylesheets to
render. One command renders them into `_site/mockups/` and they are then at
`http://localhost:4000/mockups/…`:

```
./docs/mockups/render.sh
```

Run it again after any `npx gulp build`, which wipes `_site`.

## What is here

| File | What it is |
|---|---|
| `ura.html` | **Ura**, the aside. The approved reference for `/ura/`. |
| `home.html` | The home page as approved. |
| `glosario-a.html` / `-b.html` | The glossary, two interfaces. **A was chosen.** |
| `about-dojo/aikido/asociacion/faq.html` | The expanded About pages. |
| `404.html` | The 404 with the ma-ai minigame. **Chosen.** |
| `404-a.html` / `404-b.html` / `404-b2.html` | The three earlier proposals. |
| `404-d.html` | 2026-12-11 proposal: the minigame replaced by a page that only has to work on every width — what happened, the way home, the six likely destinations. No picture and no script (second pass, Juanma: plain and simple for now). |
| `accesibilidad.html` | The accessibility statement. |
| `mapa-a.html` / `mapa-b.html` | Site map, two versions. **A was chosen.** |
| `variants.html` | Title, Ura wording, door layouts, panel openings. |
| `final.html` | Separator, section title, shidoin wording, chain subtitle. |
| `names.html` | The six candidate names for the aside. **Ura was chosen.** |
| `switch.html` | Three ways to open the aside. |
| `loc-barcelona-f.html` | **The recommendation.** E plus D's un-underlined headings, the venues named in full everywhere, «espacios» for «salas», inclusive wording, and no Arashi Group in the hero. |
| `transicion.html` | **The transition period**: how current members move from the 2024-25 fees to the 2027 fees and the online system. The rule (each member switches the day after their last paid day; prepaid periods honoured, no top-up), every case, before and after prices, `/socios-actuales/`, the five emails signed by the treasurer, the panel's Transición tab, the videos and the timeline. Hand-written, no generator. **Approved 30 Oct 2026** with the six decisions in its section 9. |
| `inscripcion-pasos/-paginas/-correos/-admin.html`, `inscripcion-a.html` | Online signup and Stripe billing (spec of 14 Oct 2026). **B, people first, was chosen** on 14 Oct 2026: every step on desktop and phone, Stripe's checkout and portal as they will look, the thank-you, members-area, withdrawal and terms pages, the changes to existing pages, all eleven member emails and the admin side. A, plan first, is kept as the alternative that was turned down. Generators `build_signup.py` (shared CSS, A, admin) and `build_signup_b.py`. **Awaiting confirmation.** |
| `panel-cuotas.html` | The membership back office for the volunteer who runs it: **Pendiente** (paper forms, keikogi, sports-centre cards, turning 17, failed payments), **Miembros** (search, filters, one family in detail), the phone at the dojo with undo and the confirm sheet, the Cloudflare Access sign-in and the empty state. Money stays in Stripe. Generator `build_panel.py`. **Approved 15 Oct 2026 and built** in `services/membership/src/panel/`. |
| `footer-cuotas-a/-b/-c.html` | Where the membership's standing links go (members area, terms, withdrawal, signing up), on the real /cuotas/ page: **A** a fourth footer column "Tu cuota"; **B** a separate group inside "Practicar"; **C** the members area in the top bar and the contract's links in a line closing the footer. Generator `build_footer_cuotas.py` reads the dev server's build of the membership branch. **A chosen 15 Oct 2026** and built without "Inscribirse", which Practicar already carries. |
| `venue-photos.html` | The October 2026 venue photographs on /barcelona/ and /sant-adria-de-besos/: three layouts and four colour grades. Crops are CSS on the whole file. Photos in `venuephotos/`. |
| `venue-espronceda-a/b/c.html` | A page per venue, drawn for CxEM Espronceda: Twin, Photo first, Arrival guide. Built around the real /barcelona/ shell, so build first. |
| `loc-barcelona-e.html` | C's structure and order, with the fact block redrawn in the site's own tokens and the steps and timetable taken from D. |
| `loc-barcelona-a/-b/-c/-d.html` | The location page. A is a reference entry with the facts first, B a landing page that opens with the room, C the two combined — and **D is C rebuilt out of the site's own components** (`page-head`, `.hm-sec`, `.hm-fig`, `.hm-facts`, `.hm-steps`, `.hm-ven`, `.ab-faq`, `.hm-btn`), which is the recommendation. Barcelona is the template for `/badalona/` and `/sant-adria-de-besos/`. **Undecided.** |
| `footer-venues.html` | The footer's "Dónde entrenamos" column. It already names the four venues and already points at `/acceso/` anchors; the question is whether the three towns should point at their own pages instead. **A** repoints three URLs and changes nothing else; **B** drops to four rows, folds the UB into `/barcelona/` and puts Barcelona first. **B is the recommendation. Undecided.** |
| `video-siblings.html` | What goes at the foot of a video watch page. Each of the 24 links one sibling through the pager and nothing else, and 21 of them are among the pages Google has never crawled. **A** keeps the pager and adds the three it cannot reach; **B** replaces both with one dated grid of the other five. **B is the recommendation. Undecided.** |
| `bar-glosario-a/-b.html`, `bar-recursos-a/-b.html` | The sticky search-and-filter bar on a phone, two proposals, each shown on both pages. **A was chosen** and is built: one line, chips in a drawer. B kept the chips visible by scrolling them, which hides options behind an edge. |

## Editing them

The HTML in this directory is **generated**. The sources are in `src/`:

- `_dat.py` — real figures pulled from `_data/` and `_events/`
- `_aside.py` — Ura's content and both layouts
- `_home2.py` — the home page
- `_gloss.py` — the 123 glossary terms
- `build3.py`, `build_gloss.py`, `build_about.py`, `build_extra.py` — the builders
- `build_loc.py` — the location-page proposals. Every fact on both pages comes out
  of `_data/venues.yml`, `_data/schedule.yml` and `_data/fees.yml`; nothing is
  invented, because a location page that invents anything is the exact thing
  Google penalises.
- `build_links.py` — the two internal-linking proposals. Reads the venue column
  straight out of `_data/footer.yml` and the six records out of `_videos/`, so the
  rows and the thumbnails in the mockup are the real ones. The link counts quoted
  in it were measured on the built site, not estimated.
- `_bar.py` / `build_bar.py` — the sticky-bar proposals. `build_bar.py` reads
  `_data/resources.yml` directly rather than keeping a second copy of it, so the
  chip counts and the label lengths in the mockup are the ones that really have
  to wrap. The measurements quoted in it were taken off the built pages at
  375x667, not estimated.

Edit the source, run `render.sh`, review, then implement in the site proper.
