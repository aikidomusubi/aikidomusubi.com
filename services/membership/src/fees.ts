// What Stripe charges us, for the panel's Dinero → Comisiones and its forecast.
//
// Read from Stripe's own pages for Spain on 26 December 2026 and checked
// against every charge there had been: the fee of each payment, and Billing's
// 0.7 % taken apart a day later. Prices change: when a real fee and this
// table disagree, the page shows the real one and says so.
const cents = (n: number) => Math.round(n * 100) / 100;

export type How = 'card' | 'sepa' | 'other' | 'cash';
// What a fee was for. `billing` is Stripe's charge for running the
// memberships; `problem`, payments that bounced or were disputed.
export type FeeKind = 'card' | 'sepa' | 'other' | 'billing' | 'terminal' | 'problem' | 'payout' | 'rest';
export const FEE_KINDS: FeeKind[] = ['card', 'sepa', 'billing', 'terminal', 'other', 'problem', 'payout', 'rest'];

const CARD = { rate: 0.015, fixed: 0.25 };
const SEPA = 0.35;
const BILLING = 0.007;

// The fee of one payment, by the way it is paid.
export const feeOf = (how: How, amount: number) =>
  how === 'cash' || amount <= 0 ? 0 : how === 'sepa' ? SEPA : cents(amount * CARD.rate + CARD.fixed);
// Billing's part. For cash it is not known whether Stripe counts it: nothing
// it publishes says so, and none is forecast.
export const billingOf = (how: How, amount: number) => (how === 'cash' || amount <= 0 ? 0 : cents(amount * BILLING));

export interface Tariff { what: string; price: string; note: string; now: boolean }
export const TARIFFS_READ = '26 de diciembre de 2026';
export const TARIFFS: Tariff[] = [
  { what: 'Tarjeta', price: '1,5 % + 0,25 €', note: 'Por cada cobro con una tarjeta europea normal. Apple Pay, Google Pay y Link cuestan lo mismo.', now: true },
  { what: 'Domiciliación', price: '0,35 €', note: 'Por cada cobro, sea del importe que sea.', now: true },
  { what: 'Gestión de las cuotas', price: '0,7 %', note: 'Stripe Billing: repetir los cobros, los recibos y el portal de los socios. Se descuenta aparte, un día después.', now: true },
  { what: 'Enviar el dinero al banco', price: '0 €', note: 'Los envíos normales no cuestan nada.', now: true },
  { what: 'Tarjeta en persona, con el móvil', price: '1,4 % + 0,20 €', note: 'Con tarjetas europeas: 0,10 € del cobro y 0,10 € por acercarla al teléfono. Se usó en un seminario.', now: false },
  { what: 'Otras tarjetas', price: 'hasta 3,15 % + 0,25 €', note: 'Tarjetas europeas prémium o de empresa, 2,8 %; del Reino Unido, 2,5 %; de otros países, 3,15 %, y un 2 % más si hay que cambiar de moneda.', now: false },
  { what: 'Domiciliación que no se puede cobrar', price: '3,50 €', note: 'Sin saldo, cuenta cerrada… La cuota sigue pendiente.', now: false },
  { what: 'Domiciliación que el socio devuelve', price: '15 €', note: 'Puede hacerlo en su banco durante 8 semanas, sin dar motivo. Conviene hablarlo antes.', now: false },
  { what: 'Cobro con tarjeta reclamado al banco', price: '20 €', note: 'No se recupera aunque nos den la razón, y responder a la reclamación puede costar otros 20 €.', now: false },
  { what: 'Devolver dinero a un socio', price: '0 €', note: 'Devolver no cuesta, pero la comisión del cobro original no se recupera.', now: false }
];
