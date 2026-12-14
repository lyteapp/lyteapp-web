// How much cash the sales say went into the register in a stretch of time: the base of the
// cash control (float + these sales = what the register should hold when it is counted).
// Pure, so the Caja API and its tests share it.
import type { PayLine } from './cxc'

/** What the cashier did with the cash left over after the sale */
export type ChangeKind = 'cash' | 'pago_movil' | 'tip' | 'other'
export const CHANGE_KINDS: { kind: ChangeKind; label: string; short: string }[] = [
  { kind: 'cash', label: 'Vuelto efectivo', short: 'vuelto en efectivo' },
  { kind: 'pago_movil', label: 'Vuelto Pago Móvil', short: 'vuelto por Pago Móvil' },
  { kind: 'tip', label: 'Propina', short: 'propina' },
  { kind: 'other', label: 'Otro vuelto (Zelle...)', short: 'otro vuelto' },
]

/** The cash an order was paid with: what the customer handed over, and what became of the excess. Dollars. */
export type CashHandling = {
  received: number
  /** the cash part of the payment when it was recorded */
  due: number
  change: { kind: ChangeKind; amount: number }[]
  by?: string | null
  at?: string | null
}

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
  cash_handling?: CashHandling | null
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
      const lines = paidLines(o)
      for (const l of lines) {
        let c = cents(l.amount)
        // the collected part is a line of its own method, but it came in when it was collected
        if (collected && key(l.method) === key(collected.method)) c = Math.max(0, c - collected.cents)
        add(l.method, c)
      }
      // the drawer holds what was handed over minus the change given in cash: more than the sale
      // when the change went by Pago Móvil or was left as a tip
      const h = o.cash_handling
      if (h) {
        const gave = h.change.reduce((a, x) => a + (x.kind === 'cash' ? cents(x.amount) : 0), 0)
        const extra = cents(h.received) - cents(h.due) - gave
        const bsOnly = lines.some(l => isCashBs(l.method)) && !lines.some(l => isCashUsd(l.method))
        add(bsOnly ? 'efectivo bs' : 'efectivo usd', extra)
      }
    }
    if (collected && collectedAt! >= from && collectedAt! < to) add(collected.method, collected.cents)
  }
  return { usd: usd / 100, bs: bs / 100 }
}

export type CashHandlingTotals = { received: number; changeCash: number; changePm: number; changeOther: number; tips: number }

/** What was handed over in cash and what became of the excess, over the orders placed in [from, to) (dollars) */
export function cashHandlingTotals(orders: { status: string; created_at: string; cash_handling?: CashHandling | null }[], from = -Infinity, to = Infinity): CashHandlingTotals {
  let received = 0, changeCash = 0, changePm = 0, changeOther = 0, tips = 0
  for (const o of orders) {
    const h = o.cash_handling
    if (!h || o.status === 'cancelled') continue
    const placed = Date.parse(o.created_at)
    if (placed < from || placed >= to) continue
    received += cents(h.received)
    for (const x of h.change) {
      const c = cents(x.amount)
      if (x.kind === 'cash') changeCash += c
      else if (x.kind === 'pago_movil') changePm += c
      else if (x.kind === 'tip') tips += c
      else changeOther += c
    }
  }
  return { received: received / 100, changeCash: changeCash / 100, changePm: changePm / 100, changeOther: changeOther / 100, tips: tips / 100 }
}

/** The excess of an order written out: "Recibió $20.00 · vuelto en efectivo $3.00 · propina $1.00" */
export function cashHandlingText(h: CashHandling): string {
  const parts = h.change.map(x => `${CHANGE_KINDS.find(k => k.kind === x.kind)?.short ?? 'otro'} $${Number(x.amount).toFixed(2)}`)
  return [`Recibió $${Number(h.received).toFixed(2)}`, ...parts].join(' · ')
}
