import { after } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { checkToken, loginWithKey } from '../../lib/displayAccess'

// The mobile order display (/display/<store>): staff sign in with the key the
// owner set in the dashboard and get the day's orders (with what each
// customer chose) plus the lockers, and can move orders along and manage the
// lockers. Every call but the sign-in carries the token that sign-in gave.
//
// Deliberately NOT sent to the phone: totals, prices and anything about how the order was
// paid (the display shows what the Pedidos display shows, without the money).

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
const UUID = /^[0-9a-f-]{36}$/i
const NOTIFY_GAP_MS = 10_000
const RECENT_MS = 24 * 60 * 60 * 1000

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE })

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false } })
}

type StoreRow = { name: string; logo_url: string | null; template_config: unknown; checkout_settings: unknown }

function storeInfo(s: StoreRow) {
  const tracking = ((s.template_config as { trackingConfig?: { accentColor?: string } } | null)?.trackingConfig) ?? {}
  const lm = ((s.checkout_settings as { lockerMode?: { enabled?: boolean; count?: number } } | null)?.lockerMode) ?? {}
  return {
    name: s.name,
    logoUrl: s.logo_url,
    accentColor: tracking.accentColor || '#7C3AED',
    lockerCount: lm.enabled ? Math.max(0, Math.min(200, Number(lm.count) || 0)) : 0,
  }
}

// An order that can't move on yet because its payment hasn't been collected
function waitingFor(o: { status: string; payment_method: string | null; payment_status: string | null; cash_call_at: string | null; delivery_type: string | null }) {
  if (o.status !== 'pending' || o.payment_status === 'approved') return null
  if (o.payment_method === 'Débito inmediato') return 'debito'
  if (o.cash_call_at && o.delivery_type !== 'delivery') return 'caja'
  return null
}

const ORDER_COLUMNS = 'id, order_number, status, created_at, ready_at, delivery_type, service_type, customer_name, customer_phone, customer_notes, locker_number, locker_notified_at, items_modified_at, payment_method, payment_status, cash_call_at'

type Options = { variables?: unknown; color?: unknown; additionals?: { name?: unknown }[]; notes?: unknown; promo?: unknown }
// what the customer picked, without a single price (the extras keep only their name)
function withoutPrices(raw: unknown) {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Options
  return {
    variables: o.variables, color: o.color, notes: o.notes, promo: o.promo,
    additionals: Array.isArray(o.additionals) ? o.additionals.map(a => ({ name: a?.name })) : undefined,
  }
}

export async function GET(req: Request) {
  const storeId = new URL(req.url).searchParams.get('storeId') ?? ''
  if (!UUID.test(storeId)) return json({ error: 'Falta la tienda' }, 400)
  const supa = admin()
  if (!(await checkToken(supa, req.headers.get('x-display-token'), storeId))) return json({ error: 'Sesión vencida' }, 401)

  const { data: store } = await supa.from('stores').select('name, logo_url, template_config, checkout_settings').eq('id', storeId).maybeSingle()
  if (!store) return json({ error: 'Tienda no encontrada' }, 404)

  // the day's orders still on the line (the screen says from when its day starts), like the Pedidos display
  const asked = Date.parse(new URL(req.url).searchParams.get('since') ?? '')
  const floor = Date.now() - 2 * RECENT_MS
  const since = new Date(Number.isFinite(asked) && asked > floor ? asked : Date.now() - RECENT_MS).toISOString()
  const { data: rows } = await supa.from('orders').select(ORDER_COLUMNS)
    .eq('store_id', storeId).in('status', ['pending', 'confirmed', 'processing', 'ready'])
    .gte('created_at', since)
    .order('created_at', { ascending: true }).limit(120)
  const orders = rows ?? []

  const itemsByOrder = new Map<string, { product_name: string; quantity: number; selected_options: unknown }[]>()
  if (orders.length) {
    const { data: items } = await supa.from('order_items').select('order_id, product_name, quantity, selected_options').in('order_id', orders.map(o => o.id))
    for (const it of items ?? []) {
      const list = itemsByOrder.get(it.order_id) ?? []
      list.push({ product_name: it.product_name, quantity: it.quantity, selected_options: withoutPrices(it.selected_options) })
      itemsByOrder.set(it.order_id, list)
    }
  }

  return json({
    now: new Date().toISOString(),
    store: storeInfo(store as StoreRow),
    orders: orders.map(o => ({
      id: o.id, order_number: o.order_number, status: o.status, created_at: o.created_at, ready_at: o.ready_at,
      delivery_type: o.delivery_type, service_type: o.service_type, customer_name: o.customer_name, customer_phone: o.customer_phone,
      customer_notes: o.customer_notes, locker_number: o.locker_number, locker_notified_at: o.locker_notified_at,
      items_modified_at: o.items_modified_at,
      waiting: waitingFor(o), items: itemsByOrder.get(o.id) ?? [],
    })),
  })
}

// The next step an order can take from the display, in kitchen order
const NEXT: Record<string, string> = { pending: 'confirmed', confirmed: 'processing', processing: 'ready' }

async function moveOrder(supa: SupabaseClient, req: Request, storeId: string, orderId: string, to: string) {
  const { data: o } = await supa.from('orders')
    .select('id, store_id, status, delivery_type, customer_name, payment_method, payment_status, cash_call_at').eq('id', orderId).maybeSingle()
  if (!o || o.store_id !== storeId) return json({ error: 'Pedido no encontrado' }, 404)
  if (NEXT[o.status] !== to) return json({ error: 'Ese pedido ya cambió de estado. Actualizando…' }, 409)
  const waiting = waitingFor(o)
  if (waiting === 'debito') return json({ error: 'Esperando el pago por Débito inmediato' }, 409)
  if (waiting === 'caja') return json({ error: 'Esperando que Caja cobre este pedido' }, 409)

  const patch: Record<string, unknown> = { status: to }
  if (to === 'ready') patch.ready_at = new Date().toISOString()
  // only if it is still in the status we read: two phones tapping at once move it once
  const { data: moved } = await supa.from('orders').update(patch).eq('id', orderId).eq('status', o.status).select('id')
  if (!moved?.length) return json({ error: 'Ese pedido ya cambió de estado. Actualizando…' }, 409)

  // a delivery order that is ready tells the drivers, as Pedidos does
  if (to === 'ready' && o.delivery_type === 'delivery') {
    const origin = new URL(req.url).origin
    const { data: store } = await supa.from('stores').select('name').eq('id', storeId).maybeSingle()
    after(async () => {
      const post = (path: string, body: unknown) => fetch(new URL(path, origin), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).catch(() => {})
      await Promise.all([
        post('/api/push-driver', { storeId, title: 'Pedido listo para recoger', body: o.customer_name ? `Pedido de ${o.customer_name}` : 'Nuevo pedido disponible', url: '/driver' }),
        post('/api/sms-driver', { storeId, customerName: o.customer_name, businessName: store?.name }),
      ])
    })
  }
  return json({ ok: true, status: to })
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const action = String(body.action ?? '')
  const storeId = typeof body.storeId === 'string' ? body.storeId : ''
  if (!UUID.test(storeId)) return json({ error: 'Falta la tienda' }, 400)
  const supa = admin()

  if (action === 'login') {
    const key = typeof body.key === 'string' ? body.key : ''
    const r = await loginWithKey(supa, storeId, key)
    if (r.ok) {
      const { data: store } = await supa.from('stores').select('name, logo_url, template_config, checkout_settings').eq('id', storeId).maybeSingle()
      return json({ token: r.token, store: store ? storeInfo(store as StoreRow) : null })
    }
    if (r.reason === 'locked') {
      const mins = Math.ceil((r.waitSeconds ?? 300) / 60)
      return json({ error: `Demasiados intentos. Espera ${mins} min e inténtalo de nuevo.`, locked: true }, 429)
    }
    // the same answer whether the key is wrong or the store never set one
    return json({ error: 'Clave incorrecta' }, 401)
  }

  if (!(await checkToken(supa, req.headers.get('x-display-token'), storeId))) return json({ error: 'Sesión vencida' }, 401)
  const orderId = typeof body.orderId === 'string' ? body.orderId : ''
  if (!UUID.test(orderId)) return json({ error: 'Falta el pedido' }, 400)

  if (action === 'status') return moveOrder(supa, req, storeId, orderId, String(body.status ?? ''))

  // ── lockers ──
  const { data: o } = await supa.from('orders').select('id, store_id, status, locker_number, locker_notified_at').eq('id', orderId).maybeSingle()
  if (!o || o.store_id !== storeId) return json({ error: 'Pedido no encontrado' }, 404)

  if (action === 'assign') {
    const { data: store } = await supa.from('stores').select('name, logo_url, template_config, checkout_settings').eq('id', storeId).maybeSingle()
    const count = store ? storeInfo(store as StoreRow).lockerCount : 0
    const n = Number(body.lockerNumber)
    if (!Number.isInteger(n) || n < 1 || n > count) return json({ error: 'Ese casillero no existe' }, 400)
    if (o.status !== 'ready') return json({ error: 'Este pedido no está listo' }, 409)
    if (o.locker_number != null) return json({ error: 'Este pedido ya tiene un casillero' }, 409)
    const { data: taken } = await supa.from('orders').select('id').eq('store_id', storeId).eq('status', 'ready').eq('locker_number', n).maybeSingle()
    if (taken) return json({ error: 'Ese casillero ya está ocupado' }, 409)
    const { data: set } = await supa.from('orders').update({ locker_number: n }).eq('id', orderId).eq('status', 'ready').is('locker_number', null).select('id')
    if (!set?.length) return json({ error: 'Este pedido ya cambió. Actualizando…' }, 409)
    return json({ ok: true })
  }

  if (action === 'release' || action === 'notify') {
    if (o.status !== 'ready' || o.locker_number == null) return json({ error: 'Este pedido no está en un casillero' }, 409)
    if (action === 'release') {
      await supa.from('orders').update({ status: 'delivered' }).eq('id', orderId).eq('status', 'ready')
      return json({ ok: true })
    }
    // announced again on the queue board; not twice while the last one is still going
    if (o.locker_notified_at && Date.now() - new Date(o.locker_notified_at).getTime() < NOTIFY_GAP_MS) return json({ ok: true, already: true })
    await supa.from('orders').update({ locker_notified_at: new Date().toISOString() }).eq('id', orderId)
    return json({ ok: true })
  }

  return json({ error: 'Acción desconocida' }, 400)
}
