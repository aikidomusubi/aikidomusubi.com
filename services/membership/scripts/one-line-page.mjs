// The rule both checks share: the website's (one-line.mjs) and the panel's
// (a11y.mjs). Titles and sentences may wrap. A button, a menu item, a tab, a
// chip and a small spaced-out label may not, at these widths. An element that
// is really a title, such as the name of a place, says so with data-wraps.
export const WIDTHS = [320, 360, 390];

// Runs in the page. Returns what is broken at this width.
export function broken() {
  const seen = new Set(), out = [];
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && r.right > 0 && r.left < innerWidth; };
  // Rows of text, block by block: a name over an address is two labels of one
  // line each, not one label on two. Rows are rectangles that do not overlap.
  const lines = (el) => {
    const blocks = new Map(), walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      let box = n.parentElement;
      if (!n.textContent.trim() || !box.checkVisibility() || box.closest('.sr-only, .visually-hidden')) continue;
      while (box !== el && getComputedStyle(box).display === 'inline') box = box.parentElement;
      const range = document.createRange(); range.selectNodeContents(n);
      blocks.set(box, [...(blocks.get(box) ?? []), ...[...range.getClientRects()].filter((r) => r.width > 1)]);
    }
    let most = 0;
    for (const rects of blocks.values()) {
      rects.sort((a, b) => a.top - b.top);
      let rows = 0, bottom = -1e9;
      for (const r of rects) { if (r.top + r.height / 2 > bottom) rows++; bottom = Math.max(bottom, r.bottom); }
      most = Math.max(most, rows);
    }
    return most;
  };
  const boxed = (el, s) => s.display !== 'inline' && parseFloat(s.paddingLeft) >= 6 &&
    (s.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(s.borderTopWidth) > 0 && parseFloat(s.borderLeftWidth) > 0);
  const name = (el) => el.tagName.toLowerCase() + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '') +
    ' in ' + (el.parentElement.className || el.parentElement.tagName).toString().split(' ')[0];
  const buttons = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('svg, .sr-only, .visually-hidden, p, blockquote, h1, h2, h3, h4, h5, h6, tbody th, [data-wraps]')) continue;
    const text = el.innerText?.trim();
    if (!text || text.length > 40 || !shown(el)) continue;
    const s = getComputedStyle(el);
    const control = el.matches('button, [role=tab], a, label, summary') && boxed(el, s);
    const tag = (s.textTransform === 'uppercase' || parseFloat(s.letterSpacing) >= parseFloat(s.fontSize) * .05);
    const menu = el.matches('.nv-top, nav a, th, .btn');
    if (!(control || tag || menu)) continue;
    if (control) buttons.push(el);
    // A card that is one big link holds a title and a sentence: not a label.
    if (el.querySelector('p, h1, h2, h3, h4, dl, ul, picture, img, div')) continue;
    if (lines(el) > 1 && ![...seen].some((x) => x.contains(el))) { seen.add(el); out.push({ kind: 'wrap', what: name(el), text: text.replace(/\s+/g, ' ') }); }
  }
  const pairs = [];
  for (const parent of new Set(buttons.map((b) => b.parentElement))) {
    const kids = buttons.filter((b) => b.parentElement === parent && !b.querySelector('p, div, img'));
    if (kids.length === 2) pairs.push({ kind: 'pair', what: name(kids[0]), text: kids.map((k) => k.innerText.trim().replace(/\s+/g, ' ')).join(' | '), stacked: kids[1].getBoundingClientRect().top >= kids[0].getBoundingClientRect().bottom - 1 });
  }
  return { wraps: out, pairs };
}
