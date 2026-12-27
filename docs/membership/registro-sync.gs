// Registro de socios ⇄ panel de cuotas.
//
// Bound to the Google Sheet «Registro de socios» (Extensiones → Apps Script).
// Every five minutes, and a little after somebody edits the sheet, it sends the
// Socios tab to the membership Worker. The panel compares it with Stripe and
// the transition, and lists every difference on its Registro page.
//
// NOTHING IS WRITTEN HERE UNTIL IT HAS BEEN REVIEWED ON THE PANEL. The Worker
// answers with the changes Juanma has accepted there for the sheet; this
// script makes exactly those, and only in the columns in WRITABLE, then tells
// the Worker on its next call so that they leave the queue.
//
// Setup, step by step, and what each part does: docs/membership/REGISTRO.md.
//
// It sends only the columns the comparison needs. No DNI, passport, address,
// Aikikai number, comment (notas) or document leaves the sheet. A phone goes only for an
// adult, and for a minor only the tutor's, since whoever pays is one of those.
// Since 27 December 2026 also the birth date, the Japanese name and the grade:
// the members' app fills with them what it has empty, and never the other way
// without Juanma's yes on the Registro page.
//
// The key is a script property, REGISTER_SYNC_KEY, pasted by hand in Project
// Settings. It is never written in this file.

// workers.dev, not api.aikidomusubi.com: Spanish ISPs block Cloudflare's shared
// addresses during football matches, and api. sits on them (20 December 2026).
const API = 'https://membership.aikidomusubi.workers.dev/registro/sync';
const TAB = 'Socios';
const SEND = ['id', 'estado', 'nombre', 'apellidos', 'nacimiento', 'menor', 'centro', 'alta_dojo', 'alumno_de', 'exento', 'familia',
  'email_de_quien_paga', 'telefono', 'tutor_telefono', 'idioma', 'cuota_actual', 'categoria_actual', 'importe', 'forma_pago', 'pagado_desde',
  'pagado_hasta', 'debe', 'abono_polideportivo', 'sigue', 'cuota_2027', 'estado_2027', 'nombre_kana', 'apellidos_kana', 'grado'];
// The only columns the panel may write. Anything else it asks for is refused.
const WRITABLE = ['nombre', 'apellidos', 'email_de_quien_paga', 'telefono', 'tutor_telefono', 'centro', 'nacimiento', 'estado',
  'sigue', 'pagado_hasta', 'debe', 'idioma', 'cuota_2027', 'estado_2027',
  'alta_dojo', 'nombre_kana', 'apellidos_kana', 'grado', 'email', 'tutor_nombre', 'tutor_email'];
// Written as text, so that Sheets does not read "+34 600…" as a sum or drop a
// leading zero.
const AS_TEXT = ['telefono', 'tutor_telefono', 'cuota_2027', 'estado_2027'];
// The dropdowns on the two columns the panel fills, as the panel writes them.
// The sheet was built with fewer: cash paid quarterly or yearly had no word.
// Code below is ASCII: \u00f1 is ñ. A copy and paste that mangled UTF-8 once
// put 'a√±o' in the dropdown instead of 'año' (21 December 2026).
const LISTS = {
  cuota_2027: ['mes', 'trimestre', 'a\u00f1o', 'efectivo mes', 'efectivo trimestre', 'efectivo a\u00f1o'],
  estado_2027: ['pendiente', 'enlace enviado', 'inscrito', 'no sigue', 'exento']
};
// The look of the Socios rows, put on every row down to ROWS_TO (or the last
// person, if there are more): font, row height, the thin line under each row,
// the formulas of edad and menor, and the filter. NEVER a number format: on
// 20 December 2026 setting each column's "most common" format made Sheets
// re-read the cells, so phones became broken formulas (#ERROR!), postal codes
// lost their leading 0 and years became dates in 1905. Formats are set only by
// clean(), cell by cell, for the columns in TEXT_COLS and DATE_COLS.
const ROWS_TO = 100;
// Bump to apply LISTS and the look again on the next run.
const LAYOUT_VERSION = '4';
// Always text, so that Sheets never reads "+34 600..." as a sum or "08911" as
// a number.
const TEXT_COLS = ['telefono', 'tutor_telefono', 'cp'];
// Dates, written yyyy-mm-dd. alta_dojo may hold only a year (2008): that stays
// a year.
const DATE_COLS = ['nacimiento', 'alta_dojo', 'pagado_desde', 'pagado_hasta', 'dni_caducidad', 'pasaporte_caducidad',
  'aikikai_alta', 'hoja_inscripcion', 'autorizacion_imagen', 'autorizacion_menor'];
const FORMULA_COLS = ['edad', 'menor'];

// Run once by hand: installs the two triggers (and asks Google for permission).
function setup() {
  off_(['sync', 'changed']);
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('changed').forSpreadsheet(SpreadsheetApp.getActive()).onChange().create();
  layout_();
  sync();
}

// Removes this script's triggers for these functions, and no others.
function off_(names) {
  ScriptApp.getProjectTriggers().forEach((t) => { if (names.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
}

function layout_() {
  lists_();
  tidy_();
  PropertiesService.getScriptProperties().setProperty('LAYOUT', LAYOUT_VERSION);
}

// Puts LISTS on their columns, from the first member row down. Runs by itself
// once per LISTS_VERSION; a value outside the list is still allowed, as
// before, and only marked.
function lists_() {
  const s = read_();
  const rows = s.sh.getMaxRows() - (s.hr + 1);
  Object.keys(LISTS).forEach((k) => {
    const c = s.col(k);
    if (c < 0 || rows < 1) return;
    const rule = SpreadsheetApp.newDataValidation().requireValueInList(LISTS[k], true).setAllowInvalid(true).build();
    s.sh.getRange(s.hr + 2, c + 1, rows, 1).setDataValidation(rule);
  });
}

function tidy_() {
  const s = read_();
  const sh = s.sh, width = s.head.length, first = s.hr + 2;
  const to = Math.max(ROWS_TO, s.hr + 1 + s.body.length);
  if (sh.getMaxRows() < to) sh.insertRowsAfter(sh.getMaxRows(), to - sh.getMaxRows());
  const n = to - first + 1;
  const all = sh.getRange(first, 1, n, width);
  all.setFontFamily('Arial').setFontSize(11).setVerticalAlignment('middle');
  all.setBorder(null, null, true, null, null, true, '#D7D7D2', SpreadsheetApp.BorderStyle.SOLID);
  sh.setRowHeights(first, n, 24);

  // edad and menor: a person's row with neither gets the formula the others have.
  const shown = all.getDisplayValues();
  const named = (i) => shown[i][s.col('id')] || shown[i][s.col('nombre')];
  FORMULA_COLS.forEach((k) => {
    const c = s.col(k);
    if (c < 0) return;
    const fx = sh.getRange(first, c + 1, n, 1).getFormulasR1C1().map((r) => r[0]);
    const f = fx.find((x) => x);
    if (!f) return;
    fx.forEach((x, i) => { if (!x && named(i) && shown[i][c] === '') sh.getRange(first + i, c + 1).setFormulaR1C1(f); });
  });

  // The filter covers every row, keeping whatever is filtered now.
  const filter = sh.getFilter();
  if (filter && filter.getRange().getLastRow() < to) {
    const keep = {};
    for (let c = 1; c <= width; c++) {
      const k = filter.getColumnFilterCriteria(c);
      if (k) keep[c] = k.copy().build();
    }
    filter.remove();
    const nf = sh.getRange(s.hr + 1, 1, to - s.hr, width).createFilter();
    Object.keys(keep).forEach((c) => nf.setColumnFilterCriteria(Number(c), keep[c]));
  }
}

// ---- clean-up ------------------------------------------------------------
// cleanPreview() lists in the log every cell it would change and everything it
// found wrong but will not guess at. clean() makes exactly those changes.
// Nothing outside phone, cp, the dates and a few trims is touched, and never
// DNI, passport or Aikikai numbers.
function cleanPreview() { clean_(false); }
function clean() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('Hay una sincronizaci\u00f3n en marcha: vuelve a probar en un minuto.');
  try { clean_(true); } finally { lock.releaseLock(); }
}

// Digits per group after the country code, by country. Spain first.
const PHONE_GROUPS = {
  '34': [3, 3, 3], '1': [3, 3, 4], '380': [2, 3, 4], '33': [1, 2, 2, 2, 2], '39': [3, 3, 4], '44': [4, 6],
  '351': [3, 3, 3], '49': [3, 4, 4], '7': [3, 3, 2, 2], '52': [2, 4, 4], '54': [2, 4, 4], '57': [3, 3, 4],
  '58': [3, 3, 4], '51': [3, 3, 3], '56': [1, 4, 4], '212': [3, 6], '90': [3, 3, 4], '86': [3, 4, 4], '91': [5, 5],
  '40': [3, 3, 3], '48': [3, 3, 3], '41': [2, 3, 2, 2], '32': [3, 2, 2, 2], '31': [1, 4, 4], '30': [3, 3, 4],
  '55': [2, 5, 4], '53': [1, 3, 4], '593': [2, 3, 4], '595': [3, 3, 3], '598': [2, 3, 3], '591': [1, 3, 4]
};
const CODES = Object.keys(PHONE_GROUPS).sort((a, b) => b.length - a.length);

// "+34 600 000 000" from anything a person wrote, or null if it cannot tell.
function phone_(v) {
  const t = String(v || '').trim();
  if (!t) return '';
  let d = t.replace(/\D/g, '');
  if (/^\+/.test(t)) { /* international already */ }
  else if (/^00/.test(d)) d = d.slice(2);
  else if (/^[6789]\d{8}$/.test(d)) d = '34' + d;
  else return null;
  const cc = CODES.find((c) => d.indexOf(c) === 0);
  if (!cc) return null;
  const rest = d.slice(cc.length), g = PHONE_GROUPS[cc];
  if (g.reduce((a, b) => a + b, 0) !== rest.length) return null;
  const out = [];
  let i = 0;
  g.forEach((k) => { out.push(rest.slice(i, i + k)); i += k; });
  return '+' + cc + ' ' + out.join(' ');
}

function clean_(write) {
  const s = read_();
  const sh = s.sh, width = s.head.length, first = s.hr + 2;
  const last = Math.max(first, sh.getLastRow());
  const n = last - first + 1;
  const range = sh.getRange(first, 1, n, width);
  const val = range.getValues(), shown = range.getDisplayValues(), fx = range.getFormulas();
  const dv = range.getDataValidations();
  const col = s.col;
  const changes = [], doubts = [];
  const who = (i) => shown[i][col('id')] || ((shown[i][col('nombre')] + ' ' + shown[i][col('apellidos')]).trim()) || ('fila ' + (first + i));
  const named = (i) => shown[i][col('id')] || shown[i][col('nombre')];
  const set = (i, k, value, fmt, why) => changes.push({ r: first + i, c: col(k) + 1, who: who(i), k: k, from: shown[i][col(k)], to: value, fmt: fmt, why: why });
  const doubt = (i, k, why) => doubts.push(who(i) + ' \u00b7 ' + k + ': ' + why);

  for (let i = 0; i < n; i++) {
    if (!named(i)) continue;

    // Phones. A cell broken into a formula (#ERROR!) still has the number in it.
    ['telefono', 'tutor_telefono'].forEach((k) => {
      const c = col(k);
      if (c < 0) return;
      let raw = shown[i][c];
      if (fx[i][c] && /^=\+?[\d\s]+$/.test(fx[i][c])) raw = '+' + fx[i][c].replace(/^=\+?/, '');
      if (!raw) return;
      const p = phone_(raw);
      if (p === null) doubt(i, k, '\u00ab' + raw + '\u00bb no parece un tel\u00e9fono que sepa escribir; rev\u00edsalo a mano.');
      else if (p !== shown[i][c] || fx[i][c] || typeof val[i][c] !== 'string') set(i, k, p, '@', 'tel\u00e9fono');
    });

    // Postal code: five digits, as text. Spain's lost leading 0 comes back.
    const cp = col('cp');
    if (cp >= 0 && shown[i][cp]) {
      const d = shown[i][cp].replace(/\D/g, '');
      const ok = d.length === 4 ? '0' + d : d;
      if (!/^\d{5}$/.test(ok) || d !== shown[i][cp].trim()) doubt(i, 'cp', '\u00ab' + shown[i][cp] + '\u00bb no es un c\u00f3digo postal de cinco cifras.');
      else if (ok !== shown[i][cp] || typeof val[i][cp] !== 'string') set(i, 'cp', ok, '@', 'c\u00f3digo postal');
    }

    // Dates.
    DATE_COLS.forEach((k) => {
      const c = col(k);
      if (c < 0 || shown[i][c] === '') return;
      const v = val[i][c];
      if (v instanceof Date) {
        const y = v.getFullYear();
        // A bare year shown as a date: 2008 is day 2008 after 1899-12-30, in 1905.
        if (y < 1906 && k === 'alta_dojo') {
          const serial = Math.round((v.getTime() - new Date(1899, 11, 30).getTime()) / 86400000);
          set(i, k, serial, '0', 'a\u00f1o le\u00eddo como fecha');
          return;
        }
        if (y < 1920 || y > 2100) doubt(i, k, 'la fecha ' + shown[i][c] + ' no tiene sentido.');
        else if (!/^\d{4}-\d{2}-\d{2}$/.test(shown[i][c])) set(i, k, null, 'yyyy-mm-dd', 'formato de fecha');
        if (k === 'nacimiento' && v > new Date()) doubt(i, k, 'naci\u00f3 en el futuro: ' + shown[i][c] + '.');
        return;
      }
      if (typeof v === 'number') {
        if (k === 'alta_dojo' && v >= 1950 && v <= 2100) return;   // a year: fine
        doubt(i, k, '\u00ab' + shown[i][c] + '\u00bb es un n\u00famero, no una fecha.');
        return;
      }
      const t = String(v).trim();
      let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
      // Written as yyyy-mm-dd text into a date-formatted cell: Sheets reads it as
      // that day whatever the script's time zone.
      const iso = (y, mo, d) => y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
      if (m) { set(i, k, iso(m[1], m[2], m[3]), 'yyyy-mm-dd', 'fecha escrita como texto'); return; }
      m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
      if (m) { set(i, k, iso(m[3], m[2], m[1]), 'yyyy-mm-dd', 'fecha d/m/a'); return; }
      if (k === 'alta_dojo' && /^\d{4}$/.test(t)) { set(i, k, Number(t), '0', 'a\u00f1o escrito como texto'); return; }
      if (/^autorizacion_/.test(k) && /^no/i.test(t)) return;   // "no autoriza"
      doubt(i, k, '\u00ab' + t + '\u00bb no es una fecha.');
    });

    // Trims: double spaces and stray spaces; e-mails in lower case.
    ['nombre', 'apellidos', 'direccion', 'municipio', 'nacionalidad', 'tutor_nombre'].forEach((k) => {
      const c = col(k);
      if (c < 0 || typeof val[i][c] !== 'string' || fx[i][c]) return;
      const t = val[i][c].replace(/\s+/g, ' ').trim();
      if (t !== val[i][c]) set(i, k, t, null, 'espacios');
    });
    ['email', 'email_de_quien_paga', 'tutor_email'].forEach((k) => {
      const c = col(k);
      if (c < 0 || typeof val[i][c] !== 'string' || !val[i][c]) return;
      const t = val[i][c].trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t)) doubt(i, k, '\u00ab' + val[i][c] + '\u00bb no parece un correo.');
      else if (t !== val[i][c]) set(i, k, t, null, 'correo en min\u00fasculas');
    });

    // Every dropdown cell holds one of its words.
    for (let c = 0; c < width; c++) {
      const rule = dv[i][c];
      if (!rule || shown[i][c] === '' || rule.getCriteriaType() !== SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) continue;
      const list = rule.getCriteriaValues()[0].map(String);
      const pending = changes.some((x) => x.r === first + i && x.c === c + 1);
      const bare = shown[i][c].replace(/\s+/g, ' ').trim();
      if (!pending && !fx[i][c] && bare !== shown[i][c] && list.indexOf(bare) >= 0) { set(i, s.head[c], bare, null, 'espacios'); continue; }
      if (!pending && list.indexOf(shown[i][c]) < 0) doubt(i, s.head[c], '\u00ab' + shown[i][c] + '\u00bb no est\u00e1 en su desplegable (' + list.join(' \u00b7 ') + ').');
    }
    // Formulas that fail.
    for (let c = 0; c < width; c++) {
      if (/^#(ERROR|REF|VALUE|N\/A|NAME|DIV\/0|NUM)/.test(shown[i][c]) && !changes.some((x) => x.r === first + i && x.c === c + 1))
        doubt(i, s.head[c], 'la celda da ' + shown[i][c] + '.');
    }
  }

  // The same id twice; and a person with no id gets the next free one, in
  // row order (the Leeme: every person keeps one for good, bajas included).
  const ids = {};
  let next = 0;
  for (let i = 0; i < n; i++) {
    const id = shown[i][col('id')];
    if (!id) continue;
    if (ids[id]) doubt(i, 'id', id + ' est\u00e1 repetido.');
    ids[id] = true;
    next = Math.max(next, parseInt(id.replace(/\D/g, ''), 10) || 0);
  }
  for (let i = 0; i < n; i++) {
    if (shown[i][col('id')] || !shown[i][col('nombre')]) continue;
    set(i, 'id', 'A-' + String(++next).padStart(4, '0'), '@', 'sin id');
  }

  changes.forEach((x) => Logger.log('%s \u00b7 %s: \u00ab%s\u00bb \u2192 \u00ab%s\u00bb (%s)', x.who, x.k, x.from, x.to === null ? x.from + ' (solo el formato)' : x.to, x.why));
  doubts.forEach((d) => Logger.log('REVISAR \u00b7 ' + d));
  Logger.log((write ? 'Cambiadas ' : 'Se cambiar\u00edan ') + changes.length + ' celdas. Para revisar a mano: ' + doubts.length + '.');
  // The Leeme's rule about the two 2027 columns, as it works now.
  const leeme = SpreadsheetApp.getActive().getSheetByName('L\u00e9eme');
  const OLD = 'las actualiza Claude a partir del panel cuando se le pide';
  const NEW = 'se escriben desde la p\u00e1gina Registro del panel cuando Juanma acepta el cambio; no se tocan a mano';
  const hit = leeme && leeme.createTextFinder(OLD).findNext();
  if (hit) Logger.log('L\u00e9eme %s: \u00ab%s\u00bb \u2192 \u00ab%s\u00bb', hit.getA1Notation(), OLD, NEW);
  if (!write) return;
  if (hit) hit.setValue(String(hit.getValue()).replace(OLD, NEW).trim());
  // The format first, then the value: a text cell takes "+34 600..." as text.
  changes.forEach((x) => {
    const cell = sh.getRange(x.r, x.c);
    if (x.fmt) cell.setNumberFormat(x.fmt);
    if (x.to !== null) cell.setValue(x.to);
  });
  // Empty rows below take the same formats, so what somebody types next is right.
  const to = Math.max(ROWS_TO, last);
  TEXT_COLS.forEach((k) => {
    const c = col(k);
    if (c < 0) return;
    for (let i = 0; i < to - first + 1; i++) {
      if (i < n && shown[i][c] !== '' && !changes.some((x) => x.r === first + i && x.c === c + 1)) continue;
      sh.getRange(first + i, c + 1).setNumberFormat('@');
    }
  });
  SpreadsheetApp.flush();
}

// Sends the sheet and lists in the log what the panel has accepted for it.
// Writes nothing.
function preview() { run_(false); }

function sync() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    run_(true);
    PropertiesService.getScriptProperties().setProperty('LAST', String(Date.now()));
  } finally { lock.releaseLock(); }
}

// On an edit. Typing down a column fires this once per cell; a run in the
// last 20 seconds is enough, and the five-minute trigger catches the rest.
function changed() {
  const last = Number(PropertiesService.getScriptProperties().getProperty('LAST') || 0);
  if (Date.now() - last < 20000) return;
  sync();
}

function read_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(TAB);
  if (!sh) throw new Error('No encuentro la pesta\u00f1a ' + TAB);
  const values = sh.getDataRange().getDisplayValues();
  const hr = values.findIndex((r) => r.indexOf('id') >= 0 && r.indexOf('familia') >= 0);
  if (hr < 0) throw new Error('No encuentro la fila de cabeceras (id, familia\u2026) en ' + TAB);
  const head = values[hr];
  const body = values.slice(hr + 1).filter((r) => r[head.indexOf('id')] || r[head.indexOf('nombre')]);
  return { sh: sh, hr: hr, head: head, body: body, col: (k) => head.indexOf(k) };
}

function run_(write) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('REGISTER_SYNC_KEY');
  if (!key) throw new Error('Falta la propiedad del script REGISTER_SYNC_KEY (Configuraci\u00f3n del proyecto).');
  if (write && props.getProperty('LAYOUT') !== LAYOUT_VERSION) layout_();
  const s = read_();
  const col = s.col;
  const yes = (v) => /^s/i.test(String(v || '').trim());
  const rows = s.body.map((r) => SEND.map((k) => {
    const i = col(k);
    if (i < 0) return '';
    if (k === 'telefono' && yes(r[col('menor')])) return '';
    if (k === 'tutor_telefono' && !yes(r[col('menor')])) return '';
    return r[i];
  }));

  // What this script made on its last run: the Worker takes them off its queue.
  const applied = JSON.parse(props.getProperty('APPLIED') || '[]');
  const res = UrlFetchApp.fetch(API, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify({ header: SEND, rows: rows, applied: write ? applied : [] })
  });
  if (res.getResponseCode() !== 200) throw new Error('El panel contesta ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  const ops = JSON.parse(res.getContentText()).ops || [];
  Logger.log('Enviadas ' + rows.length + ' filas. Aceptado en el panel y por escribir: ' + ops.length + '.');

  const sheetRow = {};
  s.body.forEach((r, i) => { if (r[col('id')]) sheetRow[r[col('id')]] = s.hr + 2 + i; });
  const done = [];
  // Saved after every change, so that a run cut short never makes one twice.
  const mark = (n) => { done.push(n); if (write) props.setProperty('APPLIED', JSON.stringify(done)); };
  if (write) props.setProperty('APPLIED', '[]');
  let nextId = Math.max(0, ...s.body.map((r) => parseInt(String(r[col('id')]).replace(/\D/g, ''), 10) || 0)) + 1;

  ops.forEach((o) => {
    if (o.op === 'set') {
      const c = col(o.col);
      if (c < 0 || WRITABLE.indexOf(o.col) < 0) { Logger.log('Rechazado: la columna %s no se escribe desde el panel.', o.col); return; }
      if (!sheetRow[o.id]) { Logger.log('La fila %s ya no est\u00e1: no se escribe %s.', o.id, o.col); mark(o.n); return; }
      Logger.log('%s \u00b7 %s = \u00ab%s\u00bb', o.id, o.col, o.value);
      if (write) {
        const cell = s.sh.getRange(sheetRow[o.id], c + 1);
        if (AS_TEXT.indexOf(o.col) >= 0 && o.value) cell.setNumberFormat('@');
        cell.setValue(o.value);
      }
      mark(o.n);
    } else if (o.op === 'add') {
      const id = 'A-' + String(nextId++).padStart(4, '0');
      const v = newRow_(s, o.row, o.familia_de, id);
      Logger.log('Fila nueva %s: %s %s (familia %s)', id, o.row.nombre, o.row.apellidos, v.familia);
      const line = s.head.map((k) => (k in v ? v[k] : ''));
      if (write) {
        // A phone in an ordinary cell would be read as a sum: as text, once the row is there.
        s.sh.appendRow(line.map((x, i) => (AS_TEXT.indexOf(s.head[i]) >= 0 ? '' : x)));
        const at = s.sh.getLastRow();
        line.forEach((x, i) => { if (x && AS_TEXT.indexOf(s.head[i]) >= 0) s.sh.getRange(at, i + 1).setNumberFormat('@').setValue(x); });
      }
      s.body.push(line);   // a second person of the same new family joins it
      mark(o.n);
    }
  });
  if (write && ops.some((o) => o.op === 'add')) tidy_();   // the new rows get the look too
  if (write) SpreadsheetApp.flush();
}

// A person who signed up online and had no row: the row accepted on the
// panel, in the payer's family if the sheet has one, else a new family.
function newRow_(s, row, payer, id) {
  const col = s.col;
  const lc = (x) => String(x || '').trim().toLowerCase();
  const hit = payer && s.body.find((r) => lc(r[col('email_de_quien_paga')]) === lc(payer) || (col('email') >= 0 && lc(r[col('email')]) === lc(payer)));
  let familia = hit && hit[col('familia')];
  if (!familia) {
    const n = Math.max(0, ...s.body.map((r) => parseInt(String(r[col('familia')]).replace(/\D/g, ''), 10) || 0)) + 1;
    familia = 'F' + String(n).padStart(2, '0');
  }
  const today = Utilities.formatDate(new Date(), 'Europe/Madrid', 'yyyy-MM-dd');
  const v = {
    id: id, estado: 'activo', alta_dojo: today, rol: 'alumno', exento: 'no', familia: familia,
    revisar: 'alta en l\u00ednea: completar datos', notas: 'A\u00f1adido desde el panel'
  };
  Object.keys(row).forEach((k) => { if (WRITABLE.indexOf(k) >= 0) v[k] = row[k]; });
  return v;
}

// ---- the reduced copy ----------------------------------------------------
// A second spreadsheet with some of the Socios columns, for whoever needs a
// list of members and not the whole register. Once a day this brings it up to
// date FROM HERE, one way: only the columns the copy already has, found by
// their name in its header row. It never adds a column, and a column that
// exists only in the copy is left alone, each cell with its person.
//
// It lives here and not in the copy on purpose: a script or an IMPORTRANGE in
// the copy would let anyone who can edit it read the whole register.
//
// The copy's id is the script property COPIA_ID, set by hand.
//   copiaPreview()  says in the log what it would change; writes nothing
//   setupCopia()    does it once and then every day between 4 and 5
const COPIA_COLS = ['id', 'nombre', 'apellidos'];   // a sheet without these is not the copy

function setupCopia() {
  copia();   // first, so that a problem shows before anything is scheduled
  off_(['copia']);
  ScriptApp.newTrigger('copia').timeBased().atHour(4).everyDays(1).inTimezone('Europe/Madrid').create();
}
function copiaPreview() { copia_(false); }
function copia() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('Hay una sincronizaci\u00f3n en marcha: vuelve a probar en un minuto.');
  try { copia_(true); } finally { lock.releaseLock(); }
}

function table_(sh) {
  const range = sh.getDataRange(), shown = range.getDisplayValues();
  const hr = shown.findIndex((r) => COPIA_COLS.every((k) => r.indexOf(k) >= 0));
  if (hr < 0) throw new Error('No encuentro la fila de cabeceras (id, nombre, apellidos) en ' + TAB);
  const head = shown[hr], col = (k) => head.indexOf(k);
  const from = hr + 1;
  // Where each person is, by id; and how far down the sheet anybody is.
  const at = {}, twice = [];
  let last = hr;
  for (let i = from; i < shown.length; i++) {
    const id = shown[i][col('id')];
    if (id || shown[i][col('nombre')]) last = i;
    if (!id) continue;
    if (id in at) twice.push(id); else at[id] = i;
  }
  return { sh: sh, head: head, col: col, shown: shown, val: range.getValues(), fmt: range.getNumberFormats(), fx: range.getFormulas(), at: at, twice: twice, last: last, from: from };
}

function copia_(write) {
  const id = PropertiesService.getScriptProperties().getProperty('COPIA_ID');
  if (!id) throw new Error('Falta la propiedad del script COPIA_ID (Configuraci\u00f3n del proyecto).');
  const here = SpreadsheetApp.getActive();
  if (id === here.getId()) throw new Error('COPIA_ID es el id de esta misma hoja, no el de la copia.');
  const other = SpreadsheetApp.openById(id).getSheetByName(TAB);
  if (!other) throw new Error('La copia no tiene la pesta\u00f1a ' + TAB);
  const a = table_(here.getSheetByName(TAB)), b = table_(other);
  if (a.twice.length || b.twice.length) throw new Error('Hay ids repetidos: ' + a.twice.concat(b.twice).join(', '));

  const cols = b.head.map((k, j) => ({ k: k, j: j, i: k ? a.col(k) : -1 }))
    .filter((c) => c.i >= 0 && b.head.indexOf(c.k) === c.j);
  const ids = Object.keys(a.at), had = Object.keys(b.at);
  const gone = had.filter((x) => !(x in a.at)), added = ids.filter((x) => !(x in b.at));
  // People leave one at a time. Many missing at once means this sheet was read
  // wrong or is being worked on, and the copy is better left as it was.
  if (!ids.length || gone.length > Math.max(3, had.length * 0.1)) {
    throw new Error('Faltan ' + gone.length + ' de las ' + had.length + ' personas de la copia: no se toca. Rev\u00edsalo.');
  }

  // A person's own row in the copy, or the first free one for somebody new.
  const rowOf = {};
  had.forEach((x) => { rowOf[x] = b.at[x]; });
  added.forEach((x, n) => { rowOf[x] = b.last + 1 + n; });
  const cells = [];
  ids.forEach((x) => {
    const i = a.at[x], r = rowOf[x], isNew = !(x in b.at);
    cols.forEach((c) => {
      // edad and menor work themselves out in the copy too: a formula stays,
      // and somebody new gets the one the others have.
      if (FORMULA_COLS.indexOf(c.k) >= 0) {
        if (!isNew && b.fx[r][c.j]) return;
        const like = had.find((y) => b.fx[b.at[y]][c.j]);
        if (like) { cells.push({ r: r, c: c.j, like: b.at[like], k: c.k }); return; }
      }
      const v = a.val[i][c.i], shown = a.shown[i][c.i];
      const now = r < b.shown.length ? b.val[r][c.j] : '', nowShown = r < b.shown.length ? b.shown[r][c.j] : '';
      if (shown === nowShown && typeof v === typeof now) return;
      cells.push({ r: r, c: c.j, v: v, shown: shown, fmt: a.fmt[i][c.i], k: c.k });
    });
  });
  // Only ids and column names in the log: it is kept by Google for days.
  Logger.log('Columnas que se copian: ' + cols.map((c) => c.k).join(', '));
  Logger.log('Solo en la copia, no se tocan: ' + (b.head.filter((k) => k && a.col(k) < 0).join(', ') || 'ninguna'));
  Logger.log('Nuevas: ' + (added.join(', ') || 'ninguna') + '. Se quitan: ' + (gone.join(', ') || 'ninguna') + '.');
  const per = {};
  cells.forEach((c) => { per[c.k] = (per[c.k] || 0) + 1; });
  Logger.log((write ? 'Celdas escritas: ' : 'Celdas que se escribir\u00edan: ') + cells.length + ' ' + JSON.stringify(per));
  if (!write) return;

  const need = Math.max(0, ...ids.map((x) => rowOf[x] + 1)) - other.getMaxRows();
  if (need > 0) other.insertRowsAfter(other.getMaxRows(), need);
  cells.forEach((c) => {
    const cell = other.getRange(c.r + 1, c.c + 1);
    if (c.like != null) { cell.setFormulaR1C1(other.getRange(c.like + 1, c.c + 1).getFormulaR1C1()); return; }
    // The format first, then the value: a text cell takes "+34 600..." as text
    // and "08911" with its 0. A date is written as it reads, in a date format.
    const text = typeof c.v === 'string';
    cell.setNumberFormat(text && /^[\s\d+=(.\/'-]/.test(c.v) ? '@' : c.fmt);
    const value = c.v instanceof Date && /^\d{4}-\d{2}-\d{2}$/.test(c.shown) ? c.shown : c.v;
    try { cell.setValue(value); } catch (e) {
      // The copy's dropdown lacks this word: let it in, marked, as here.
      const rule = cell.getDataValidation();
      if (!rule) throw e;
      cell.setDataValidation(rule.copy().setAllowInvalid(true).build());
      cell.setValue(value);
    }
  });
  // Bottom up, so that taking one out does not move the others.
  gone.map((x) => b.at[x]).sort((x, y) => y - x).forEach((r) => other.deleteRow(r + 1));
  SpreadsheetApp.flush();

  // Read it back: whatever Sheets understood differently is named, not assumed.
  const c = table_(other), bad = [];
  ids.forEach((x) => cols.forEach((k) => {
    if (FORMULA_COLS.indexOf(k.k) >= 0) return;
    if (!(x in c.at) || c.shown[c.at[x]][k.j] !== a.shown[a.at[x]][k.i]) bad.push(x + ' ' + k.k);
  }));
  if (bad.length) throw new Error('La copia no ha quedado igual en: ' + bad.slice(0, 20).join(', '));
}
