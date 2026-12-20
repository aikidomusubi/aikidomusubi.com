// One way to write a phone number, the sheet's and Stripe's alike:
// "+34 600 000 000", grouped as each country writes its own. The register's
// script (docs/membership/registro-sync.gs, phone_) has the same table: keep
// the two in step.
const GROUPS: Record<string, number[]> = {
  '34': [3, 3, 3], '1': [3, 3, 4], '380': [2, 3, 4], '33': [1, 2, 2, 2, 2], '39': [3, 3, 4], '44': [4, 6],
  '351': [3, 3, 3], '49': [3, 4, 4], '7': [3, 3, 2, 2], '52': [2, 4, 4], '54': [2, 4, 4], '57': [3, 3, 4],
  '58': [3, 3, 4], '51': [3, 3, 3], '56': [1, 4, 4], '212': [3, 6], '90': [3, 3, 4], '86': [3, 4, 4], '91': [5, 5],
  '40': [3, 3, 3], '48': [3, 3, 3], '41': [2, 3, 2, 2], '32': [3, 2, 2, 2], '31': [1, 4, 4], '30': [3, 3, 4],
  '55': [2, 5, 4], '53': [1, 3, 4], '593': [2, 3, 4], '595': [3, 3, 3], '598': [2, 3, 3], '591': [1, 3, 4]
};
const CODES = Object.keys(GROUPS).sort((a, b) => b.length - a.length);

// The number in that form, or what was written if it cannot tell (a country
// not in the table, a length that does not fit): never guess at a number.
export function phoneFormat(v: string): string {
  const t = (v ?? '').trim();
  if (!t) return '';
  let d = t.replace(/\D/g, '');
  if (t.startsWith('+')) { /* international already */ }
  else if (d.startsWith('00')) d = d.slice(2);
  else if (/^[6789]\d{8}$/.test(d)) d = '34' + d;
  else return t;
  const cc = CODES.find((c) => d.startsWith(c));
  if (!cc) return t;
  const rest = d.slice(cc.length), g = GROUPS[cc];
  if (g.reduce((a, b) => a + b, 0) !== rest.length) return t;
  const out: string[] = [];
  let i = 0;
  for (const k of g) { out.push(rest.slice(i, i + k)); i += k; }
  return `+${cc} ${out.join(' ')}`;
}
