import { createClient } from '@supabase/supabase-js'
import { after } from 'next/server'
import { collectedLines } from '../../lib/cxc'
import { emailStoreToggle } from '../../lib/storeToggleEmail'
import { storeOpenState, type CloseSettings, type OperatingHours } from '../../lib/storeHours'
import { cashSales, cashHandlingTotals, CHANGE_KINDS, type CashOrder, type CashHandling, type ChangeKind } from '../../lib/cashShift'
import { feeForDelivery, matchZone, type FeeZone } from '../../lib/deliveryFees'

const supa = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { auth: { persistSession: false } }
)

type Cajera = { id: string; name: string; pin: string }

type StoreInfo = {
  id: string; name: string; cxcInSales: boolean
  /** taking orders right now, and why not; who closed it by hand and when */
  open: boolean; closedReason: 'manual' | 'schedule' | null; closedBy: string | null; closedAt: string | null
}

type VerifyResult =
  | { store: StoreInfo; cajera: Cajera | null; denied: false }
  | { store: null; cajera: null; denied: boolean }

async function verifyPin(storeId: string, pin: string): Promise<VerifyResult> {
  const { data: store } = await supa
    .from('stores')
    .select('id, name, checkout_settings, operating_hours')
    .eq('id', storeId)
    .maybeSingle()

  if (!store) return { store: null, cajera: null, denied: false }

  const cs = (store.checkout_settings as Record<string, unknown> | null) ?? {}
  const cajeras = (cs.cajeros as Cajera[] | undefined) ?? []
  // whether money still owed (CXC) counts in the sales total: on unless the store turned it off
  const cxcInSales = cs.cxcInSales !== false
  const state = storeOpenState(cs as CloseSettings, store.operating_hours as OperatingHours | null)
  const info: StoreInfo = {
    id: store.id, name: store.name, cxcInSales,
    open: state.open, closedReason: state.open ? null : state.reason,
    closedBy: typeof cs.storeClosedBy === 'string' ? cs.storeClosedBy : null,
    closedAt: typeof cs.storeClosedAt === 'string' ? cs.storeClosedAt : null,
  }

  // Multi-cashier mode: match by individual PIN
  if (cajeras.length > 0) {
    const matched = cajeras.find(c => c.pin === pin)
    if (!matched) return { store: null, cajera: null, denied: true }
    return { store: info, cajera: matched, denied: false }
  }

  // Legacy single-PIN mode
  const cajeroPIN = cs.cajeroPIN as string | undefined
  if (cajeroPIN && cajeroPIN.trim() !== '' && cajeroPIN !== pin) {
    return { store: null, cajera: null, denied: true }
  }

  return { store: info, cajera: null, denied: false }
}

async function hasCajaPin(storeId: string) {
  const { data: store } = await supa.from('stores').select('checkout_settings').eq('id', storeId).maybeSingle()
  const cs = (store?.checkout_settings as Record<string, unknown> | null) ?? {}
  const cajeras = (cs.cajeros as Cajera[] | undefined) ?? []
  return cajeras.some(c => !!c.pin) || !!(cs.cajeroPIN as string | undefined)?.trim()
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const storeId = searchParams.get('storeId')
  if (!storeId) return Response.json({ error: 'Missing storeId' }, { status: 400 })

  const pin = req.headers.get('x-cajero-pin') ?? ''
  const result = await verifyPin(storeId, pin)

  if (result.denied) return Response.json({ error: 'PIN incorrecto', requiresPin: true }, { status: 401 })
  if (!result.store) return Response.json({ error: 'Tienda no encontrada' }, { status: 404 })

  // One order's products with what the customer picked for each (opened on demand)
  const orderId = searchParams.get('orderId')
  if (orderId) {
    const { data: one } = await supa.from('orders').select('store_id, customer_notes, delivery_type').eq('id', orderId).maybeSingle()
    if (!one || one.store_id !== storeId) return Response.json({ error: 'Pedido no encontrado' }, { status: 404 })
    const { data: items } = await supa.from('order_items')
      .select('product_name, quantity, subtotal, selected_options').eq('order_id', orderId)
    return Response.json({ items: items ?? [], customer_notes: one.customer_notes, delivery_type: one.delivery_type })
  }

  const { data: orders } = await supa
    .from('orders')
    .select('id,customer_name,customer_phone,payment_method,payment_proof_url,payment_status,payment_verified_by,payment_split,payment_modified_by,payment_modified_at,payment_note,payment_note_by,payment_note_at,total,status,created_at,delivery_type,order_number,cash_call_at,from_kiosk,cash_handling,cxc_amount,cxc_by,cxc_at,cxc_collected_at,cxc_collected_by,cxc_collected_method')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false })
    .limit(500)

  // Accounts receivable (CXC): everything still owed, whatever its date, and what was
  // collected in the last 30 days
  const CXC_COLS = 'id,customer_name,customer_phone,payment_method,payment_split,total,status,created_at,order_number,payment_note,payment_note_by,cxc_amount,cxc_by,cxc_at,cxc_collected_at,cxc_collected_by,cxc_collected_method'
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  const [{ data: cxcOpen }, { data: cxcDone }] = await Promise.all([
    supa.from('orders').select(CXC_COLS).eq('store_id', storeId)
      .not('cxc_amount', 'is', null).is('cxc_collected_at', null).neq('status', 'cancelled')
      .order('cxc_at', { ascending: true }).limit(300),
    supa.from('orders').select(CXC_COLS).eq('store_id', storeId)
      .not('cxc_collected_at', 'is', null).gte('cxc_collected_at', since)
      .order('cxc_collected_at', { ascending: false }).limit(100),
  ])

  return Response.json({
    store: result.store,
    cajera: result.cajera,
    orders: orders ?? [],
    cxc: { open: cxcOpen ?? [], collected: cxcDone ?? [] },
    shift: await openShiftOf(storeId),
    ...(await deliveryContext(storeId)),
  })
}

// The deliveries of the last days (who took them, what they cost by their zone), the zones, and the delivery
// adjustments: the ones still unpaid whatever their date, and the recent ones
async function deliveryContext(storeId: string) {
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString()
  const [{ data: dels }, { data: zoneRows }, { data: adjs }] = await Promise.all([
    supa.from('deliveries')
      .select('id, order_id, driver_id, customer_lat, customer_lng, zone_id, driver_fee, driver:driver_id(name)')
      .eq('store_id', storeId).gte('created_at', since).order('created_at', { ascending: false }).limit(1000),
    supa.from('delivery_zones').select('id, name, fee, color, center_lat, center_lng, radius_m').eq('store_id', storeId),
    supa.from('delivery_adjustments')
      .select('id, order_id, driver_id, amount, paid_fee, real_zone, reason, created_by, created_at, sent_at, paid_at, paid_by, paid_method, driver:driver_id(name)')
      .eq('store_id', storeId).or(`paid_at.is.null,created_at.gte.${since}`).order('created_at', { ascending: false }).limit(500),
  ])
  const zones = (zoneRows ?? []) as FeeZone[]
  const deliveries = ((dels ?? []) as unknown as { id: string; order_id: string; driver_id: string | null; customer_lat: number | null; customer_lng: number | null; zone_id: string | null; driver_fee: number | null; driver: { name: string } | null }[]).map(d => {
    const zone = matchZone(d, zones)
    return { id: d.id, order_id: d.order_id, driver_id: d.driver_id, driver: d.driver?.name ?? null, zone: zone?.name ?? zones.find(z => z.id === d.zone_id)?.name ?? null, fee: feeForDelivery(d, zone, zones) }
  })
  return {
    deliveries,
    zones: zones.map(z => ({ id: z.id, name: z.name, fee: Number(z.fee) || 0 })),
    adjustments: (adjs ?? []).map(a => ({ ...a, driver_name: (a.driver as unknown as { name: string } | null)?.name ?? null, driver: undefined, amount: Number(a.amount), paid_fee: a.paid_fee == null ? null : Number(a.paid_fee) })),
  }
}

// ── Cash control: the float put in when the register opens, the cash counted when it closes ──

type Shift = { id: string; opened_at: string; opened_by: string | null; opening_float: number | null }

async function openShiftOf(storeId: string): Promise<Shift | null> {
  const { data } = await supa.from('cash_shifts').select('id, opened_at, opened_by, opening_float')
    .eq('store_id', storeId).is('closed_at', null).order('opened_at', { ascending: false }).limit(1).maybeSingle()
  return data ? { ...data, opening_float: data.opening_float == null ? null : Number(data.opening_float) } : null
}

/** An amount of money typed on the screen: a number from 0 up (undefined when none was sent) */
function moneyOf(raw: unknown): number | null | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? Math.round(n * 100) / 100 : null
}

async function startShift(storeId: string, who: string, openingFloat: number, at: string): Promise<boolean> {
  // one left open (closed by a screen that did not count) ends here
  await supa.from('cash_shifts').update({ closed_at: at }).eq('store_id', storeId).is('closed_at', null)
  const { error } = await supa.from('cash_shifts').insert({ store_id: storeId, opened_at: at, opened_by: who, opening_float: openingFloat })
  if (error) console.error('cash shift start failed', error)
  return !error
}

/** Ends the shift with what was counted, and works out what the register should hold: float + cash sales */
async function endShift(storeId: string, who: string, counted: number, at: string, storeSince: string | null): Promise<{ expected: number; difference: number } | null> {
  const open = await openShiftOf(storeId)
  let since: string
  if (open) since = open.opened_at
  else {
    const { data: last } = await supa.from('cash_shifts').select('closed_at').eq('store_id', storeId)
      .not('closed_at', 'is', null).order('closed_at', { ascending: false }).limit(1).maybeSingle()
    since = last?.closed_at ?? storeSince ?? new Date(Date.parse(at) - 86_400_000).toISOString()
  }
  const iso = new Date(since).toISOString()
  const { data: rows } = await supa.from('orders')
    .select('total,status,created_at,payment_method,payment_split,payment_verified_by,cash_handling,cxc_amount,cxc_collected_at,cxc_collected_method')
    .eq('store_id', storeId).or(`created_at.gte.${iso},cxc_collected_at.gte.${iso}`).limit(5000)
  const sales = cashSales((rows ?? []) as CashOrder[], Date.parse(since), Date.parse(at) + 1)
  // delivery adjustments the customers paid in cash during the shift
  const { data: adjPaid } = await supa.from('delivery_adjustments').select('amount, paid_method')
    .eq('store_id', storeId).gte('paid_at', iso).lte('paid_at', at).in('paid_method', ['Efectivo USD', 'Efectivo Bs'])
  for (const a of (adjPaid ?? []) as { amount: number; paid_method: string }[]) {
    if (a.paid_method === 'Efectivo Bs') sales.bs = Math.round((sales.bs + Number(a.amount)) * 100) / 100
    else sales.usd = Math.round((sales.usd + Number(a.amount)) * 100) / 100
  }
  const handled = cashHandlingTotals((rows ?? []) as CashOrder[], Date.parse(since), Date.parse(at) + 1)
  const float = open?.opening_float ?? 0
  const expected = Math.round((float + sales.usd + sales.bs) * 100) / 100
  const fields = {
    closed_at: at, closed_by: who, closing_cash: counted, expected_cash: expected, cash_usd: sales.usd, cash_bs: sales.bs,
    cash_received: handled.received, change_cash: handled.changeCash, change_pm: handled.changePm, change_other: handled.changeOther, tips: handled.tips,
  }
  const { error } = open
    ? await supa.from('cash_shifts').update(fields).eq('id', open.id)
    : await supa.from('cash_shifts').insert({ store_id: storeId, opened_at: since, opening_float: null, ...fields })
  if (error) { console.error('cash shift end failed', error); return null }
  return { expected, difference: Math.round((counted - expected) * 100) / 100 }
}

// The ways Caja can record a payment (the labels the Caja screens know).
// CXC = left to pay later (accounts receivable)
const PAY_METHODS = ['Efectivo USD', 'Efectivo Bs', 'Punto de Venta', 'Pago Móvil', 'Transferencia Bs', 'Zelle', 'Zinli', 'USDT', 'Binance Pay', 'CXC']

type PayLine = { method: string; amount: number }

function parseSplit(raw: unknown): PayLine[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > PAY_METHODS.length) return null
  const byMethod = new Map<string, number>()
  for (const l of raw) {
    const method = (l as PayLine | null)?.method
    const amount = Number((l as PayLine | null)?.amount)
    if (typeof method !== 'string' || !PAY_METHODS.includes(method)) return null
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return null
    byMethod.set(method, Math.round(((byMethod.get(method) ?? 0) + amount) * 100) / 100)
  }
  return [...byMethod.entries()].map(([method, amount]) => ({ method, amount }))
}

const CASH_METHODS = ['Efectivo USD', 'Efectivo Bs']
const CHANGE_KIND_IDS = CHANGE_KINDS.map(k => k.kind)

/** The cash handling sent with a payment: what was handed over for the cash parts and what was done
 *  with the excess. null = none sent (or no cash in the payment); a string is the error to show. */
function parseCash(raw: unknown, split: PayLine[]): Omit<CashHandling, 'by' | 'at'> | null | string {
  const due = Math.round(split.filter(l => CASH_METHODS.includes(l.method)).reduce((a, l) => a + l.amount * 100, 0)) / 100
  if (!raw || typeof raw !== 'object' || due <= 0) return null
  const { received: r, change: ch } = raw as { received?: unknown; change?: unknown }
  const received = Math.round(Number(r) * 100) / 100
  if (!Number.isFinite(received) || received < 0 || received > 10_000_000) return 'El efectivo recibido no es válido'
  if (received < due - 0.005) return `El cliente debe entregar al menos $${due.toFixed(2)} en efectivo`
  const byKind = new Map<ChangeKind, number>()
  for (const x of Array.isArray(ch) ? ch : []) {
    const kind = (x as { kind?: ChangeKind } | null)?.kind
    const amount = Number((x as { amount?: unknown } | null)?.amount)
    if (!kind || !CHANGE_KIND_IDS.includes(kind) || !Number.isFinite(amount) || amount <= 0) return 'El vuelto no es válido'
    byKind.set(kind, Math.round(((byKind.get(kind) ?? 0) + amount) * 100) / 100)
  }
  const change = [...byKind.entries()].map(([kind, amount]) => ({ kind, amount }))
  const excess = Math.round((received - due) * 100)
  if (Math.abs(change.reduce((a, x) => a + Math.round(x.amount * 100), 0) - excess) > 2) {
    return `Di qué se hizo con los $${(excess / 100).toFixed(2)} que sobran`
  }
  return { received, due, change }
}

// Record how an order was paid (one method or several) from Caja. The first
// time it is the cashier verifying the payment; changing one already
// recorded is marked as modified, with who did it.
async function setPayment(req: Request, body: Record<string, unknown>) {
  const { orderId, storeId, verifiedBy } = body as { orderId?: string; storeId?: string; verifiedBy?: string }
  if (!orderId || !storeId) return Response.json({ error: 'Missing fields' }, { status: 400 })
  const split = parseSplit(body.split)
  if (!split) return Response.json({ error: 'Pago inválido' }, { status: 400 })

  const pin = req.headers.get('x-cajero-pin') ?? ''
  const result = await verifyPin(storeId, pin)
  if (result.denied) return Response.json({ error: 'PIN incorrecto' }, { status: 401 })
  if (!result.store) return Response.json({ error: 'Tienda no encontrada' }, { status: 404 })

  const { data: order } = await supa.from('orders')
    .select('store_id, status, total, cash_call_at, delivery_type, payment_status, payment_verified_by, payment_split, cxc_amount, cxc_collected_at')
    .eq('id', orderId).maybeSingle()
  if (!order || order.store_id !== storeId) return Response.json({ error: 'Not found' }, { status: 404 })
  if (order.status === 'cancelled') return Response.json({ error: 'El pedido está cancelado' }, { status: 400 })

  const sum = Math.round(split.reduce((a, l) => a + l.amount, 0) * 100)
  if (Math.abs(sum - Math.round(Number(order.total) * 100)) > 1) {
    return Response.json({ error: `Las partes deben sumar $${Number(order.total).toFixed(2)}` }, { status: 400 })
  }

  const who = result.cajera?.name || verifiedBy || 'Caja'
  const wasRecorded = !!order.payment_verified_by || !!order.payment_split
  const cash = parseCash(body.cash, split)
  if (typeof cash === 'string') return Response.json({ error: cash }, { status: 400 })
  const update: Record<string, unknown> = {
    payment_method: split.length > 1 ? 'Mixto' : split[0].method,
    payment_split: split.length > 1 ? split : null,
    payment_status: 'approved',
    cash_handling: cash ? { ...cash, by: who, at: new Date().toISOString() } : null,
  }
  if (wasRecorded) {
    update.payment_modified_by = who
    update.payment_modified_at = new Date().toISOString()
  } else {
    update.payment_verified_by = who
    // a counter / kiosk payment is confirmed the moment it is collected
    if (order.cash_call_at && order.delivery_type !== 'delivery' && order.status === 'pending') update.status = 'confirmed'
  }

  // Accounts receivable: the CXC part is what is still owed, and the cashier who set it is kept.
  // The same amount saved again by someone else keeps the original name and date.
  const cxcLine = split.find(l => l.method === 'CXC')
  const openBefore = order.cxc_amount != null && !order.cxc_collected_at
  if (cxcLine) {
    if (!(openBefore && Math.round(Number(order.cxc_amount) * 100) === Math.round(cxcLine.amount * 100))) {
      Object.assign(update, {
        cxc_amount: cxcLine.amount, cxc_by: who, cxc_at: new Date().toISOString(),
        cxc_collected_at: null, cxc_collected_by: null, cxc_collected_method: null,
      })
    }
  } else if (openBefore) {
    // taken off CXC before anything was collected
    Object.assign(update, { cxc_amount: null, cxc_by: null, cxc_at: null })
  }

  const { error } = await supa.from('orders').update(update).eq('id', orderId)
  if (error) return Response.json({ error: 'No se pudo guardar el pago' }, { status: 500 })
  return Response.json({ ok: true, by: who, modified: wasRecorded, update })
}

// Money owed (CXC) is collected: its part of the payment becomes the method it was paid with,
// and who collected it, when and how stay on the order
async function collectCxc(req: Request, body: Record<string, unknown>) {
  const { orderId, storeId, verifiedBy, method } = body as { orderId?: string; storeId?: string; verifiedBy?: string; method?: string }
  if (!orderId || !storeId || typeof method !== 'string' || method === 'CXC' || !PAY_METHODS.includes(method)) {
    return Response.json({ error: 'Missing fields' }, { status: 400 })
  }

  const pin = req.headers.get('x-cajero-pin') ?? ''
  const result = await verifyPin(storeId, pin)
  if (result.denied) return Response.json({ error: 'PIN incorrecto' }, { status: 401 })
  if (!result.store) return Response.json({ error: 'Tienda no encontrada' }, { status: 404 })

  const { data: order } = await supa.from('orders')
    .select('store_id, status, total, payment_method, payment_split, cxc_amount, cxc_collected_at')
    .eq('id', orderId).maybeSingle()
  if (!order || order.store_id !== storeId) return Response.json({ error: 'Not found' }, { status: 404 })
  if (order.status === 'cancelled') return Response.json({ error: 'El pedido está cancelado' }, { status: 400 })
  if (order.cxc_amount == null || order.cxc_collected_at) {
    return Response.json({ error: 'Esta cuenta por cobrar ya no está pendiente' }, { status: 409 })
  }

  const merged = parseSplit(collectedLines(order, method))
  if (!merged) return Response.json({ error: 'No se pudo registrar el cobro' }, { status: 400 })

  const who = result.cajera?.name || verifiedBy || 'Caja'
  const update = {
    payment_method: merged.length > 1 ? 'Mixto' : merged[0].method,
    payment_split: merged.length > 1 ? merged : null,
    cxc_collected_at: new Date().toISOString(),
    cxc_collected_by: who,
    cxc_collected_method: method,
  }
  // only if nobody collected it in the meantime
  const { data: done, error } = await supa.from('orders').update(update).eq('id', orderId).is('cxc_collected_at', null).select('id')
  if (error) return Response.json({ error: 'No se pudo registrar el cobro' }, { status: 500 })
  if (!done?.length) return Response.json({ error: 'Esta cuenta por cobrar ya no está pendiente' }, { status: 409 })
  return Response.json({ ok: true, by: who, update })
}

// The cashier's code typed for a change of the register (not the PIN the tablet logged in with, which
// can be out of date after the owner changes cashiers): it also says whose name goes on the change.
// A store with no cashier codes has none to ask.
async function authorizeCashier(req: Request, storeId: string, code: unknown): Promise<{ actor: Cajera | null } | { error: Response }> {
  const pin = req.headers.get('x-cajero-pin') ?? ''
  let result: VerifyResult
  if (await hasCajaPin(storeId)) {
    const typed = typeof code === 'string' ? code.trim() : ''
    result = typed ? await verifyPin(storeId, typed) : { store: null, cajera: null, denied: true }
    if (result.denied) return { error: Response.json({ error: 'Código incorrecto' }, { status: 403 }) }
  } else {
    result = await verifyPin(storeId, pin)
    if (result.denied) return { error: Response.json({ error: 'PIN incorrecto' }, { status: 401 }) }
  }
  if (!result.store) return { error: Response.json({ error: 'Tienda no encontrada' }, { status: 404 }) }
  return { actor: result.cajera }
}

// The float of a register already open (a store that was never closed has none yet)
async function startCashFloat(req: Request, body: Record<string, unknown>) {
  const { storeId, code, verifiedBy } = body as { storeId?: string; code?: unknown; verifiedBy?: string }
  const amount = moneyOf(body.cash)
  if (!storeId || typeof amount !== 'number') return Response.json({ error: 'Escribe el fondo de caja' }, { status: 400 })
  const auth = await authorizeCashier(req, storeId, code)
  if ('error' in auth) return auth.error
  if (await openShiftOf(storeId)) return Response.json({ error: 'Ya hay un fondo de caja registrado' }, { status: 409 })
  const who = auth.actor?.name || verifiedBy || 'Caja'
  if (!(await startShift(storeId, who, amount, new Date().toISOString()))) return Response.json({ error: 'No se pudo guardar el fondo' }, { status: 500 })
  return Response.json({ ok: true })
}

// Close or open the store by hand (e.g. when the register is closed for the day): while
// closed, no new orders are taken. It takes a cashier's code, and whoever's code it is
// stays with the setting (name and time) and is told to the owner. Opening takes the cash
// float of the day, closing the cash counted in the register (float included).
async function setStoreClosed(req: Request, body: Record<string, unknown>) {
  const { storeId, closed, code, verifiedBy } = body as { storeId?: string; closed?: unknown; code?: unknown; verifiedBy?: string }
  if (!storeId || typeof closed !== 'boolean') return Response.json({ error: 'Missing fields' }, { status: 400 })
  const cash = moneyOf(body.cash)
  if (cash === null) return Response.json({ error: 'El monto de efectivo no es válido' }, { status: 400 })

  const auth = await authorizeCashier(req, storeId, code)
  if ('error' in auth) return auth.error
  const actor = auth.actor

  // read again right before writing so a setting changed meanwhile in the dashboard is kept
  const { data: row } = await supa.from('stores').select('checkout_settings').eq('id', storeId).maybeSingle()
  const cs = (row?.checkout_settings as Record<string, unknown> | null) ?? {}
  const who = actor?.name || verifiedBy || 'Caja'
  const at = new Date().toISOString()
  // already in that state: nothing changes, nobody is told again, the first name stays
  if (!!cs.storeClosed === closed) return Response.json({ ok: true, closed, by: (cs.storeClosedBy as string | undefined) ?? who, at: (cs.storeClosedAt as string | undefined) ?? at })
  // the cash first: if it can't be kept, the store stays as it is and the cashier tries again
  let cashLine = ''
  if (typeof cash === 'number') {
    if (closed) {
      const storeSince = !cs.storeClosed && typeof cs.storeClosedAt === 'string' ? cs.storeClosedAt : null
      const ended = await endShift(storeId, who, cash, at, storeSince)
      if (!ended) return Response.json({ error: 'No se pudo guardar el efectivo' }, { status: 500 })
      const sign = ended.difference > 0 ? '+' : ended.difference < 0 ? '−' : ''
      cashLine = ` · Efectivo contado $${cash.toFixed(2)} (esperado $${ended.expected.toFixed(2)}, diferencia ${sign}$${Math.abs(ended.difference).toFixed(2)})`
    } else if (!(await startShift(storeId, who, cash, at))) {
      return Response.json({ error: 'No se pudo guardar el fondo de caja' }, { status: 500 })
    } else {
      cashLine = ` · Fondo de caja $${cash.toFixed(2)}`
    }
  }
  const { error } = await supa.from('stores')
    .update({ checkout_settings: { ...cs, storeClosed: closed, storeClosedBy: who, storeClosedAt: at } })
    .eq('id', storeId)
  if (error) return Response.json({ error: 'No se pudo guardar' }, { status: 500 })

  // the owner's devices: "Tienda cerrada por María"
  const origin = new URL(req.url).origin
  const text = `${closed ? 'Tienda cerrada' : 'Tienda abierta'} por ${who}${cashLine}`
  after(async () => {
    const push = fetch(new URL('/api/push-owner', origin), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId, title: closed ? 'Tienda cerrada' : 'Tienda abierta', body: text, url: '/dashboard/caja' }),
    }).catch(err => console.error('push-owner notify failed', err))
    await Promise.all([push, emailStoreToggle({ storeId, closed, who, at })])
  })
  return Response.json({ ok: true, closed, by: who, at })
}

// A note on an order's payment, left by the cashier (an empty note removes it)
async function setNote(req: Request, body: Record<string, unknown>) {
  const { orderId, storeId, verifiedBy } = body as { orderId?: string; storeId?: string; verifiedBy?: string }
  if (!orderId || !storeId || typeof body.note !== 'string') return Response.json({ error: 'Missing fields' }, { status: 400 })
  const note = body.note.trim()
  if (note.length > 300) return Response.json({ error: 'La nota es muy larga (máximo 300 caracteres)' }, { status: 400 })

  const pin = req.headers.get('x-cajero-pin') ?? ''
  const result = await verifyPin(storeId, pin)
  if (result.denied) return Response.json({ error: 'PIN incorrecto' }, { status: 401 })
  if (!result.store) return Response.json({ error: 'Tienda no encontrada' }, { status: 404 })

  const { data: order } = await supa.from('orders').select('store_id').eq('id', orderId).maybeSingle()
  if (!order || order.store_id !== storeId) return Response.json({ error: 'Not found' }, { status: 404 })

  const who = result.cajera?.name || verifiedBy || 'Caja'
  const update = note
    ? { payment_note: note, payment_note_by: who, payment_note_at: new Date().toISOString() }
    : { payment_note: null, payment_note_by: null, payment_note_at: null }
  const { error } = await supa.from('orders').update(update).eq('id', orderId)
  if (error) return Response.json({ error: 'No se pudo guardar la nota' }, { status: 500 })
  return Response.json({ ok: true, update })
}

// ── Delivery adjustment: the customer's pin was in the wrong spot and the delivery cost more than they
// paid. The difference is charged from Caja and credited in full to the driver who took the delivery. ──
async function createAdjustment(req: Request, body: Record<string, unknown>) {
  const { orderId, storeId, verifiedBy } = body as { orderId?: string; storeId?: string; verifiedBy?: string }
  const amount = moneyOf(body.amount)
  if (!orderId || !storeId) return Response.json({ error: 'Missing fields' }, { status: 400 })
  if (typeof amount !== 'number' || amount <= 0 || amount > 10_000) return Response.json({ error: 'Escribe la diferencia a cobrar' }, { status: 400 })
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '') || null

  const pin = req.headers.get('x-cajero-pin') ?? ''
  const result = await verifyPin(storeId, pin)
  if (result.denied) return Response.json({ error: 'PIN incorrecto' }, { status: 401 })
  if (!result.store) return Response.json({ error: 'Tienda no encontrada' }, { status: 404 })

  const { data: order } = await supa.from('orders').select('store_id, status').eq('id', orderId).maybeSingle()
  if (!order || order.store_id !== storeId) return Response.json({ error: 'Not found' }, { status: 404 })
  if (order.status === 'cancelled') return Response.json({ error: 'El pedido está cancelado' }, { status: 400 })

  const { data: del } = await supa.from('deliveries')
    .select('id, driver_id, customer_lat, customer_lng, zone_id, driver_fee')
    .eq('order_id', orderId).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!del) return Response.json({ error: 'Este pedido no tiene delivery' }, { status: 400 })
  if (!del.driver_id) return Response.json({ error: 'Asigna primero el despachador del delivery: el ajuste se le suma a él' }, { status: 400 })

  const { data: zoneRows } = await supa.from('delivery_zones').select('id, name, fee, color, center_lat, center_lng, radius_m').eq('store_id', storeId)
  const zones = (zoneRows ?? []) as FeeZone[]
  const paidFee = feeForDelivery(del, matchZone(del, zones), zones)

  const who = result.cajera?.name || verifiedBy || 'Caja'
  const { data: row, error } = await supa.from('delivery_adjustments').insert({
    store_id: storeId, order_id: orderId, delivery_id: del.id, driver_id: del.driver_id,
    amount, paid_fee: paidFee, real_zone: text(body.realZone, 80), reason: text(body.reason, 200), created_by: who,
  }).select('id, order_id, driver_id, amount, paid_fee, real_zone, reason, created_by, created_at, sent_at, paid_at, paid_by, paid_method, driver:driver_id(name)').single()
  if (error || !row) { console.error('delivery adjustment failed', error); return Response.json({ error: 'No se pudo guardar el ajuste' }, { status: 500 }) }
  return Response.json({ ok: true, adjustment: { ...row, driver_name: (row.driver as unknown as { name: string } | null)?.name ?? null, driver: undefined, amount: Number(row.amount), paid_fee: row.paid_fee == null ? null : Number(row.paid_fee) } })
}

// The next step of an adjustment: its message went out, the customer paid it, or it was a mistake (only
// while the driver's daily close has not taken it)
async function adjustmentStep(req: Request, body: Record<string, unknown>, step: 'sent' | 'paid' | 'cancel') {
  const { adjustmentId, storeId, verifiedBy, method } = body as { adjustmentId?: string; storeId?: string; verifiedBy?: string; method?: string }
  if (!adjustmentId || !storeId) return Response.json({ error: 'Missing fields' }, { status: 400 })
  if (step === 'paid' && (typeof method !== 'string' || method === 'CXC' || !PAY_METHODS.includes(method))) return Response.json({ error: 'Elige cómo pagó' }, { status: 400 })

  const pin = req.headers.get('x-cajero-pin') ?? ''
  const result = await verifyPin(storeId, pin)
  if (result.denied) return Response.json({ error: 'PIN incorrecto' }, { status: 401 })
  if (!result.store) return Response.json({ error: 'Tienda no encontrada' }, { status: 404 })

  const { data: adj } = await supa.from('delivery_adjustments').select('id, store_id, paid_at, sent_at, closed_on').eq('id', adjustmentId).maybeSingle()
  if (!adj || adj.store_id !== storeId) return Response.json({ error: 'Not found' }, { status: 404 })
  const who = result.cajera?.name || verifiedBy || 'Caja'
  const now = new Date().toISOString()

  if (step === 'cancel') {
    if (adj.paid_at) return Response.json({ error: 'Ya está cobrado: no se puede quitar' }, { status: 409 })
    if (adj.closed_on) return Response.json({ error: 'Ya se cerró el día del despachador: no se puede quitar' }, { status: 409 })
    const { error } = await supa.from('delivery_adjustments').delete().eq('id', adjustmentId)
    if (error) return Response.json({ error: 'No se pudo quitar el ajuste' }, { status: 500 })
    return Response.json({ ok: true })
  }
  const update = step === 'sent'
    ? { sent_at: adj.sent_at ?? now }
    : { paid_at: adj.paid_at ?? now, paid_by: who, paid_method: method }
  if (step === 'paid' && adj.paid_at) return Response.json({ error: 'Ya estaba cobrado' }, { status: 409 })
  const { error } = await supa.from('delivery_adjustments').update(update).eq('id', adjustmentId)
  if (error) return Response.json({ error: 'No se pudo guardar' }, { status: 500 })
  return Response.json({ ok: true, update })
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  if (!body) return Response.json({ error: 'Invalid body' }, { status: 400 })
  if (body.action === 'delivery_adjust') return createAdjustment(req, body)
  if (body.action === 'delivery_adjust_sent') return adjustmentStep(req, body, 'sent')
  if (body.action === 'delivery_adjust_paid') return adjustmentStep(req, body, 'paid')
  if (body.action === 'delivery_adjust_cancel') return adjustmentStep(req, body, 'cancel')
  if (body.action === 'set_payment') return setPayment(req, body)
  if (body.action === 'cxc_collect') return collectCxc(req, body)
  if (body.action === 'set_store_closed') return setStoreClosed(req, body)
  if (body.action === 'cash_start') return startCashFloat(req, body)
  if (body.action === 'set_note') return setNote(req, body)

  const { orderId, status, storeId, verifiedBy, source } = body
  if (!orderId || !status || !storeId) return Response.json({ error: 'Missing fields' }, { status: 400 })
  // the kitchen display can mark a counter payment collected too (when Caja
  // falls behind), always with a cashier's own PIN
  const fromKitchen = source === 'kitchen'
  if (!['approved', 'rejected', 'pending'].includes(status)) return Response.json({ error: 'Invalid status' }, { status: 400 })

  const pin = req.headers.get('x-cajero-pin') ?? ''
  if (fromKitchen) {
    if (!/^\d{1,12}$/.test(pin)) return Response.json({ error: 'PIN incorrecto' }, { status: 401 })
    // a store with no cashier PIN at all would let any code through: not here
    if (!(await hasCajaPin(storeId))) return Response.json({ error: 'La tienda no tiene PIN de caja. Configúralo en el dashboard.' }, { status: 403 })
  }
  const result = await verifyPin(storeId, pin)
  if (result.denied) return Response.json({ error: 'PIN incorrecto' }, { status: 401 })
  if (!result.store) return Response.json({ error: 'Tienda no encontrada' }, { status: 404 })

  const { data: order } = await supa.from('orders').select('store_id, status, cash_call_at, delivery_type, payment_status').eq('id', orderId).maybeSingle()
  if (!order || order.store_id !== storeId) return Response.json({ error: 'Not found' }, { status: 404 })
  if (fromKitchen && (status !== 'approved' || !order.cash_call_at)) return Response.json({ error: 'Desde cocina solo se marcan cobros de caja' }, { status: 400 })

  const update: Record<string, unknown> = { payment_status: status }
  if (status === 'approved') {
    // (the cashier is whoever's PIN it was)
    const who = result.cajera?.name || verifiedBy || 'Caja'
    if (fromKitchen) update.payment_verified_by = `${who} · desde cocina`
    else if (verifiedBy) update.payment_verified_by = verifiedBy
  }
  // An order waiting to be paid at the counter / kiosk (cash, point of sale,
  // not delivery) is confirmed the moment its payment is collected
  if (status === 'approved' && order.cash_call_at && order.delivery_type !== 'delivery' && order.status === 'pending') {
    update.status = 'confirmed'
  }

  await supa.from('orders').update(update).eq('id', orderId)
  return Response.json({ ok: true, by: result.cajera?.name ?? null })
}
