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
// Aikikai number or document leaves the sheet. A birth date goes only for a
// minor (the fee depends on it); a phone only for an adult, and for a minor
// only the tutor's, since whoever pays is one of those.
//
// The key is a script property, REGISTER_SYNC_KEY, pasted by hand in Project
// Settings. It is never written in this file.

// workers.dev, not api.aikidomusubi.com: Spanish ISPs block Cloudflare's shared
// addresses during football matches, and api. sits on them (20 December 2026).
const API = 'https://membership.aikidomusubi.workers.dev/registro/sync';
const TAB = 'Socios';
const SEND = ['id', 'estado', 'nombre', 'apellidos', 'nacimiento', 'menor', 'centro', 'alta_dojo', 'exento', 'familia',
  'email_de_quien_paga', 'telefono', 'tutor_telefono', 'idioma', 'cuota_actual', 'categoria_actual', 'importe', 'forma_pago', 'pagado_desde',
  'pagado_hasta', 'debe', 'abono_polideportivo', 'sigue', 'cuota_2027', 'estado_2027', 'notas'];
// The only columns the panel may write. Anything else it asks for is refused.
const WRITABLE = ['nombre', 'apellidos', 'email_de_quien_paga', 'telefono', 'tutor_telefono', 'centro', 'nacimiento', 'estado',
  'sigue', 'pagado_hasta', 'debe', 'idioma', 'cuota_2027', 'estado_2027'];
// Written as text, so that Sheets does not read "+34 600…" as a sum or drop a
// leading zero.
const AS_TEXT = ['telefono', 'tutor_telefono', 'cuota_2027', 'estado_2027'];
// The dropdowns on the two columns the panel fills, as the panel writes them.
// The sheet was built with fewer: cash paid quarterly or yearly had no word.
const LISTS = {
  cuota_2027: ['mes', 'trimestre', 'año', 'efectivo mes', 'efectivo trimestre', 'efectivo año'],
  estado_2027: ['pendiente', 'enlace enviado', 'inscrito', 'no sigue', 'exento']
};
const LISTS_VERSION = '2';

// Run once by hand: installs the two triggers (and asks Google for permission).
function setup() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('changed').forSpreadsheet(SpreadsheetApp.getActive()).onChange().create();
  lists_();
  sync();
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
  PropertiesService.getScriptProperties().setProperty('LISTS', LISTS_VERSION);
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
  if (!sh) throw new Error('No encuentro la pestaña ' + TAB);
  const values = sh.getDataRange().getDisplayValues();
  const hr = values.findIndex((r) => r.indexOf('id') >= 0 && r.indexOf('familia') >= 0);
  if (hr < 0) throw new Error('No encuentro la fila de cabeceras (id, familia…) en ' + TAB);
  const head = values[hr];
  const body = values.slice(hr + 1).filter((r) => r[head.indexOf('id')] || r[head.indexOf('nombre')]);
  return { sh: sh, hr: hr, head: head, body: body, col: (k) => head.indexOf(k) };
}

function run_(write) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('REGISTER_SYNC_KEY');
  if (!key) throw new Error('Falta la propiedad del script REGISTER_SYNC_KEY (Configuración del proyecto).');
  if (write && props.getProperty('LISTS') !== LISTS_VERSION) lists_();
  const s = read_();
  const col = s.col;
  const yes = (v) => /^s/i.test(String(v || '').trim());
  const rows = s.body.map((r) => SEND.map((k) => {
    const i = col(k);
    if (i < 0) return '';
    if (k === 'nacimiento' && !yes(r[col('menor')])) return '';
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
      if (!sheetRow[o.id]) { Logger.log('La fila %s ya no está: no se escribe %s.', o.id, o.col); mark(o.n); return; }
      Logger.log('%s · %s = «%s»', o.id, o.col, o.value);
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
      if (write) s.sh.appendRow(line);
      s.body.push(line);   // a second person of the same new family joins it
      mark(o.n);
    }
  });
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
    revisar: 'alta en línea: completar datos', notas: 'Añadido desde el panel'
  };
  Object.keys(row).forEach((k) => { if (WRITABLE.indexOf(k) >= 0) v[k] = row[k]; });
  if (row.email_de_quien_paga && col('email') >= 0) v.email = row.email_de_quien_paga;
  return v;
}
