import { createClient } from '@supabase/supabase-js'
import { cents, editItem, type ItemRow, type ProductOptions, type Selected } from '../../lib/orderEdit'

export const dynamic = 'force-dynamic'

// The owner changes what a customer picked on an order already placed (an ingredient, a size, an
// extra, a note). The price is worked out here from the product's own options, never taken from
// the screen; the order's total follows, and who edited it stays on the order.

const fail = (error: string, status = 400) => Response.json({ error }, { status })

export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as { orderId?: string; items?: { id?: string; selected_options?: Selected }[] } | null
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  if (!body?.orderId || !Array.isArray(body.items) || !token) return fail('Missing fields')

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const supa = createClient(url, process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false } })
  const { data: { user } } = await supa.auth.getUser(token)
  if (!user) return fail('Unauthorized', 401)

  const { data: order } = await supa.from('orders')
    .select('id, store_id, status, total, payment_status, payment_verified_by, payment_split, cxc_amount')
    .eq('id', body.orderId).maybeSingle()
  if (!order) return fail('Pedido no encontrado', 404)
  const { data: store } = await supa.from('stores').select('id').eq('id', order.store_id).eq('owner_id', user.id).maybeSingle()
  if (!store) return fail('Unauthorized', 403)
  if (order.status === 'delivered' || order.status === 'cancelled') return fail('Este pedido ya no se puede editar', 409)

  const { data: rows } = await supa.from('order_items')
    .select('id, product_id, product_price, quantity, subtotal, selected_options').eq('order_id', order.id)
  const items = (rows ?? []) as ItemRow[]
  const byId = new Map(items.map(i => [i.id, i]))

  // the products' options, read as the owner (so a product that is turned off can still be read)
  const asOwner = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } },
  })
  const productIds = [...new Set(items.map(i => i.product_id).filter((x): x is string => !!x))]
  const { data: prods } = productIds.length ? await asOwner.from('products').select('id, options').in('id', productIds) : { data: [] }
  const options = new Map((prods ?? []).map(p => [p.id as string, (p.options ?? {}) as ProductOptions]))

  const changes: { id: string; selected_options: Selected | null; subtotal: number }[] = []
  let newItemsCents = 0
  const oldItemsCents = items.reduce((a, i) => a + cents(i.subtotal), 0)

  for (const row of items) {
    const edit = body.items.find(e => e.id === row.id)
    if (!edit) { newItemsCents += cents(row.subtotal); continue }
    const opts = row.product_id ? options.get(row.product_id) : undefined
    if (!opts) return fail('Uno de los productos ya no existe y no se puede editar')
    const input = edit.selected_options ?? {}

    const res = editItem(row, input, opts)
    if ('error' in res) return fail(res.error)
    const { next, subtotalCents } = res
    newItemsCents += subtotalCents
    if (JSON.stringify(next) !== JSON.stringify(row.selected_options ?? {}) || subtotalCents !== cents(row.subtotal)) {
      changes.push({ id: row.id, selected_options: Object.keys(next).length ? next : null, subtotal: subtotalCents / 100 })
    }
  }
  for (const e of body.items) if (!e.id || !byId.has(e.id)) return fail('Un producto no pertenece a este pedido')
  if (!changes.length) return Response.json({ ok: true, total: Number(order.total), items: [] })

  // what is not the items (the delivery fee) stays as it was
  const residual = cents(order.total) - oldItemsCents
  const newTotalCents = newItemsCents + residual
  const priceChanged = newTotalCents !== cents(order.total)
  const paid = !!order.payment_verified_by || order.payment_status === 'approved' || !!order.payment_split || order.cxc_amount != null
  if (priceChanged && paid) {
    return fail(`Este pedido ya tiene el pago registrado en Caja y el cambio mueve el total de $${Number(order.total).toFixed(2)} a $${(newTotalCents / 100).toFixed(2)}. Elige opciones del mismo precio, o ajusta el pago en Caja primero.`, 409)
  }

  for (const c of changes) {
    const { error } = await supa.from('order_items').update({ selected_options: c.selected_options, subtotal: c.subtotal }).eq('id', c.id)
    if (error) return fail('No se pudo guardar el cambio', 500)
  }
  const { error } = await supa.from('orders').update({
    ...(priceChanged ? { total: newTotalCents / 100 } : {}),
    items_modified_by: 'Administrador', items_modified_at: new Date().toISOString(),
  }).eq('id', order.id)
  if (error) return fail('No se pudo guardar el cambio', 500)

  return Response.json({ ok: true, total: newTotalCents / 100, items: changes })
}
