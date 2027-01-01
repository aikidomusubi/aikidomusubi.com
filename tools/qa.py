#!/usr/bin/env python3
"""
QA — the standing checks that run before any change is called done.

    npx gulp qa          (or: python3 tools/qa.py)

WHY THIS IS A SCRIPT AND NOT A CHECKLIST IN A DOCUMENT

Everything in here was, at some point, found by hand and then forgotten about
until it broke again: source files leaking into _site, a heading level skipped
on sixteen pages, an anchor offset measured against an element that no longer
existed, a link duplicated on every seminar. A written checklist drifts exactly
the way the `exclude:` list in _config.yml drifted. A script does not.

WHAT IT DOES NOT COVER

Anything needing a rendering engine: colour contrast, computed-style diffs
before/after a refactor, layout geometry, focus behaviour. Those need a real
browser and are listed under "Browser checks" in CLAUDE.md. This file is the
part that can be automated cheaply, and it is the part that should never be
skipped.

EXIT CODE

Non-zero if any FAIL is reported, so it can gate a build. WARN and INFO never
fail the run — they are trends worth watching, not errors.

NOTHING IS EXCLUDED. There used to be a WIP carve-out here: the four Resources
pages of an unfinished feature knowingly failed two checks, so every check
skipped any path containing "resources" or "recursos". That feature was
replaced by the data-driven /recursos/ page during the rebuild, and the
carve-out outlived it — the live Resources pages, in four languages, were still
being skipped by every check in this file. A blanket path match is a bad way to
exempt anything: it exempts whatever later takes the same name.
"""

import os
import re
import sys
import glob
import datetime
import gzip
import html
import json
import subprocess
import tempfile
from collections import Counter, defaultdict

SITE = '_site'
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
        'link', 'meta', 'param', 'source', 'track', 'wbr'}

FAILS, WARNS, INFOS = [], [], []


def fail(check, detail=''):
    FAILS.append((check, detail))


def warn(check, detail=''):
    WARNS.append((check, detail))


def info(check, detail=''):
    INFOS.append((check, detail))


def read(p):
    with open(p, encoding='utf-8') as f:
        return f.read()


def strip_noise(s):
    """Remove comments and raw-text elements before parsing structure."""
    s = re.sub(r'<!--.*?-->', '', s, flags=re.S)
    return re.sub(r'<(script|style|svg)\b.*?</\1>', '', s, flags=re.S | re.I)


def load_pages():
    out = []
    for p in sorted(glob.glob(SITE + '/**/index.html', recursive=True)):
        s = read(p)
        if 'http-equiv="refresh"' in s:      # jekyll-redirect-from stubs
            continue
        out.append((p, s))
    return out


# ---------------------------------------------------------------------------
# 1. Structure — the markup has to be well formed before anything else means
#    anything. A stray </div> silently reshapes a page and every other check
#    downstream then measures the wrong thing.
# ---------------------------------------------------------------------------
def check_structure(pages):
    bad = 0
    for p, raw in pages:
        s = strip_noise(raw)
        stack = []
        for m in re.finditer(r'<(/?)([a-zA-Z][\w-]*)([^>]*)>', s):
            closing, tag, attrs = m.group(1), m.group(2).lower(), m.group(3)
            if tag in VOID or attrs.rstrip().endswith('/'):
                continue
            if closing:
                if stack and stack[-1] == tag:
                    stack.pop()
                elif tag in stack:
                    bad += 1
                    fail('tag balance', f'{p}: <{tag}> closed early')
                    while stack and stack.pop() != tag:
                        pass
                else:
                    bad += 1
                    fail('tag balance', f'{p}: stray </{tag}>')
            else:
                stack.append(tag)
        if stack:
            bad += 1
            fail('tag balance', f'{p}: unclosed {",".join(stack[:3])}')
    print(f'  {"tag balance":<34} {len(pages)} pages, {bad} problems')


def check_ids(pages):
    n = 0
    for p, raw in pages:
        ids = re.findall(r'\sid="([^"]+)"', raw)
        dupes = {i for i in ids if ids.count(i) > 1}
        if dupes:
            n += 1
            fail('duplicate ids', f'{p}: {", ".join(sorted(dupes)[:3])}')
    print(f'  {"duplicate ids":<34} {n} pages affected')


# ---------------------------------------------------------------------------
# 2. Headings — exactly one h1, no skipped levels. Both Lighthouse and every
#    screen reader's heading list depend on it, and it is the check that caught
#    sixteen About pages shipping with no h1 at all.
# ---------------------------------------------------------------------------
def check_headings(pages):
    n = 0
    for p, raw in pages:
        hs = [int(m.group(1)) for m in re.finditer(r'<h([1-6])\b', strip_noise(raw))]
        if not hs:
            n += 1; fail('heading order', f'{p}: no headings')
        elif hs[0] != 1:
            n += 1; fail('heading order', f'{p}: starts at h{hs[0]}')
        elif hs.count(1) > 1:
            n += 1; fail('heading order', f'{p}: {hs.count(1)} h1s')
        else:
            for a, b in zip(hs, hs[1:]):
                if b > a + 1:
                    n += 1; fail('heading order', f'{p}: h{a} -> h{b}')
                    break
    print(f'  {"heading order":<34} {n} pages affected')


# ---------------------------------------------------------------------------
# 3. Links — every internal href must resolve, and every #fragment must exist
#    on the page it points at.
# ---------------------------------------------------------------------------
def resolves(u):
    u = u.split('#')[0].split('?')[0]
    if not u.startswith('/'):
        return True
    if u == '/':
        return True
    q = os.path.join(SITE, u.strip('/'))
    return os.path.isfile(os.path.join(q, 'index.html')) or os.path.isfile(q)


def check_links(pages):
    total = broken = anchors = 0
    for p, raw in pages:
        for m in re.finditer(r'href="(/[^"]*)"', raw):
            u = html.unescape(m.group(1))
            total += 1
            if not resolves(u):
                broken += 1
                fail('broken link', f'{p} -> {u}')
            elif '#' in u:
                base, frag = u.split('#', 1)
                target = os.path.join(SITE, base.strip('/'), 'index.html')
                if os.path.isfile(target) and f'id="{frag}"' not in read(target):
                    anchors += 1
                    fail('broken anchor', f'{p} -> {u}')
    print(f'  {"internal links":<34} {total} checked, {broken} broken, {anchors} dead anchors')


def check_image_refs(pages):
    """Every src and srcset URL must resolve.

    `check_links` only reads `href`, so a missing image is invisible to it.
    Three templates used to spell their srcset out by hand and name a `-800`
    for every image alike; sources narrower than 900px never get one, so 374
    of the 666 referenced variants were 404s — silent in the page, loud in the
    console, and a Best Practices failure on Galeria and Seminarios. The
    srcsets are generated from `_data/imgw.yml` now, and this is what keeps
    them honest when someone adds an image and forgets to regenerate it.
    """
    seen, broken = set(), 0
    for p, raw in pages:
        urls = set(re.findall(r'<(?:img|source)[^>]*?\ssrc="(/[^"]+)"', raw))
        for m in re.finditer(r'srcset="([^"]+)"', raw):
            for cand in m.group(1).split(','):
                cand = cand.strip().split()
                if cand and cand[0].startswith('/'):
                    urls.add(cand[0])
        for u in urls:
            seen.add(u)
            if not os.path.isfile(os.path.join(SITE, html.unescape(u).lstrip('/'))):
                broken += 1
                fail('missing image', f'{p} -> {u}')
    print(f'  {"image references":<34} {len(seen)} unique, {broken} missing')


def check_exam_cumulative():
    """The cumulative kyū sheet must still be the union of the five grades.

    `_data/exams-sheets.yml` is generated from `_data/exams.yml`. Edit a
    grade and forget to regenerate, and the "whole syllabus" sheet quietly
    disagrees with the sheet next to it — the kind of drift that is invisible
    until somebody prints both. Regenerated here in memory and compared.
    """
    tool = os.path.join('tools', 'exam-sheets.py')
    out = os.path.join('_data', 'exams-sheets.yml')
    if not os.path.exists(tool) or not os.path.exists(out):
        return
    r = subprocess.run([sys.executable, tool, '--check'],
                       capture_output=True, text=True)
    if r.returncode == 0:
        print(f'  {"exam syllabus":<34} cumulative sheet matches the five grades')
    elif 'PyYAML' in (r.stdout + r.stderr):
        # The tool needs a library that is deliberately not a project
        # dependency; say so rather than failing a build over it.
        warn('exam syllabus not verified', 'tools/exam-sheets.py needs PyYAML')
    else:
        fail('exam syllabus', (r.stdout + r.stderr).strip().split(chr(10))[-1])


# ---------------------------------------------------------------------------
# 4. Sitemap — generated, but every image it names must exist or the entry is
#    a broken reference on the page too.
# ---------------------------------------------------------------------------
def check_build_warnings():
    """Jekyll warns and carries on; that is how three pages went missing.

    A `: ` inside an unquoted front-matter value makes YAML read the line as a
    mapping. Jekyll prints "YAML Exception", skips the file, exits 0, and the
    page simply does not exist. Nothing downstream notices except a broken link
    somewhere else — if anything happens to link to it.

    This re-runs the build and reads the warnings, which is cheap next to
    finding out in production.
    """
    env = dict(os.environ, RUBYOPT='-E utf-8:utf-8')
    try:
        r = subprocess.run(['bundle', 'exec', 'jekyll', 'build', '--verbose'],
                           capture_output=True, text=True, env=env, timeout=180)
    except Exception as e:
        warn('build warnings', 'could not re-run jekyll: %s' % e)
        print('  %-34s skipped' % 'jekyll warnings')
        return
    out = (r.stdout or '') + (r.stderr or '')
    bad = [l.strip() for l in out.splitlines()
           if 'YAML Exception' in l or 'Build Warning' in l or 'Conversion error' in l]
    for b in bad[:6]:
        fail('jekyll warning', b[:160])
    print('  %-34s %d warnings' % ('jekyll warnings', len(bad)))


def check_orphan_layouts():
    """Every layout should be reachable. A page that failed to build leaves its
    layout with nothing pointing at it, which is the same symptom from the
    other side and costs nothing to check."""
    used = set()
    for f in glob.glob('_layouts/*.html'):
        used.add(os.path.splitext(os.path.basename(f))[0])
    seen = set()
    for f in (glob.glob('*.md') + glob.glob('*/*.md') + glob.glob('_*/*.md')):
        m = re.search(r'^layout:\s*(\S+)', read(f), re.M)
        if m:
            seen.add(m.group(1).strip('"\''))
    orphans = sorted(used - seen - {'default'})
    if orphans:
        warn('unused layout', ', '.join(orphans))
    print('  %-34s %d unused' % ('layouts', len(orphans)))


def check_less_selectors():
    """LESS silently deletes part of a selector, and it took hours to find.

    `a:hover b { ... }` compiles to `.scope b { ... }` — the compound before the
    descendant is dropped. The hover colour for every link in Ura's link block
    was therefore applied to *every* `b` in it, painting the whole list yellow,
    and nothing anywhere reported a problem. In lessc 4.4.2 it happens for two
    descendants, `b` and `s`; which two is a property of the compiler, not of
    this codebase, so the check asks the compiler rather than hard-coding them.

    A fixture names every HTML element after a pseudo-class. Any element whose
    prefix does not survive is then searched for in the real stylesheets.
    """
    probe = os.path.join(tempfile.gettempdir(), 'qa-less-probe.less')
    els = ('a abbr b bdi bdo br button cite code data del dfn em i img input kbd '
           'label mark output picture q rp rt ruby s samp select small span '
           'strong sub sup svg template textarea time u var wbr video div p h1 '
           'h2 h3 h4 h5 h6 ul ol li dl dt dd table thead tbody tr th td figure '
           'figcaption blockquote pre hr nav main header footer section article '
           'aside form fieldset legend').split()
    with open(probe, 'w') as fh:
        fh.write('.probe {\n')
        for e in els:
            fh.write('  a:hover %s { color: red; }\n' % e)
        fh.write('}\n')
    try:
        r = subprocess.run(['npx', 'lessc', probe], capture_output=True,
                           text=True, timeout=120)
    except Exception as e:
        warn('less selectors', 'could not run lessc: %s' % e)
        print('  %-34s skipped' % 'less selector loss')
        return
    lost = [e for e in els if re.search(r'(?m)^\.probe %s \{' % e, r.stdout)]

    hits = []
    if lost:
        pat = re.compile(r':[a-z-]+(?:\([^)]*\))?\s+(%s)(?=[\s,{])' % '|'.join(lost))
        for f in sorted(glob.glob('styles/*.less')):
            for n, line in enumerate(read(f).splitlines(), 1):
                if pat.search(line):
                    hits.append('%s:%d  %s' % (f, n, line.strip()[:70]))
    for h in hits:
        fail('less drops the compound — use a child combinator (`> %s`)' % lost[0], h)
    print('  %-34s %d swallowed by lessc (%s), %d in sources'
          % ('less selector loss', len(lost), ' '.join(lost) or '-', len(hits)))


def check_sitemap():
    f = os.path.join(SITE, 'sitemap.xml')
    if not os.path.isfile(f):
        fail('sitemap', 'not generated')
        return
    s = read(f)

    # A dev build. `jekyll serve` rewrites site.url to http://localhost:4000 and
    # it watches, so a running dev server silently overwrites whatever
    # `npx gulp build` just produced — and then every check below is auditing
    # the wrong site. This is a fail and not a warning because the sitemap that
    # ships would carry localhost URLs.
    if 'localhost' in s:
        fail('sitemap', 'built by `jekyll serve` — site.url is localhost. '
                        'Stop the dev server, then `rm -rf _site && npx gulp build`.')
        print('  %-34s DEV BUILD — stop `jekyll serve` and rebuild' % 'sitemap')
        return

    urls = re.findall(r'<loc>(.*?)</loc>', s)
    imgs = re.findall(r'<image:loc>(.*?)</image:loc>', s)
    missing = [u for u in set(imgs)
               if not os.path.isfile(SITE + u.replace('https://aikidomusubi.com', ''))]
    for u in missing[:5]:
        fail('sitemap image missing', u)

    # A lastmod cannot be in the future — a page has not changed on a day that
    # has not arrived, and Google discounts a lastmod it decides is unreliable.
    # This is here because the Seminars pages produced one without anybody
    # typing it: the sitemap advances a collection-backed index to its newest
    # item, and a seminar's date is when it WILL happen. Booking a masterclass
    # five months out dated the page 2027-01-30.
    today = datetime.date.today().isoformat()
    ahead = sorted(set(d for d in re.findall(r'<lastmod>(.*?)</lastmod>', s) if d > today))
    for d in ahead[:5]:
        fail('sitemap lastmod in the future', d)
    print(f'  {"sitemap":<34} {len(urls)} urls, {len(imgs)} images, '
          f'{len(missing)} missing, {len(ahead)} dated ahead')


# ---------------------------------------------------------------------------
# 4b. Structured data — that it PARSES, and nothing beyond that.
#
#     CLAUDE.md has claimed for some time that "qa.py validates that the JSON
#     parses". It did not; there was no such check, and the sentence was the
#     same kind of drift as the `exclude:` list and the purge safelist before
#     it — a written promise with nothing behind it.
#
#     It cost a build. Rewriting _includes/place-jsonld.html to omit empty
#     address fields left a bare comma after "@type": "PostalAddress" on every
#     Place on the site, which broke the ld+json block on four calendar pages
#     and four seminar pages at once. `npx gulp build` was green and so was
#     every check in this file.
#
#     THIS CHECKS SYNTAX, NOT SCHEMA. Whether Google wants a field it is not
#     getting is a question for Search Console and it stays there — see the
#     note in CLAUDE.md. What a script can know is whether the bytes between
#     the script tags are JSON at all, and a block that is not is worth
#     nothing however good its fields would have been.
# ---------------------------------------------------------------------------
def check_jsonld(pages):
    blocks = 0
    broken = 0
    for p, raw in pages:
        for m in re.finditer(
                r'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>',
                raw, re.S):
            blocks += 1
            try:
                json.loads(m.group(1))
            except ValueError as e:
                broken += 1
                if broken <= 5:
                    fail('structured data is not valid JSON',
                         f'{p}: {str(e)[:80]}')
    print(f'  {"structured data (ld+json)":<34} {blocks} blocks, {broken} not valid JSON')


# ---------------------------------------------------------------------------
# 5. Accessibility — the machine-checkable half. Contrast and focus behaviour
#    are browser checks and live in CLAUDE.md, not here.
# ---------------------------------------------------------------------------
def check_listings():
    """The map listings carry facts from this repo, and nothing syncs them.

    Google, Apple and Bing hold the address, the opening hours, which arts are
    taught, how many instructors there are and what a first visit costs. All of
    that lives in _data/ and all of it is copied into three dashboards by hand.

    A wrong opening hour on the site is a page somebody may not read that day.
    A wrong opening hour on Google is somebody standing outside a locked door,
    then a one-star review, then "temporarily closed" reports that Google reads
    as a signal against the listing. The listings are the version people act
    on, and they are the version nothing here updates.

    So: every file _data/listings.yml names in `fed_by:` is asked for its last
    commit date, and anything newer than that listing's `reviewed:` is
    reported. WARN and never FAIL — a dashboard needing a visit must not block
    a build, and a check that blocks gets commented out.

    Parsed with regex rather than PyYAML for the reason check 6 gives: PyYAML
    is deliberately not a project dependency, and a missing library must not be
    able to redden a build.
    """
    f = os.path.join('_data', 'listings.yml')
    if not os.path.exists(f):
        return
    src = read(f)

    fed = re.findall(r'^\s+-\s+(_data/[\w.-]+)', src, re.M)
    if not fed:
        return

    # last commit date per file, one git call
    changed = {}
    for path in fed:
        r = subprocess.run(['git', 'log', '-1', '--format=%ad', '--date=short', '--', path],
                           capture_output=True, text=True)
        d = r.stdout.strip()
        if d:
            changed[path] = d

    stale = []
    for block in re.split(r'(?=^  - id: )', src[src.index('listings:'):], flags=re.M)[1:]:
        lid = re.search(r'id: (\S+)', block)
        name = re.search(r'name: "([^"]+)"', block)
        rev = re.search(r'^\s+reviewed: (\d{4}-\d{2}-\d{2})', block, re.M)
        status = re.search(r'status: (\S+)', block)
        if not (lid and rev):
            continue
        newer = sorted(p for p, d in changed.items() if d > rev.group(1))
        if newer:
            stale.append((name.group(1) if name else lid.group(1), rev.group(1), newer))
        if status and status.group(1) != 'live':
            warn('listing not live', '%s is %s' % (name.group(1) if name else lid.group(1),
                                                   status.group(1)))

    if stale:
        for nm, rev, newer in stale:
            warn('listing may be out of date',
                 '%s last reviewed %s; changed since: %s'
                 % (nm, rev, ', '.join(os.path.basename(x) for x in newer)))
    else:
        n = len(re.findall(r'^  - id: ', src[src.index('listings:'):], re.M))
        print(f'  {"map listings":<34} {n} listings, none older than their data')


def check_seminar_listings():
    """The seminars are copied by hand to other sites, and nothing syncs them.

    Aikido Travel's timeline and the Google Business Profile's event posts list
    the same seminars as /seminarios/ (asked 2026-10-27). `seminar_listings:` in
    _data/listings.yml names them; any listing whose `reviewed:` is older than
    the last commit to _events/ is reported. WARN, never FAIL, like the map
    listings: a reminder to visit a dashboard must not block a build.
    """
    f = os.path.join('_data', 'listings.yml')
    if not os.path.exists(f):
        return
    src = read(f)
    if 'seminar_listings:' not in src:
        return
    block = src[src.index('seminar_listings:'):]
    r = subprocess.run(['git', 'log', '-1', '--format=%ad', '--date=short', '--', '_events'],
                       capture_output=True, text=True)
    changed = r.stdout.strip()
    if not changed:
        return
    late = []
    items = re.split(r'(?=^  - site: )', block, flags=re.M)[1:]
    for it in items:
        name = re.search(r'name: "([^"]+)"', it)
        url = re.search(r'url: "([^"]*)"', it)
        rev = re.search(r'^\s+reviewed: (\d{4}-\d{2}-\d{2})', it, re.M)
        if name and rev and changed > rev.group(1):
            late.append((name.group(1), rev.group(1), url.group(1) if url else ''))
    for nm, rev, url in late:
        warn('seminar listing may be out of date',
             '%s last updated %s; _events/ changed %s. Add or correct the seminars there%s, then set its reviewed: in _data/listings.yml'
             % (nm, rev, changed, f' ({url})' if url else ''))
    if not late:
        print(f'  {"seminar listings":<34} {len(items)} listings, none older than _events/')


def check_retired_urls(pages):
    """No internal link may point at a URL that only exists as a redirect.

    The `_courses/` to `_events/` rename moved /cursos/, /fotos/ and /videos/
    and their translations. jekyll-redirect-from keeps the old paths answering,
    so a stale internal link does not 404 and nothing notices — it just spends
    a redirect hop and hands Google a URL that carries a noindex stub.

    The list is not typed: it is every `redirect_from` key in the sources, so
    renaming another page protects that one too without editing this check.
    """
    retired = set()
    for f in glob.glob('*.md') + glob.glob('*/*.md') + glob.glob('*/*/*.md'):
        if f.startswith(('docs' + os.sep, 'node_modules' + os.sep)):
            continue
        src = read(f)
        m = re.search(r'^redirect_from:\s*$((?:\n\s+-\s*\S+)+)', src, re.M)
        if m:
            retired |= {u.strip('"\'') for u in re.findall(r'-\s*(\S+)', m.group(1))}
    if not retired:
        return

    bad = []
    for p, raw in pages:
        for href in set(re.findall(r'href="([^"]+)"', raw)):
            if href in retired:
                bad.append(f'{os.path.relpath(p, SITE)} -> {href}')
    if bad:
        fail('internal link to a retired URL', '; '.join(sorted(bad)[:5]))
    else:
        print(f'  {"retired urls":<34} {len(retired)} redirects, 0 internal links point at one')


def check_video_sitemap():
    """The sitemap's video entries must match the _videos/ collection.

    Search Console read "Video indexed: 0" for a whole 90-day window and the
    Sitemaps report read "Discovered videos: 0" — Google had found no video
    anywhere on a property with six of them on twenty-four pages, because the
    sitemap declared none. Adding a seventh video is one file in _videos/ plus
    four stubs, and nothing would say the sitemap had been left behind.

    Six videos on four language stubs each is 24 entries. The arithmetic is
    done from what is on disk rather than from a number written here.
    """
    sm = os.path.join(SITE, 'sitemap.xml')
    if not os.path.exists(sm) or not os.path.isdir('_videos'):
        return
    videos = [f for f in os.listdir('_videos') if f.endswith('.md')]
    langs = {'es', 'ca', 'en', 'ja'}
    want = len(videos) * len(langs)
    got = read(sm).count('<video:video>')
    if got != want:
        fail('video sitemap',
             f'{got} <video:video> entries for {len(videos)} videos x {len(langs)} '
             f'languages — expected {want}')
        return
    # every declared thumbnail has to be a file that exists, the same rule the
    # image entries are already held to
    missing = [u for u in re.findall(r'<video:thumbnail_loc>([^<]+)</video:thumbnail_loc>', read(sm))
               if not os.path.exists(os.path.join(SITE, u.split('/images/')[-1] and 'images', u.rsplit('/', 1)[1]))]
    if missing:
        fail('video sitemap thumbnails', f'{len(missing)} missing: {missing[0]}')
    else:
        print(f'  {"video sitemap":<34} {got} entries, {len(videos)} videos x 4 languages, thumbnails present')


def check_fee_descriptions(pages):
    """The fee stated in the fees pages' meta description must match fees.yml.

    The description used to open "La inscripcion es gratuita" and never name a
    price, on the page that holds every price on the site. Search Console for
    the 90 days to 2026-09-10 showed /cuotas/ at position 13.2 against a
    cluster of explicit price queries (precio, cuanto cuesta, aikido price,
    how much does aikido classes cost), so the number is in the description
    now.

    That puts a price in a second place, which is the drift this codebase keeps
    being bitten by: the venue address was written three times, the ?v= tokens
    twenty-two times, and the facility names three times, and every one of them
    disagreed with itself in the end. A meta description cannot be Liquid, so
    the number cannot be derived. This is the guard instead: change the fee in
    _data/fees.yml and the build tells you which four files still say the old
    one.
    """
    fees = os.path.join('_data', 'fees.yml')
    if not os.path.exists(fees):
        return
    src = open(fees, encoding='utf-8').read()
    block = re.search(r'^\s*monthly:\s*$(.*?)^\s*quarterly:', src, re.M | re.S)
    if not block:
        warn('fee descriptions not verified', 'monthly: block not found in _data/fees.yml')
        return
    want = {}
    for who in ('adults', 'children'):
        m = re.search(rf'^\s*{who}:\s*\{{\s*fee:\s*(\d+)', block.group(1), re.M)
        if m:
            want[who] = m.group(1)
    if len(want) != 2:
        warn('fee descriptions not verified', 'could not read monthly adult/child fee')
        return

    # A SUSPENDED CATEGORY MUST NOT BE ADVERTISED, which is the other half of
    # this check and the half that fired first. The children's group is not
    # running, so "25 € para ninos" in a meta description is a price for a
    # class nobody can join — the check would otherwise have insisted on
    # keeping exactly the sentence that had to go. A category carrying
    # `suspended:` in _data/fees.yml is required to be ABSENT from the
    # description instead of present in it, so reopening the class by deleting
    # that key turns the requirement back round on its own.
    cat = re.search(r'^categories:\s*$(.*?)^\w', src, re.M | re.S)
    suspended = set()
    if cat:
        for chunk in re.split(r'^  - id: ', cat.group(1), flags=re.M)[1:]:
            name = chunk.split(chr(10))[0].strip()
            if re.search(r'^\s+suspended:', chunk, re.M):
                suspended.add(name)

    bad, seen = [], 0
    for url, html in pages:
        if not re.search(r'/(cuotas|quotes|fees)/index\.html$', url.replace(os.sep, '/')):
            continue
        m = re.search(r'<meta name="description" content="([^"]*)"', html)
        if not m:
            continue
        seen += 1
        nums = set(re.findall(r'(\d+)\s*(?:&#8364;|\u20ac|EUR)', m.group(1)))
        nums |= set(re.findall(r'(\d+)\u30e6\u30fc\u30ed', m.group(1)))
        for who, amount in want.items():
            if who in suspended:
                if amount in nums:
                    bad.append(f'{url} advertises the {who} fee of {amount}, '
                               f'but that category is suspended in _data/fees.yml')
            elif amount not in nums:
                bad.append(f'{url} does not state the monthly {who} fee of {amount}')
    if bad:
        fail('fee descriptions', '; '.join(bad[:4]))
    elif seen:
        live = ', '.join(f'{w} {a}' for w, a in want.items() if w not in suspended)
        note = f'; {len(suspended)} suspended and correctly absent' if suspended else ''
        print(f'  {"fee descriptions":<34} {seen} pages state {live}, as fees.yml does{note}')


def check_a11y_rendered():
    """axe-core over the membership pages, after their scripts have run.

    check_a11y reads built HTML, which cannot see what a script builds: the
    signup's steps, its totals, its error summary. CLAUDE.md records the cost
    of that gap (the calendar's nameless buttons). This drives the signup in
    headless Chrome through every step, in four languages and two widths, and
    fails on any WCAG 2.2 AA violation (spec 5.5). It needs the membership
    package installed; without it this warns rather than fails, like the exam
    check without PyYAML.
    """
    pkg = os.path.join('services', 'membership')
    if not os.path.isdir(os.path.join(pkg, 'node_modules', 'puppeteer-core')):
        warn('rendered a11y not checked', 'run `npm install` in services/membership')
        return
    try:
        r = subprocess.run(['node', 'scripts/a11y.mjs', os.path.abspath(SITE)], cwd=pkg,
                           capture_output=True, text=True, timeout=600)
    except Exception as e:  # noqa: BLE001 — a tool failure is a warning, not a verdict
        warn('rendered a11y not checked', str(e))
        return
    if r.returncode != 0:
        lines = [l.strip() for l in (r.stdout + r.stderr).splitlines() if 'FAIL' in l]
        for l in lines[:10] or [(r.stdout + r.stderr).strip()[-200:]]:
            fail('a11y (rendered, axe)', l.replace('FAIL ', ''))


def check_one_line():
    """A label is one line at phone widths, on every page, in four languages.

    Titles and sentences may wrap; buttons, menu items, tabs, chips and small
    spaced-out labels may not, and two buttons that sit side by side stay so.
    Juanma's rule (31 December 2026), and the reason it is measured and not
    remembered: a new font or a longer translation breaks it silently.
    """
    pkg = os.path.join('services', 'membership')
    if not os.path.isdir(os.path.join(pkg, 'node_modules', 'puppeteer-core')):
        warn('one-line labels not checked', 'run `npm install` in services/membership')
        return
    try:
        r = subprocess.run(['node', 'scripts/one-line.mjs', os.path.abspath(SITE)], cwd=pkg,
                           capture_output=True, text=True, timeout=600)
    except Exception as e:  # noqa: BLE001 — a tool failure is a warning, not a verdict
        warn('one-line labels not checked', str(e))
        return
    if r.returncode != 0:
        lines = [l.strip() for l in r.stdout.splitlines() if l.startswith('FAIL')]
        for l in lines[:15] or [(r.stdout + r.stderr).strip()[-200:]]:
            fail('one-line label', l.replace('FAIL ', ''))


def check_hover():
    """Words stay readable under the pointer and under the keyboard.

    The site's yellow behind a hovered link once left white words on yellow, on
    a button only a script-less rule ever touched. Reading the CSS does not find
    that: which rule wins depends on where the element sits, so each kind of
    control is forced into hover and focus in Chrome and measured.
    """
    pkg = os.path.join('services', 'membership')
    if not os.path.isdir(os.path.join(pkg, 'node_modules', 'puppeteer-core')):
        warn('hover and focus not checked', 'run `npm install` in services/membership')
        return
    try:
        r = subprocess.run(['node', 'scripts/hover.mjs', os.path.abspath(SITE)], cwd=pkg,
                           capture_output=True, text=True, timeout=600)
    except Exception as e:  # noqa: BLE001 — a tool failure is a warning, not a verdict
        warn('hover and focus not checked', str(e))
        return
    if r.returncode != 0:
        lines = [l.strip() for l in r.stdout.splitlines() if l.startswith('FAIL')]
        for l in lines[:15] or [(r.stdout + r.stderr).strip()[-200:]]:
            fail('unreadable on hover or focus', l.replace('FAIL ', ''))


def check_a11y(pages):
    found = Counter()
    for p, raw in pages:
        body = raw[raw.find('<body'):]

        for m in re.finditer(r'<img[^>]*>', body):
            if 'alt=' not in m.group(0):
                found['img without alt'] += 1
                fail('a11y: img without alt', f'{p}: {m.group(0)[:60]}')

        for m in re.finditer(r'<a\b([^>]*)>(.*?)</a>', body, re.S):
            attrs, inner = m.group(1), m.group(2)
            if re.sub(r'<[^>]+>', '', inner).strip():
                continue
            if any(a in attrs for a in ('aria-label', 'aria-labelledby', 'title=')):
                continue
            if '<img' in inner and 'alt=""' not in inner:
                continue
            found['link with no name'] += 1
            fail('a11y: link with no accessible name', f'{p}: {m.group(0)[:60]}')

        for m in re.finditer(r'<button\b([^>]*)>(.*?)</button>', body, re.S):
            attrs, inner = m.group(1), m.group(2)
            if re.sub(r'<[^>]+>', '', inner).strip():
                continue
            if any(a in attrs for a in ('aria-label', 'aria-labelledby')):
                continue
            found['button with no name'] += 1
            fail('a11y: button with no accessible name', f'{p}: {m.group(0)[:60]}')

        ids = set(re.findall(r'\sid="([^"]+)"', raw))
        for m in re.finditer(r'aria-(?:labelledby|describedby|controls)="([^"]+)"', raw):
            for ref in m.group(1).split():
                if ref not in ids:
                    found['dangling aria reference'] += 1
                    fail('a11y: aria-* points at a missing id', f'{p}: {ref}')

        if raw.count('<main') != 1:
            found['main landmark'] += 1
            fail('a11y: not exactly one <main>', p)
        if not re.search(r'<html[^>]+lang="', raw):
            found['html lang'] += 1
            fail('a11y: <html> without lang', p)
        if 'skip-link' not in body or 'id="main"' not in body:
            found['skip link'] += 1
            fail('a11y: no skip link (WCAG 2.4.1)', p)
        for m in re.finditer(r'tabindex="([1-9]\d*)"', body):
            found['positive tabindex'] += 1
            fail('a11y: positive tabindex', f'{p}: {m.group(0)}')

    total = sum(found.values())
    detail = ', '.join(f'{k}: {v}' for k, v in found.most_common(3)) or 'clean'
    print(f'  {"accessibility (markup)":<34} {total} problems  ({detail})')


# ---------------------------------------------------------------------------
# 6. SEO and semantics — the per-page tags that have to be present and unique.
# ---------------------------------------------------------------------------
def page_lang(raw):
    m = re.search(r'<html[^>]+lang="([a-z-]+)"', raw)
    return m.group(1) if m else '?'


def check_seo(pages):
    """Duplicates are only counted WITHIN a language.

    "Aikido Musubi - Classes" is the title of both the Catalan and the English
    Classes page, because the word is spelled the same in both. That is not a
    duplicate-content problem: the pages carry distinct canonicals and are tied
    together by hreflang, which is exactly how a search engine is told they are
    language variants of one another. Flagging it would be a warning that is
    always wrong, and a warning that is always wrong teaches you to skip the
    warnings that are not.
    """
    titles, descs = defaultdict(Counter), defaultdict(Counter)
    missing = 0
    for p, raw in pages:
        lang = page_lang(raw)
        t = re.search(r'<title>([^<]*)</title>', raw)
        d = re.search(r'<meta name="description" content="([^"]*)"', raw)
        if not t or len(t.group(1).strip()) < 5:
            missing += 1; fail('seo: missing or short <title>', p)
        else:
            titles[lang][t.group(1).strip()] += 1
        if not d or len(d.group(1).strip()) < 20:
            missing += 1; fail('seo: missing or short meta description', p)
        else:
            descs[lang][d.group(1).strip()] += 1
        if 'rel="canonical"' not in raw:
            missing += 1; fail('seo: missing canonical', p)
        if 'hreflang=' not in raw:
            missing += 1; fail('seo: missing hreflang alternates', p)

    dup_t = [(l, t) for l, c in titles.items() for t, n in c.items() if n > 1]
    dup_d = [(l, d) for l, c in descs.items() for d, n in c.items() if n > 1]
    for l, t in dup_t[:3]:
        warn(f'seo: duplicate <title> within one language', f'[{l}] {t[:60]}')
    for l, d in dup_d[:3]:
        warn(f'seo: duplicate meta description within one language', f'[{l}] {d[:60]}')
    print(f'  {"seo tags":<34} {missing} missing, '
          f'{len(dup_t)} duplicate titles, {len(dup_d)} duplicate descriptions '
          f'(compared within each language)')


# ---------------------------------------------------------------------------
# 7. Build hygiene — no Gulp input may reach _site. This is enforced by
#    `check-assets` in gulpfile.js too; repeated here so `python3 tools/qa.py`
#    is a complete picture on its own.
# ---------------------------------------------------------------------------
def check_build_output():
    leaked = []
    for d in (SITE + '/styles', SITE + '/scripts'):
        if not os.path.isdir(d):
            continue
        for f in os.listdir(d):
            if f.endswith('.less') or (f.endswith('.js') and not f.endswith('.min.js')):
                leaked.append(f'{d}/{f}')
    for f in leaked:
        fail('source file deployed to _site', f)
    print(f'  {"build output":<34} {len(leaked)} source files leaked')


# ---------------------------------------------------------------------------
# 7b. Generated redirects that lead nowhere worth going.
#
#     `redirect_from:` makes jekyll-redirect-from write a REAL, crawlable HTML
#     page at each old path. That is right for a page that was renamed and has
#     inbound links — /cursos/ -> /seminarios/ is twelve of those and they earn
#     their keep.
#
#     The four 404 pages carried thirty-six more, added in July 2020: every
#     asset directory, once per language — /images/, /ca/scripts/, /ja/fonts/
#     and so on. Half of those paths have never existed in any language. Each
#     one answered 200 with a meta-refresh to a noindex page, so Googlebot
#     fetched thirty-six URLs, followed thirty-six redirects and was told at the
#     end of each not to index what it found. Deleting them lets those paths do
#     the honest thing and return a real 404.
#
#     The rule this checks is the general one: a redirect whose destination is
#     noindex is a URL that exists only to be crawled.
# ---------------------------------------------------------------------------
def check_redirects():
    targets, bad = {}, []
    for f in glob.glob(SITE + '/**/*.html', recursive=True):
        raw = open(f, encoding='utf-8', errors='ignore').read()
        if 'Redirecting&hellip;' not in raw:
            continue
        m = re.search(r'<link rel="canonical" href="([^"]+)"', raw)
        if m:
            targets[f] = m.group(1)

    for src, dest in targets.items():
        path = re.sub(r'^https?://[^/]+', '', dest)
        local = SITE + path
        if local.endswith('/'):
            local += 'index.html'
        if not os.path.exists(local):
            bad.append((src, dest, 'destino inexistente'))
            continue
        raw = open(local, encoding='utf-8', errors='ignore').read()
        if re.search(r'<meta name="robots" content="[^"]*noindex', raw):
            bad.append((src, dest, 'destino noindex'))

    for src, dest, why in bad:
        fail('redirect to a page that cannot be indexed',
             f'{src[len(SITE):]} -> {dest}  ({why})')
    print(f'  {"generated redirects":<34} {len(targets)} pages, {len(bad)} pointing at a noindex or missing target')


# ---------------------------------------------------------------------------
# 8. Dead code — CSS and JS that no built page can ever use. Purging hides most
#    of it, so it accumulates in the sources unnoticed.
# ---------------------------------------------------------------------------
def check_dead_code(pages):
    built = ' '.join(raw for _, raw in pages)
    dead = []
    for f in glob.glob('styles/*.less'):
        for cls in set(re.findall(r'\.([a-z][\w-]{3,})\s*[{,:]', read(f))):
            if cls.startswith(('nv-', 'ft-', 'tt-', 'cal-', 'gx-', 'fee-', 'vn-',
                               'vs-', 'ct-', 'cl-', 'ab-', 'pv-', 'skip-')):
                continue                     # built by script, or state classes
            if f'class="{cls}' in built or f' {cls}"' in built or f' {cls} ' in built:
                continue
            dead.append((os.path.basename(f), cls))
    shown = Counter(f for f, _ in dead)
    for f, n in shown.most_common(5):
        info('css classes with no matching markup', f'{f}: {n}')
    print(f'  {"dead css (informational)":<34} {len(dead)} classes with no markup')


# ---------------------------------------------------------------------------
# 9. Weight — what a visitor actually downloads. Render-blocking is what moves
#    the Lighthouse number, so it is reported separately.
# ---------------------------------------------------------------------------
def gz(path):
    p = os.path.join(SITE, path.split('?')[0].lstrip('/'))
    if not os.path.isfile(p):
        return 0
    with open(p, 'rb') as f:
        return len(gzip.compress(f.read(), 9))


def check_weight(pages):
    worst = []
    for p, raw in pages:
        css = re.findall(r'<link[^>]+rel="stylesheet"[^>]+href="(/[^"]+)"', raw) + \
              re.findall(r'<link[^>]+href="(/[^"]+)"[^>]+rel="stylesheet"', raw)
        js = [j for j in re.findall(r'<script[^>]+src="(/[^"]+)"', raw)]
        blocking = sum(gz(c) for c in css)
        total = len(gzip.compress(raw.encode(), 9)) + blocking + sum(gz(j) for j in js)
        worst.append((total, blocking, p))
    worst.sort(reverse=True)
    for t, b, p in worst[:3]:
        info('heaviest pages (gzip)',
             f'{p.replace(SITE + "/", "") or "home"}: {t // 1024} KB total, {b // 1024} KB render-blocking')
    if worst:
        avg = sum(t for t, _, _ in worst) // len(worst)
        maxb = max(b for _, b, _ in worst)
        print(f'  {"page weight (gzip)":<34} avg {avg // 1024} KB, worst render-block {maxb // 1024} KB')
        if maxb > 30 * 1024:
            warn('render-blocking CSS over 30 KB gzipped', f'{maxb // 1024} KB')


# ---------------------------------------------------------------------------
# 10. last_modified — the one part of the sitemap that is not automatic.
#
#     THIS ONE ASKS, IT DOES NOT ASSERT. It can see that a page's source changed;
#     it cannot see whether the RENDERED page changed. Most of the big diffs in
#     this repo are the opposite: content moved out of a .md and into a data file
#     and a layout, hundreds of lines removed, and the page a visitor sees is
#     byte-identical. Those must NOT be bumped — a lastmod Google decides is
#     unreliable is one it stops trusting altogether.
#
#     So: treat every line below as a question. Bump only where the rendered
#     content actually changed.
# ---------------------------------------------------------------------------
def check_lastmod():
    try:
        out = subprocess.run(['git', 'diff', '--numstat'],
                             capture_output=True, text=True, timeout=20).stdout
    except Exception:
        return
    today = subprocess.run(['date', '+%Y-%m-%d'], capture_output=True, text=True).stdout.strip()
    stale = []
    for line in out.strip().split('\n'):
        if not line.strip():
            continue
        parts = line.split('\t')
        if len(parts) != 3:
            continue
        added, deleted, f = parts
        if not f.endswith('.md') or f.startswith('_') or f == 'CLAUDE.md':
            continue
        if not os.path.isfile(f):
            continue
        try:
            added = int(added)
        except ValueError:
            continue
        if added < 3:                       # front-matter-only edits do not count
            continue
        m = re.search(r'^last_modified:\s*([\d-]+)\s*$', read(f), re.M)
        if m and m.group(1) < today:
            stale.append(f'{f} ({m.group(1)})')
    for f in stale[:6]:
        warn('source edited — did the RENDERED page change? if so, bump last_modified', f)
    print(f'  {"last_modified freshness":<34} {len(stale)} pages with edits and a stale date')


# ---------------------------------------------------------------------------
def main():
    if not os.path.isdir(SITE):
        print('no _site — run `npx gulp build` first')
        return 1

    pages = load_pages()
    print(f'\nQA — {len(pages)} built pages\n')

    check_structure(pages)
    check_ids(pages)
    check_headings(pages)
    check_links(pages)
    check_image_refs(pages)
    check_exam_cumulative()
    check_build_warnings()
    check_orphan_layouts()
    check_less_selectors()
    check_sitemap()
    check_jsonld(pages)
    check_retired_urls(pages)
    check_listings()
    check_seminar_listings()
    check_video_sitemap()
    check_fee_descriptions(pages)
    check_a11y(pages)
    check_a11y_rendered()
    check_one_line()
    check_hover()
    check_seo(pages)
    check_build_output()
    check_redirects()
    check_dead_code(pages)
    check_weight(pages)
    check_lastmod()

    print()
    for label, bucket in (('FAIL', FAILS), ('WARN', WARNS), ('INFO', INFOS)):
        if not bucket:
            continue
        grouped = defaultdict(list)
        for check, detail in bucket:
            grouped[check].append(detail)
        print(f'{label} ({len(bucket)})')
        for check, details in grouped.items():
            print(f'  {check}  x{len(details)}')
            for d in details[:3]:
                if d:
                    print(f'      {d}')
            if len(details) > 3:
                print(f'      … and {len(details) - 3} more')
        print()

    if FAILS:
        print(f'FAILED — {len(FAILS)} problem(s)\n')
        return 1
    print('All checks passed.'
          + (f' {len(WARNS)} warning(s) worth a look.' if WARNS else '') + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
