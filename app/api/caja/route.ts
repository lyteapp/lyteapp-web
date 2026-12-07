import { createClient } from '@supabase/supabase-js'
import { after } from 'next/server'
import { collectedLines } from '../../lib/cxc'
import { emailStoreToggle } from '../../lib/storeToggleEmail'
import { storeOpenState, type CloseSettings, type OperatingHours } from '../../lib/storeHours'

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
    .select('id,customer_name,customer_phone,payment_method,payment_proof_url,payment_status,payment_verified_by,payment_split,payment_modified_by,payment_modified_at,payment_note,payment_note_by,payment_note_at,total,status,created_at,delivery_type,order_number,cash_call_at,from_kiosk,cxc_amount,cxc_by,cxc_at,cxc_collected_at,cxc_collected_by,cxc_collected_method')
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
  })
}

// The ways Caja can record a payment (the labels the Caja screens know).
// CXC = left to pay later (accounts receivable)
const PAY_METHODS = ['Efectivo USD', 'Efectivo Bs', 'Punto de Venta', 'Pago Móvil', 'Transferencia Bs', 'Zelle', 'USDT', 'Binance Pay', 'CXC']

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
  const update: Record<string, unknown> = {
    payment_method: split.length > 1 ? 'Mixto' : split[0].method,
    payment_split: split.length > 1 ? split : null,
    payment_status: 'approved',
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

// Close or open the store by hand (e.g. when the register is closed for the day): while
// closed, no new orders are taken. It takes a cashier's code, and whoever's code it is
// stays with the setting (name and time) and is told to the owner.
async function setStoreClosed(req: Request, body: Record<string, unknown>) {
  const { storeId, closed, code, verifiedBy } = body as { storeId?: string; closed?: unknown; code?: unknown; verifiedBy?: string }
  if (!storeId || typeof closed !== 'boolean') return Response.json({ error: 'Missing fields' }, { status: 400 })

  // The code typed here is what counts, not the PIN the tablet logged in with (which can be
  // out of date after the owner changes cashiers): it also says whose name goes on the change.
  // A store with no cashier codes has none to ask.
  const pin = req.headers.get('x-cajero-pin') ?? ''
  let result: VerifyResult
  if (await hasCajaPin(storeId)) {
    const typed = typeof code === 'string' ? code.trim() : ''
    result = typed ? await verifyPin(storeId, typed) : { store: null, cajera: null, denied: true }
    if (result.denied) return Response.json({ error: 'Código incorrecto' }, { status: 403 })
  } else {
    result = await verifyPin(storeId, pin)
    if (result.denied) return Response.json({ error: 'PIN incorrecto' }, { status: 401 })
  }
  if (!result.store) return Response.json({ error: 'Tienda no encontrada' }, { status: 404 })
  const actor = result.cajera

  // read again right before writing so a setting changed meanwhile in the dashboard is kept
  const { data: row } = await supa.from('stores').select('checkout_settings').eq('id', storeId).maybeSingle()
  const cs = (row?.checkout_settings as Record<string, unknown> | null) ?? {}
  const who = actor?.name || verifiedBy || 'Caja'
  const at = new Date().toISOString()
  // already in that state: nothing changes, nobody is told again, the first name stays
  if (!!cs.storeClosed === closed) return Response.json({ ok: true, closed, by: (cs.storeClosedBy as string | undefined) ?? who, at: (cs.storeClosedAt as string | undefined) ?? at })
  const { error } = await supa.from('stores')
    .update({ checkout_settings: { ...cs, storeClosed: closed, storeClosedBy: who, storeClosedAt: at } })
    .eq('id', storeId)
  if (error) return Response.json({ error: 'No se pudo guardar' }, { status: 500 })

  // the owner's devices: "Tienda cerrada por María"
  const origin = new URL(req.url).origin
  const text = `${closed ? 'Tienda cerrada' : 'Tienda abierta'} por ${who}`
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

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  if (!body) return Response.json({ error: 'Invalid body' }, { status: 400 })
  if (body.action === 'set_payment') return setPayment(req, body)
  if (body.action === 'cxc_collect') return collectCxc(req, body)
  if (body.action === 'set_store_closed') return setStoreClosed(req, body)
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
