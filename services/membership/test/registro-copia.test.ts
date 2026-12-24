// The daily reduced copy of the register (docs/membership/registro-sync.gs),
// run here against a small stand-in for Google Sheets that reads what is typed
// the way Sheets does: "+34 600" in a cell that is not text is a sum, "08911"
// loses its 0, and a dropdown refuses a word it does not have.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';

interface Cell { v: unknown; fmt: string; fx: string; list?: string[] }
const show = (c: Cell) => (c.v instanceof Date ? c.v.toISOString().slice(0, 10) : c.fx ? `=${c.fx}` : c.v === '' ? '' : String(c.v));

class Sheet {
  rows: Cell[][];
  writes = 0;
  constructor(rows: unknown[][], public list: Record<number, string[]> = {}) {
    this.rows = rows.map((r) => r.map((v) => this.cell(v)));
  }
  cell(v: unknown): Cell {
    if (typeof v === 'string' && v.startsWith('fx:')) return { v: 'x', fmt: 'General', fx: v.slice(3) };
    return { v, fmt: v instanceof Date ? 'yyyy-mm-dd' : typeof v === 'string' ? '@' : 'General', fx: '' };
  }
  getMaxRows() { return this.rows.length; }
  insertRowsAfter(_: number, n: number) { for (let i = 0; i < n; i++) this.rows.push(this.rows[0].map(() => ({ v: '', fmt: 'General', fx: '' }))); }
  deleteRow(r: number) { this.writes++; this.rows.splice(r - 1, 1); }
  getDataRange() {
    const g = (f: (c: Cell) => unknown) => () => this.rows.map((r) => r.map(f));
    return { getDisplayValues: g(show), getValues: g((c) => c.v), getNumberFormats: g((c) => c.fmt), getFormulas: g((c) => (c.fx ? `=${c.fx}` : '')) };
  }
  getRange(r: number, c: number) {
    const cell = this.rows[r - 1][c - 1];
    const sheet = this;
    return {
      setNumberFormat(f: string) { cell.fmt = f; },
      setFormulaR1C1(f: string) { sheet.writes++; cell.fx = f; cell.v = 'x'; },
      getFormulaR1C1: () => cell.fx,
      getDataValidation: () => ({ copy: () => ({ setAllowInvalid: () => ({ build: () => null }) }) }),
      setDataValidation() { delete sheet.list[c]; },
      setValue(v: unknown) {
        sheet.writes++;
        if (sheet.list[c] && v !== '' && !sheet.list[c].includes(String(v))) throw new Error('data validation');
        cell.fx = '';
        if (typeof v === 'string' && cell.fmt !== '@') {
          if (/^\d{4}-\d\d-\d\d$/.test(v)) { cell.v = new Date(`${v}T00:00:00Z`); return; }
          if (/^\+?[\d ]+$/.test(v)) { cell.v = Number(v.replace(/\s/g, '')); return; }
        }
        cell.v = v;
      }
    };
  }
}

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const BAND = (n: number) => ['PERSONA', ...Array(n - 1).fill('')];
const HEAD = ['id', 'estado', 'nombre', 'apellidos', 'nacimiento', 'edad', 'familia', 'telefono', 'cp', 'centro', 'notas'];
const person = (n: number, o: Partial<Record<string, unknown>> = {}) => {
  const p: Record<string, unknown> = { id: `A-000${n}`, estado: 'activo', nombre: `Nombre${n}`, apellidos: `Apellido${n}`, nacimiento: day(`199${n}-05-0${n}`), edad: 'fx:AGE',
    familia: `F0${n}`, telefono: `+34 600 000 00${n}`, cp: '08911', centro: 'BDN-MUS', notas: 'privado', ...o };
  return HEAD.map((h) => p[h] ?? '');
};
// The copy: its own order of columns, one of its own, none of the private ones.
const CHEAD = ['id', 'nombre', 'apellidos', 'estado', 'nacimiento', 'edad', 'telefono', 'cp', 'centro', 'mi columna'];
const inCopy = (n: number, own: string, o: Partial<Record<string, unknown>> = {}) => {
  const src = Object.fromEntries(HEAD.map((h, i) => [h, person(n, o)[i]]));
  return CHEAD.map((h) => (h === 'mi columna' ? own : src[h]));
};

let log: string[], triggers: string[];
function script(src: Sheet, copy: Sheet, props: Record<string, string> = { COPIA_ID: 'copy' }) {
  const book = (s: Sheet, id: string) => ({ getId: () => id, getSheetByName: (n: string) => (n === 'Socios' ? s : null) });
  const on = (fn: string) => { const t: Record<string, unknown> = {}; for (const k of ['timeBased', 'atHour', 'everyDays', 'inTimezone']) t[k] = () => t; t.create = () => triggers.push(fn); return t; };
  const code = readFileSync(new URL('../../../docs/membership/registro-sync.gs', import.meta.url), 'utf8');
  return new Function('SpreadsheetApp', 'PropertiesService', 'LockService', 'Logger', 'ScriptApp',
    `${code}\nreturn { copia, copiaPreview, setupCopia };`)(
    { getActive: () => book(src, 'register'), openById: () => book(copy, 'copy'), flush() {} },
    { getScriptProperties: () => ({ getProperty: (k: string) => props[k] ?? null }) },
    { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    { log: (s: string) => log.push(s) },
    { getProjectTriggers: () => triggers.map((t) => ({ getHandlerFunction: () => t })), deleteTrigger: (t: { getHandlerFunction: () => string }) => { triggers = triggers.filter((x) => x !== t.getHandlerFunction()); }, newTrigger: on }
  ) as { copia(): void; copiaPreview(): void; setupCopia(): void };
}
const values = (s: Sheet, id: string) => { const h = s.rows[1].map(show), r = s.rows.find((x) => show(x[0]) === id)!; return Object.fromEntries(h.map((k, i) => [k, show(r[i])])); };
const four = (o: Record<number, Partial<Record<string, unknown>>> = {}) => new Sheet([BAND(HEAD.length), HEAD, ...[1, 2, 3, 4].map((n) => person(n, o[n]))]);
const copyOf = (ns: number[]) => new Sheet([BAND(CHEAD.length), CHEAD, ...ns.map((n) => inCopy(n, `mío ${n}`))]);

describe('the reduced copy of the register', () => {
  beforeEach(() => { log = []; triggers = ['sync', 'changed']; });

  it('copies what changed, in the columns the copy has and no others', () => {
    const src = four({ 2: { apellidos: 'Nuevo Apellido', telefono: '+34 611 222 333', cp: '08005', nacimiento: day('1992-12-31') } });
    const copy = copyOf([1, 2, 3, 4]);
    script(src, copy).copia();
    expect(copy.rows[1].map(show)).toEqual(CHEAD);
    expect(values(copy, 'A-0002')).toEqual({ id: 'A-0002', nombre: 'Nombre2', apellidos: 'Nuevo Apellido', estado: 'activo', nacimiento: '1992-12-31', edad: '=AGE',
      telefono: '+34 611 222 333', cp: '08005', centro: 'BDN-MUS', 'mi columna': 'mío 2' });
    expect(copy.writes).toBe(4);
    expect(JSON.stringify(copy.rows)).not.toContain('privado');
    expect(src.writes).toBe(0);
  });
  it('adds somebody new, takes out who is gone, and keeps the copy\u2019s own column with its person', () => {
    const src = new Sheet([BAND(HEAD.length), HEAD, person(1), person(3), person(5)]);
    const copy = copyOf([3, 2, 1]);   // sorted another way by whoever uses it
    script(src, copy).copia();
    expect(copy.rows.slice(2).map((r) => show(r[0]))).toEqual(['A-0003', 'A-0001', 'A-0005']);
    expect(values(copy, 'A-0001')['mi columna']).toBe('mío 1');
    expect(values(copy, 'A-0005')).toMatchObject({ telefono: '+34 600 000 005', cp: '08911', edad: '=AGE', nacimiento: '1995-05-05', 'mi columna': '' });
  });
  it('does nothing the second time', () => {
    const src = four({ 1: { estado: 'baja' } }), copy = copyOf([1, 2, 3]);
    script(src, copy).copia();
    const n = copy.writes;
    script(src, copy).copia();
    expect(copy.writes).toBe(n);
  });
  it('lets in a word the copy\u2019s dropdown does not have', () => {
    const copy = copyOf([1, 2, 3, 4]);
    copy.list = { 4: ['activo', 'baja'] };
    script(four({ 4: { estado: 'pausa' } }), copy).copia();
    expect(values(copy, 'A-0004').estado).toBe('pausa');
  });
  it('touches nothing when the register looks wrong, or the property does', () => {
    const copy = copyOf([1, 2, 3, 4, 5, 6]);
    const run = (src: Sheet, props?: Record<string, string>) => () => script(src, copy, props).copia();
    expect(run(new Sheet([BAND(HEAD.length), HEAD, person(1), person(2)]))).toThrow('no se toca');
    expect(run(new Sheet([BAND(HEAD.length), HEAD]))).toThrow('no se toca');
    expect(run(new Sheet([BAND(HEAD.length), HEAD, person(1), person(1)]))).toThrow('repetidos');
    expect(run(new Sheet([['otra cosa']]))).toThrow('cabeceras');
    expect(run(four(), {})).toThrow('COPIA_ID');
    expect(run(four(), { COPIA_ID: 'register' })).toThrow('misma hoja');
    expect(copy.writes).toBe(0);
  });
  it('the preview writes nothing, and the log names no one', () => {
    const copy = copyOf([1, 2, 3]);
    script(four({ 1: { apellidos: 'Secreto' } }), copy).copiaPreview();
    expect(copy.writes).toBe(0);
    expect(log.join('\n')).toContain('Nuevas: A-0004');
    expect(log.join('\n')).not.toMatch(/Secreto|Nombre4|\+34/);
  });
  it('its daily trigger leaves the panel\u2019s two alone, and is not installed twice', () => {
    const s = script(four(), copyOf([1, 2, 3, 4]));
    s.setupCopia(); s.setupCopia();
    expect([...triggers].sort()).toEqual(['changed', 'copia', 'sync']);
  });
});
