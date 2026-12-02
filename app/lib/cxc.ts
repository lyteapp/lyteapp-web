// Accounts receivable (CXC) in Caja: an order, or part of one, left to be paid
// later. Pure helpers shared by the Caja screens and the API.

export type PayLine = { method: string; amount: number }

export type CxcOrder = {
  total: number
  payment_method?: string | null
  payment_split?: PayLine[] | null
  /** amount owed on CXC (kept after it is collected, as history) */
  cxc_amount?: number | null
  cxc_collected_at?: string | null
}

export const CXC = 'CXC'

/** Still owed: marked CXC and not collected yet */
export function isOpenCxc(o: CxcOrder): boolean {
  return o.cxc_amount != null && Number(o.cxc_amount) > 0 && !o.cxc_collected_at
}

/** What is still owed on an order (0 when nothing is) */
export function owedAmount(o: CxcOrder): number {
  return isOpenCxc(o) ? Number(o.cxc_amount) : 0
}

const cents = (n: number) => Math.round(n * 100)

/** What an order counts as sold: its total, less what is still owed when `cxcInSales` is off */
export function soldAmount(o: CxcOrder, cxcInSales: boolean): number {
  return cxcInSales ? Number(o.total) : (cents(Number(o.total)) - cents(owedAmount(o))) / 100
}
/** Sales total of some orders and what is still owed on them. With `cxcInSales` off, what is
 *  owed is not counted as sold until it is collected. */
export function salesSummary(orders: CxcOrder[], cxcInSales: boolean) {
  let gross = 0
  let owed = 0
  for (const o of orders) { gross += cents(Number(o.total)); owed += cents(owedAmount(o)) }
  return { sold: (cxcInSales ? gross : gross - owed) / 100, owed: owed / 100, gross: gross / 100 }
}

/** The payment lines once the owed CXC is paid with `method` (the CXC part becomes that method) */
export function collectedLines(o: CxcOrder, method: string): PayLine[] {
  const current: PayLine[] = o.payment_split?.length
    ? o.payment_split.map(l => ({ method: l.method, amount: Number(l.amount) }))
    : [{ method: o.payment_method ?? CXC, amount: Number(o.total) }]
  return [...current.filter(l => l.method !== CXC), { method, amount: owedAmount(o) }]
}
