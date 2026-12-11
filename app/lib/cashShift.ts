// How much cash the sales say went into the register in a stretch of time: the base of the
// cash control (float + these sales = what the register should hold when it is counted).
// Pure, so the Caja API and its tests share it.
import type { PayLine } from './cxc'

export type CashOrder = {
  total: number
  status: string
  created_at: string
  payment_method: string | null
  payment_split: PayLine[] | null
  payment_verified_by: string | null
  cxc_amount: number | null
  cxc_collected_at: string | null
  cxc_collected_method: string | null
}

const key = (m?: string | null) => (m ?? '').toLowerCase().trim()
const cents = (n: number) => Math.round(n * 100)
const isCashUsd = (m?: string | null) => key(m) === 'efectivo usd' || key(m) === 'efectivo'
const isCashBs = (m?: string | null) => key(m) === 'efectivo bs'

/** What was recorded as paid, by method (an order whose payment was never recorded in Caja has none) */
function paidLines(o: CashOrder): PayLine[] {
  if (o.payment_split?.length) return o.payment_split.map(l => ({ method: l.method, amount: Number(l.amount) }))
  return o.payment_verified_by ? [{ method: o.payment_method ?? '', amount: Number(o.total) }] : []
}

/** Cash taken in [from, to): the cash an order was paid with when it was placed, and the cash that came
 *  in later when its account receivable (CXC) was collected. Amounts are in dollars, Bs cash as its
 *  dollar value (that is how Caja records it). Cancelled orders do not count. */
export function cashSales(orders: CashOrder[], from: number, to: number): { usd: number; bs: number } {
  let usd = 0
  let bs = 0
  const add = (method: string | null | undefined, c: number) => {
    if (isCashUsd(method)) usd += c
    else if (isCashBs(method)) bs += c
  }
  for (const o of orders) {
    if (o.status === 'cancelled') continue
    const placed = Date.parse(o.created_at)
    const collectedAt = o.cxc_collected_at ? Date.parse(o.cxc_collected_at) : null
    const collected = collectedAt !== null && o.cxc_amount != null
      ? { method: o.cxc_collected_method, cents: cents(Number(o.cxc_amount)) }
      : null
    if (placed >= from && placed < to) {
      for (const l of paidLines(o)) {
        let c = cents(l.amount)
        // the collected part is a line of its own method, but it came in when it was collected
        if (collected && key(l.method) === key(collected.method)) c = Math.max(0, c - collected.cents)
        add(l.method, c)
      }
    }
    if (collected && collectedAt! >= from && collectedAt! < to) add(collected.method, collected.cents)
  }
  return { usd: usd / 100, bs: bs / 100 }
}
