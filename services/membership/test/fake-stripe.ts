// Stripe, stood in for by a list of invented subscriptions: enough of it to read them, to change their
// metadata, to mark an invoice paid, and to be asked afterwards what it was told.
import type Stripe from 'stripe';
const list = <T,>(data: T[]) => Object.assign(Promise.resolve({ data }), { async *[Symbol.asyncIterator]() { yield* data; } });

// Enough of Stripe to read, to change metadata and to be asked what it was told.
export function fakeStripe(subs: Stripe.Subscription[], NOW: number) {
  const by = new Map(subs.map((s) => [s.id, structuredClone(s)]));
  const invoices = [...by.values()].flatMap((s) => (s.latest_invoice && typeof s.latest_invoice === 'object'
    ? [{ created: NOW / 1000, lines: { data: [] }, amount_remaining: s.latest_invoice.status === 'open' ? s.latest_invoice.amount_due : 0, amount_paid: s.latest_invoice.status === 'paid' ? s.latest_invoice.amount_due : 0, ...(s.latest_invoice as object), id: `in_${s.id.slice(4)}`, metadata: {}, customer: s.customer, parent: { subscription_details: { subscription: s.id } } } as unknown as Stripe.Invoice] : []));
  const told: string[] = [];
  // Pending invoice items: what the next invoice will carry on top of the fee.
  const waiting: Stripe.InvoiceItem[] = [], keys = new Set<string>();
  const st = {
    subscriptions: {
      list: () => list([...by.values()]),
      retrieve: async (id: string) => { const s = by.get(id); if (!s) throw new Error('none'); return structuredClone(s); },
      update: async (id: string, p: { metadata?: Record<string, string>; cancel_at_period_end?: boolean }) => {
        told.push(`update ${id}`); const s = by.get(id)!;
        // as Stripe does: an empty value takes the key away
        for (const [k, v] of Object.entries(p.metadata ?? {})) { if (v === '') delete s.metadata[k]; else s.metadata[k] = v; }
        if (p.cancel_at_period_end != null) s.cancel_at_period_end = p.cancel_at_period_end;
        return s;
      },
      cancel: async (id: string) => { told.push(`cancel ${id}`); const s = by.get(id)!; Object.assign(s, { status: 'canceled', ended_at: Math.floor(NOW / 1000) }); return s; }
    },
    customers: { update: async (id: string, p: Stripe.CustomerUpdateParams) => { told.push(`customer ${id} ${JSON.stringify(p)}`); return { id }; } },
    invoices: {
      list: (q: { subscription?: string; status?: string; created?: { gte?: number } }) => list(invoices.filter((i) => (!q.subscription || i.id === `in_${q.subscription.slice(4)}`) && (!q.status || i.status === q.status) && (!q.created?.gte || (i.created ?? 0) >= q.created.gte))),
      update: async (id: string, p: { metadata: Record<string, string> }) => { const i = invoices.find((x) => x.id === id)!; i.metadata = { ...i.metadata, ...p.metadata }; return i; },
      pay: async (id: string) => { told.push(`pay ${id}`); const i = invoices.find((x) => x.id === id)!; Object.assign(i, { status: 'paid', amount_paid: i.amount_remaining, amount_remaining: 0, status_transitions: { paid_at: NOW / 1000 } }); return i; }
    },
    creditNotes: { list: () => list([]) },
    invoiceItems: {
      list: (q: { customer: string }) => list(waiting.filter((i) => i.customer === q.customer)),
      create: async (p: Stripe.InvoiceItemCreateParams, o: { idempotencyKey: string }) => {
        if (keys.has(o.idempotencyKey)) throw new Error('the same key twice'); keys.add(o.idempotencyKey);
        const i = { id: `ii_${keys.size}`, ...p } as unknown as Stripe.InvoiceItem; waiting.push(i); told.push(`item ${p.amount} ${p.description}`); return i;
      },
      del: async (id: string) => { waiting.splice(waiting.findIndex((i) => i.id === id), 1); told.push(`unitem ${id}`); return { id }; }
    },
    invoicePayments: { list: () => list([]) },
    charges: { list: () => list([]) }
  };
  return { st: st as unknown as Stripe, told, by, waiting };
}
