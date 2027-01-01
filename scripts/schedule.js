/* Training timetable — progressive enhancement only.
 *
 * The timetable itself is static HTML rendered at build time from
 * _data/schedule.yml. Everything in this file is optional: with JavaScript off
 * the visitor still gets the full week, every venue, every class, correctly
 * laid out. That is the point of the rewrite — the old build shipped an empty
 * <div> and fetched 174 KB of calendar library to fill it, so no JS meant no
 * schedule, and a crawler saw nothing at all.
 *
 * What this adds: category and venue filtering, day tabs on narrow screens,
 * today's column, a now-line, and per-class .ics export.
 */
(function () {
  'use strict';

  var root = document.getElementById('timetable');
  if (!root) return;

  var DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  var grid = root.querySelector('.timetable-grid');
  var days = Array.prototype.slice.call(root.querySelectorAll('.tt-day'));
  var classes = Array.prototype.slice.call(root.querySelectorAll('.tt-class'));
  var catInputs = Array.prototype.slice.call(root.querySelectorAll('input[name="category"]'));
  var locInputs = Array.prototype.slice.call(root.querySelectorAll('input[name="location"]'));
  var notes = Array.prototype.slice.call(root.querySelectorAll('.tt-note'));

  // Assigned further down, once the print-meta line exists; apply() calls it on
  // every filter change. Declared here because hoisting made it work 240 lines
  // before it was written, which reads like a bug even though it is not.
  var updateFilteredLabel = null;

  function minutes(hhmm) {
    var p = hhmm.split(':');
    return parseInt(p[0], 10) * 60 + parseInt(p[1], 10);
  }

  // -------------------------------------------------------------------------
  // Density. Only blocks shorter than 45 minutes lose anything: at the current
  // type sizes a 45-minute block is 60px tall and holds time, discipline and
  // level comfortably. An earlier, greedier threshold hid the level on both
  // Wednesday Aikido classes — which are exactly 45 minutes — for no reason.
  // Done here rather than in Liquid because it is about rendered height.
  // -------------------------------------------------------------------------
  classes.forEach(function (el) {
    var dur = minutes(el.dataset.end) - minutes(el.dataset.start);
    if (dur < 45) el.setAttribute('data-tiny', '');
  });

  // -------------------------------------------------------------------------
  // Filtering
  // -------------------------------------------------------------------------
  function activeCategories() {
    return catInputs.filter(function (i) { return i.checked && !i.disabled; })
                    .map(function (i) { return i.value; });
  }

  function activeLocation() {
    var on = locInputs.filter(function (i) { return i.checked; })[0];
    return on ? on.value : null;
  }


  // -------------------------------------------------------------------------
  // Disciplines a venue does not teach
  //
  // Sant Adrià and the university run Aikido only, so offering Judo, Karate
  // and Iaijutsu there is offering a filter that can only ever empty the grid.
  // Each venue's option lists what it actually teaches; the rest are disabled
  // and dimmed, and re-enabled when a venue that has them is chosen.
  //
  // A disabled chip stays checked. Unchecking it would mean that returning to
  // the dojo silently dropped disciplines the visitor never switched off.
  // -------------------------------------------------------------------------
  function syncAvailability() {
    var on = locInputs.filter(function (i) { return i.checked; })[0];
    if (!on) return;
    var available = (on.dataset.categories || '').split(/\s+/).filter(Boolean);

    catInputs.forEach(function (i) {
      var has = available.indexOf(i.value) !== -1;
      i.disabled = !has;
      i.closest('.tt-chip').toggleAttribute('data-unavailable', !has);
    });
  }

  function apply() {
    syncAvailability();
    // Only disciplines the venue teaches AND the visitor has left on.
    var cats = activeCategories();
    var loc = activeLocation();

    classes.forEach(function (el) {
      var show = el.dataset.location === loc && cats.indexOf(el.dataset.category) !== -1;
      if (show) el.removeAttribute('hidden');
      else el.setAttribute('hidden', '');
    });

    // Notes describe classes that are not in the grid, but they belong to a
    // venue and a discipline like everything else, so they follow the filters.
    notes.forEach(function (n) {
      var show = n.dataset.location === loc && cats.indexOf(n.dataset.category) !== -1;
      n.hidden = !show;
    });

    // Empty-state per day, so a filtered-out day says so instead of showing a
    // blank column with no explanation.
    days.forEach(function (day) {
      var any = day.querySelector('.tt-class:not([hidden])');
      var msg = day.querySelector('.tt-empty');
      if (msg) msg.hidden = !!any;
    });

    // Mirror checked state onto the label as an attribute. The stylesheet uses
    // :has() for this, which is fine everywhere current, but the attribute
    // keeps the dimming correct if :has() is unavailable.
    catInputs.forEach(function (i) {
      i.closest('.tt-chip').toggleAttribute('data-off', !i.checked);
    });

    if (updateFilteredLabel) updateFilteredLabel();
    updatePrintMeta(cats, loc);
  }

  // The printed sheet cannot show which chips were lit, so the selection is
  // spelled out under the title instead — otherwise a filtered printout is
  // indistinguishable from the full one.
  function updatePrintMeta(cats, loc) {
    var meta = root.querySelector('.tt-print-meta');
    if (!meta) return;
    var venue = locInputs.filter(function (i) { return i.checked; })[0];
    var venueName = venue ? venue.parentNode.querySelector('span').textContent.trim() : '';
    var names = catInputs.filter(function (i) { return i.checked; }).map(function (i) {
      return i.closest('.tt-chip').querySelector('.tt-chip-label').textContent.trim();
    });
    var parts = [];
    if (venueName) parts.push(venueName);
    // Naming every discipline when they are all on is noise; the printout
    // already shows them.
    if (names.length && names.length < catInputs.length) parts.push(names.join(' · '));
    meta.textContent = parts.join(' — ');
  }

  // -------------------------------------------------------------------------
  // URL state
  //
  // Both filters live in the query string, independently:
  //
  //   ?location=aikido-musubi&activities=aikido,judo
  //
  // so a link can carry a venue, a set of disciplines, or both. `activities`
  // is omitted when everything is selected — the common case should not have
  // to spell out every discipline just to say "no filter".
  // -------------------------------------------------------------------------
  function currentUrl() {
    var url = new URL(window.location.href);
    var on = locInputs.filter(function (i) { return i.checked; })[0];
    if (on) url.searchParams.set('location', on.dataset.slug);

    // What the visitor chose, not what the venue happens to allow. Recording
    // the filtered set would mean a link shared from Sant Adrià — where only
    // Aikido is taught — carried activities=aikido, and pinned that filter for
    // whoever opened it and switched to the dojo.
    var chosen = catInputs.filter(function (i) { return i.checked; })
                          .map(function (i) { return i.value; });
    if (chosen.length === catInputs.length) url.searchParams.delete('activities');
    else url.searchParams.set('activities', chosen.join(','));
    return url;
  }

  function syncUrl() {
    try {
      window.history.replaceState({}, '', currentUrl());
    } catch (e) { /* older browsers: the filters still work */ }
  }

  catInputs.forEach(function (i) {
    i.addEventListener('change', function () { apply(); syncUrl(); });
  });

  locInputs.forEach(function (i) {
    i.addEventListener('change', function () { apply(); syncUrl(); });
  });

  // Read both parameters on load. The hash form is still honoured because the
  // old calendar accepted #location=<slug> and links to it may exist.
  (function initFromUrl() {
    var params;
    try {
      params = new URL(window.location.href).searchParams;
      if (!params.get('location') && !params.get('activities') && window.location.hash) {
        params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      }
    } catch (e) { return; }

    var slug = params.get('location');
    if (slug) {
      var match = locInputs.filter(function (i) { return i.dataset.slug === slug; })[0];
      if (match) match.checked = true;
    }

    var acts = params.get('activities');
    if (acts) {
      var wanted = acts.split(',').map(function (a) { return a.trim(); }).filter(Boolean);
      // Ignore a list that names nothing real rather than showing an empty
      // timetable to someone who followed a stale link.
      var anyValid = catInputs.some(function (i) { return wanted.indexOf(i.value) !== -1; });
      if (anyValid) {
        catInputs.forEach(function (i) { i.checked = wanted.indexOf(i.value) !== -1; });
      }
    }
  })();

  // -------------------------------------------------------------------------
  // Venue dropdown
  //
  // A styled wrapper over the radios rather than a <select>, so the options can
  // carry colour and disabled state later without fighting native rendering.
  // The radios remain the source of truth, which keeps the control keyboard-
  // operable and means the filter still works if this never runs.
  // -------------------------------------------------------------------------
  var select = root.querySelector('.tt-select');

  if (select) {
    var toggle = select.querySelector('.tt-select-toggle');
    var value = select.querySelector('.tt-select-value');

    function closeSelect() {
      select.dataset.open = 'false';
      toggle.setAttribute('aria-expanded', 'false');
    }

    toggle.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = select.dataset.open === 'true';
      select.dataset.open = open ? 'false' : 'true';
      toggle.setAttribute('aria-expanded', open ? 'false' : 'true');
    });

    select.addEventListener('change', function () {
      var on = locInputs.filter(function (i) { return i.checked; })[0];
      if (on) value.textContent = on.dataset.label || on.value;
      closeSelect();
    });

    document.addEventListener('click', function (e) {
      if (!select.contains(e.target)) closeSelect();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeSelect();
    });
  }

  // -------------------------------------------------------------------------
  // Day tabs (narrow screens)
  // -------------------------------------------------------------------------
  var todayKey = DAYS[new Date().getDay()];

  var tabs = document.createElement('div');
  tabs.className = 'tt-tabs';
  tabs.setAttribute('role', 'tablist');

  days.forEach(function (day) {
    var key = day.dataset.day;
    var head = day.querySelector('.tt-day-head');
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tt-tab';
    btn.setAttribute('role', 'tab');
    btn.dataset.day = key;
    btn.textContent = head.querySelector('.tt-day-short').textContent.trim();
    btn.setAttribute('aria-label', head.querySelector('.tt-day-long').textContent.trim());
    if (key === todayKey) btn.setAttribute('data-today', '');
    tabs.appendChild(btn);
  });

  function selectDay(key) {
    days.forEach(function (d) { d.toggleAttribute('data-active', d.dataset.day === key); });
    Array.prototype.forEach.call(tabs.children, function (b) {
      var on = b.dataset.day === key;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.setAttribute('tabindex', on ? '0' : '-1');
    });
  }

  tabs.addEventListener('click', function (e) {
    var btn = e.target.closest('.tt-tab');
    if (btn) selectDay(btn.dataset.day);
  });

  // Arrow-key navigation, which is what a tablist is expected to support.
  tabs.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    var list = Array.prototype.slice.call(tabs.children);
    var i = list.indexOf(document.activeElement);
    if (i === -1) return;
    e.preventDefault();
    var next = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
    next.focus();
    selectDay(next.dataset.day);
  });

  grid.parentNode.insertBefore(tabs, grid);
  selectDay(todayKey);

  // Today's column on the wide layout.
  days.forEach(function (d) { d.toggleAttribute('data-today', d.dataset.day === todayKey); });

  // -------------------------------------------------------------------------
  // Now-line — only drawn while the current time falls inside a band
  // -------------------------------------------------------------------------
  var slot = parseInt(root.dataset.slot, 10) || 15;

  // Rebuild the band offsets from the axis labels rather than duplicating the
  // YAML here, so the two cannot drift.
  var bandStarts = [];
  Array.prototype.forEach.call(root.querySelectorAll('.tt-axis-label'), function (el) {
    bandStarts.push({ row: parseInt(el.style.getPropertyValue('--row'), 10),
                      min: minutes(el.textContent.trim()) });
  });

  function rowForNow() {
    var now = new Date();
    var mins = now.getHours() * 60 + now.getMinutes();
    // Find the hour label at or before now, within the same band run.
    var best = null;
    bandStarts.forEach(function (b) {
      if (b.min <= mins && (!best || b.min > best.min)) best = b;
    });
    if (!best) return null;
    var delta = mins - best.min;
    if (delta > 60) return null;               // we are in the gap between bands
    return best.row + delta / slot;
  }

  function drawNow() {
    var existing = root.querySelector('.tt-now');
    if (existing) existing.remove();
    var today = days.filter(function (d) { return d.dataset.day === todayKey; })[0];
    if (!today) return;
    var row = rowForNow();
    if (row === null) return;
    var body = today.querySelector('.tt-day-body');
    var line = document.createElement('div');
    line.className = 'tt-now';
    line.style.top = 'calc((' + row + ' - 1) * var(--slot-h))';
    line.setAttribute('aria-hidden', 'true');
    body.appendChild(line);
  }

  drawNow();
  setInterval(drawNow, 60000);

  // -------------------------------------------------------------------------
  // Add to calendar
  //
  // Built as a Blob at click time rather than shipped as files: 21 classes in
  // four languages would be 84 static .ics files to keep in sync with the YAML.
  // -------------------------------------------------------------------------
  var ICS_DAY = { sun: 'SU', mon: 'MO', tue: 'TU', wed: 'WE', thu: 'TH', fri: 'FR', sat: 'SA' };
  var icsLabel = root.dataset.icsLabel || 'Add to calendar';

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function nextOccurrence(dayKey, hhmm) {
    var target = DAYS.indexOf(dayKey);
    var d = new Date();
    var delta = (target - d.getDay() + 7) % 7;
    d.setDate(d.getDate() + delta);
    var p = hhmm.split(':');
    d.setHours(parseInt(p[0], 10), parseInt(p[1], 10), 0, 0);
    return d;
  }

  function stamp(d) {
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) +
           'T' + pad(d.getHours()) + pad(d.getMinutes()) + '00';
  }

  function icsFor(el, bodyOnly) {
    var start = nextOccurrence(el.dataset.day, el.dataset.start);
    var end = nextOccurrence(el.dataset.day, el.dataset.end);
    var uid = [el.dataset.category, el.dataset.location, el.dataset.day,
               el.dataset.start.replace(':', '')].join('-') + '@aikidomusubi.com';
    var vevent = [
      'BEGIN:VEVENT',
      'UID:' + uid,
      'DTSTAMP:' + stamp(new Date()),
      'DTSTART;TZID=Europe/Madrid:' + stamp(start),
      'DTEND;TZID=Europe/Madrid:' + stamp(end),
      'RRULE:FREQ=WEEKLY;BYDAY=' + ICS_DAY[el.dataset.day],
      'SUMMARY:' + el.dataset.title,
      'LOCATION:' + el.dataset.place,
      'END:VEVENT'
    ];
    if (bodyOnly) return vevent.join('\r\n');
    return [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Aikido Musubi//Training schedule//EN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      'UID:' + uid,
      'DTSTAMP:' + stamp(new Date()),
      'DTSTART;TZID=Europe/Madrid:' + stamp(start),
      'DTEND;TZID=Europe/Madrid:' + stamp(end),
      'RRULE:FREQ=WEEKLY;BYDAY=' + ICS_DAY[el.dataset.day],
      'SUMMARY:' + el.dataset.title,
      'LOCATION:' + el.dataset.place,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
  }

  var CAL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.7C4 7.4 5.8 5.5 8.2 5.5h7.6C18.2 5.5 20 7.4 20 9.7V16c0 2.3-1.8 4.2-4.2 4.2H8.2C5.8 20.2 4 18.3 4 16ZM4 10.2H20M12 12.6V17.8M9.4 15.2H14.6M8.2 3.2V7M15.8 3.2V7"/></svg>';

  function download(text, filename) {
    var blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var dl = document.createElement('a');
    dl.href = url;
    dl.download = filename;
    document.body.appendChild(dl);
    dl.click();
    dl.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  classes.forEach(function (el) {
    var a = document.createElement('a');
    a.className = 'tt-ics';
    a.href = '#';
    a.title = icsLabel;
    a.innerHTML = CAL_ICON + '<span class="tt-ics-text">' + icsLabel + '</span>';
    a.addEventListener('click', function (e) {
      e.preventDefault();
      download(icsFor(el), el.dataset.category + '-' + el.dataset.day + '.ics');
    });
    el.appendChild(a);
  });

  // -------------------------------------------------------------------------
  // Export what is currently filtered
  //
  // This is how "every Aikido class" is expressed without a link per
  // discipline: pick the chips, press the button. The label counts what will
  // be exported so the button says what it does before it is pressed.
  // -------------------------------------------------------------------------
  var exportLinks = root.querySelector('.tt-export-links');

  if (exportLinks) {
    var filtered = document.createElement('a');
    filtered.className = 'tt-export-link is-secondary';
    filtered.href = '#';
    filtered.innerHTML = CAL_ICON + '<span class="tt-filtered-label"></span>';

    filtered.addEventListener('click', function (e) {
      e.preventDefault();
      var wanted = classes.filter(function (el) { return !el.hasAttribute('hidden'); });
      var seen = {};
      var events = [];
      wanted.forEach(function (el) {
        // One class can appear on several days as separate blocks; the .ics
        // event already carries the repeat, so emit each only once.
        var key = el.dataset.category + el.dataset.location + el.dataset.start + el.dataset.end;
        if (seen[key]) return;
        seen[key] = true;
        events.push(icsFor(el, true));
      });
      download(
        ['BEGIN:VCALENDAR', 'VERSION:2.0',
         'PRODID:-//Aikido Musubi//Training schedule//EN', 'CALSCALE:GREGORIAN',
         'X-WR-CALNAME:' + (root.dataset.calName || 'Aikido Musubi')]
          .concat(events, ['END:VCALENDAR']).join('\r\n'),
        'aikido-musubi-schedule.ics'
      );
    });

    exportLinks.appendChild(filtered);

    var label = filtered.querySelector('.tt-filtered-label');
    var tpl = root.dataset.exportFiltered || 'Selection ({n})';
    updateFilteredLabel = function () {
      var n = classes.filter(function (el) { return !el.hasAttribute('hidden'); }).length;
      label.textContent = tpl.replace('{n}', n);
      filtered.hidden = (n === 0);
    };
  }

  // -------------------------------------------------------------------------
  // Share and print
  //
  // Share hands the current URL — filters and all — to the operating system's
  // own share sheet, so WhatsApp, Mail, Messages and the rest come from the
  // device rather than from a row of network buttons this site would have to
  // host and maintain. Where that API does not exist (most desktop browsers)
  // it falls back to copying the link, which is the same job done quietly.
  // -------------------------------------------------------------------------
  var actions = document.getElementById('tt-actions');

  if (actions) {
    var ICON_SHARE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 14.5V3.8M7.8 7.8 12 3.6 16.2 7.8M8 11H6.8c-.7 0-1.3.6-1.3 1.3v4.8c0 1.9 1.5 3.4 3.4 3.4h6.2c1.9 0 3.4-1.5 3.4-3.4v-4.8c0-.7-.5-1.3-1.2-1.3H16"/></svg>';
    var ICON_PRINT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 8.5V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v3.5M7 17H6a2 2 0 0 1-2-2v-4.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2V15a2 2 0 0 1-2 2h-1M8 14h8a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z"/></svg>';

    function makeAction(label, icon) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tt-action';
      b.innerHTML = icon + '<span>' + label + '</span>';
      actions.appendChild(b);
      return b;
    }

    var canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    var canCopy = typeof navigator !== 'undefined' && navigator.clipboard &&
                  typeof navigator.clipboard.writeText === 'function';

    if (canShare || canCopy) {
      var shareBtn = makeAction(actions.dataset.share, ICON_SHARE);
      var shareLabel = shareBtn.querySelector('span');

      shareBtn.addEventListener('click', function () {
        var url = currentUrl().href;
        var payload = {
          title: document.title,
          text: actions.dataset.shareText,
          url: url
        };
        if (canShare) {
          // The rejection when someone dismisses the sheet is not an error.
          navigator.share(payload).catch(function () {});
          return;
        }
        navigator.clipboard.writeText(url).then(function () {
          var was = shareLabel.textContent;
          shareLabel.textContent = actions.dataset.shareCopied;
          shareBtn.setAttribute('data-done', '');
          setTimeout(function () {
            shareLabel.textContent = was;
            shareBtn.removeAttribute('data-done');
          }, 2000);
        }).catch(function () {});
      });
    }

    if (typeof window.print === 'function') {
      var printBtn = makeAction(actions.dataset.print, ICON_PRINT);
      printBtn.addEventListener('click', function () { window.print(); });
    }
  }

  apply();
})();
