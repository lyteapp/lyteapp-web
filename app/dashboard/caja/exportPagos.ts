import { supabase } from '../../lib/supabase'
import { downloadXlsx, type Cell, type Sheet } from '../../lib/xlsx'
import { getCurrencyInfo } from './payMethods'

type Row = {
  id: string; order_number: number | null; created_at: string
  customer_name: string | null; customer_phone: string | null
  status: string; delivery_type: string | null
  payment_method: string | null; payment_status: string | null; payment_verified_by: string | null
  payment_split: { method: string; amount: number }[] | null
  payment_modified_by: string | null; payment_modified_at: string | null
  payment_note: string | null; payment_note_by: string | null; payment_proof_url: string | null
  total: number
  cxc_amount: number | null; cxc_by: string | null; cxc_at: string | null
  cxc_collected_at: string | null; cxc_collected_by: string | null; cxc_collected_method: string | null
}

const COLUMNS = 'id,order_number,created_at,customer_name,customer_phone,status,delivery_type,payment_method,payment_status,payment_verified_by,payment_split,payment_modified_by,payment_modified_at,payment_note,payment_note_by,payment_proof_url,total,cxc_amount,cxc_by,cxc_at,cxc_collected_at,cxc_collected_by,cxc_collected_method'

const ORDER_STATUS: Record<string, string> = {
  pending: 'Pendiente', confirmed: 'Confirmado', processing: 'En cocina', preparing: 'En cocina',
  ready: 'Listo', picked_up: 'En camino', delivered: 'Entregado', completed: 'Completado',
}
const DELIVERY: Record<string, string> = { delivery: 'Domicilio', pickup: 'Retiro en tienda', national: 'Envío nacional' }
const PAYMENT_STATUS: Record<string, string> = { approved: 'Verificado', rejected: 'Rechazado', pending: 'Pendiente' }

const money = (n: number) => Math.round(Number(n) * 100) / 100
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const date = (iso: string | null) => (iso ? new Date(iso) : null)

// Every order of the period (the API gives at most 1000 rows a request: read them all)
async function fetchPeriod(storeId: string, from: Date, to: Date): Promise<Row[]> {
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999)
  const rows: Row[] = []
  for (let a = 0; ; a += 1000) {
    const { data, error } = await supabase.from('orders').select(COLUMNS)
      .eq('store_id', storeId).neq('status', 'cancelled')
      .gte('created_at', start.toISOString()).lte('created_at', end.toISOString())
      .order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(a, a + 999)
    if (error) throw new Error('No se pudieron leer los pedidos')
    rows.push(...((data ?? []) as Row[]))
    if (!data || data.length < 1000) break
  }
  return rows
}

// The payment data of Caja for a period, as an Excel file: one row per order, one per payment part, and a summary.
export async function exportCajaPagos({ storeId, storeName, from, to, cxcInSales, bcvRate }: {
  storeId: string; storeName: string; from: Date; to: Date; cxcInSales: boolean; bcvRate: number
}): Promise<number> {
  const orders = await fetchPeriod(storeId, from, to)

  const parts = (o: Row) => (o.payment_split?.length ? o.payment_split : [{ method: o.payment_method ?? '', amount: Number(o.total) }])

  const pagos: Cell[][] = [[
    'Fecha', '# Pedido', 'Cliente', 'Teléfono', 'Tipo de entrega', 'Estado del pedido',
    'Método de pago', 'Detalle del pago', 'Total (USD)', 'Estado del pago', 'Verificado por',
    'Pago modificado por', 'Modificado el', 'Nota del pago', 'Nota por', 'Comprobante',
    'CXC por cobrar (USD)', 'CXC puesta por', 'CXC puesta el', 'CXC cobrada por', 'CXC cobrada el', 'CXC cobrada con',
  ]]
  const detalle: Cell[][] = [['Fecha', '# Pedido', 'Cliente', 'Método', 'Moneda', 'Monto (USD)', `Monto Bs (tasa actual${bcvRate > 0 ? ` ${bcvRate.toFixed(2)}` : ''})`]]
  const byMethod = new Map<string, { currency: string; total: number; n: number }>()
  let sold = 0, owed = 0

  for (const o of orders) {
    const total = money(o.total)
    const open = o.cxc_amount != null && Number(o.cxc_amount) > 0 && !o.cxc_collected_at ? money(o.cxc_amount) : 0
    sold += cxcInSales ? total : total - open
    owed += open
    const lines = parts(o)
    pagos.push([
      date(o.created_at), o.order_number, o.customer_name, o.customer_phone,
      DELIVERY[o.delivery_type ?? ''] ?? o.delivery_type ?? '', ORDER_STATUS[o.status] ?? o.status,
      o.payment_method ?? '',
      lines.map(p => `${getCurrencyInfo(p.method || null).label} $${money(p.amount).toFixed(2)}`).join(' + '),
      total, PAYMENT_STATUS[o.payment_status ?? 'pending'] ?? o.payment_status ?? '', o.payment_verified_by,
      o.payment_modified_by, date(o.payment_modified_at), o.payment_note, o.payment_note_by, o.payment_proof_url,
      open || null, o.cxc_by, date(o.cxc_at), o.cxc_collected_by, date(o.cxc_collected_at), o.cxc_collected_method,
    ])
    for (const p of lines) {
      const info = getCurrencyInfo(p.method || null)
      const amount = money(p.amount)
      detalle.push([date(o.created_at), o.order_number, o.customer_name, info.label, info.currency, amount, info.currency === 'VES' && bcvRate > 0 ? money(amount * bcvRate) : null])
      const cur = byMethod.get(info.label) ?? { currency: info.currency, total: 0, n: 0 }
      cur.total += amount; cur.n++
      byMethod.set(info.label, cur)
    }
  }

  const resumen: Cell[][] = [
    ['Concepto', 'Valor'],
    ['Tienda', storeName],
    ['Período', day(from) === day(to) ? day(from) : `${day(from)} a ${day(to)}`],
    ['Pedidos', { n: orders.length, f: 'int' }],
    ['Total vendido (USD)', { n: money(sold), f: 'money' }],
    ['Por cobrar en el período (USD)', { n: money(owed), f: 'money' }],
    ['La CXC cuenta en ventas', cxcInSales ? 'Sí' : 'No'],
    ...(bcvRate > 0 ? [['Tasa BCV usada para Bs', { n: money(bcvRate), f: 'money' }] as Cell[]] : []),
    [],
    ...[...byMethod.entries()].sort((a, b) => b[1].total - a[1].total)
      .map(([label, m]) => [`${label} (${m.currency}) · ${m.n} pago${m.n === 1 ? '' : 's'}`, { n: money(m.total), f: 'money' }] as Cell[]),
  ]

  const sheets: Sheet[] = [
    { name: 'Pagos', rows: pagos, filter: true,
      widths: [17, 9, 24, 15, 16, 16, 18, 34, 12, 14, 18, 18, 17, 28, 14, 30, 14, 16, 17, 16, 17, 16],
      formats: { 1: 'int', 8: 'money', 16: 'money' } },
    { name: 'Detalle por método', rows: detalle, filter: true,
      widths: [17, 9, 24, 18, 9, 13, 24], formats: { 1: 'int', 5: 'money', 6: 'money' } },
    { name: 'Resumen', rows: resumen, widths: [44, 22] },
  ]
  downloadXlsx(`pagos-caja_${day(from)}${day(from) === day(to) ? '' : `_a_${day(to)}`}.xlsx`, sheets)
  return orders.length
}
