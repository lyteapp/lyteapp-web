import { after } from 'next/server'
import { createClient } from '@supabase/supabase-js'

const supa = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { auth: { persistSession: false } }
)

// A driver who can no longer take an order lets go of it: it goes back to the list
// of orders to take, and the owner and the other drivers are told.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const { deliveryId, driverId, reason } = (body ?? {}) as { deliveryId?: string; driverId?: string; reason?: unknown }
  if (!deliveryId || !driverId) return Response.json({ error: 'Missing fields' }, { status: 400 })
  if (typeof reason !== 'string' || !reason.trim()) return Response.json({ error: 'Elige un motivo' }, { status: 400 })

  const { data: delivery } = await supa
    .from('deliveries')
    .select('id, store_id, driver_id, status, customer_name')
    .eq('id', deliveryId)
    .maybeSingle()
  if (!delivery) return Response.json({ error: 'Delivery not found' }, { status: 404 })
  if (delivery.driver_id !== driverId) return Response.json({ error: 'Unauthorized' }, { status: 403 })
  if (!['ready', 'picked_up'].includes(delivery.status)) return Response.json({ error: 'Este pedido ya no se puede soltar' }, { status: 409 })

  // only while it is still this driver's (so two screens can't both let go and re-take it)
  const { data: released, error } = await supa
    .from('deliveries')
    .update({ driver_id: null, status: 'ready', picked_up_at: null })
    .eq('id', deliveryId)
    .eq('driver_id', driverId)
    .in('status', ['ready', 'picked_up'])
    .select('id')
  if (error) return Response.json({ error: 'No se pudo soltar el pedido' }, { status: 500 })
  if (!released?.length) return Response.json({ error: 'Este pedido ya no se puede soltar' }, { status: 409 })

  const { data: driver } = await supa.from('delivery_drivers').select('name').eq('id', driverId).maybeSingle()
  const who = driver?.name || 'El motorizado'
  const why = ` Motivo: ${(reason as string).trim().slice(0, 120)}.`
  const origin = new URL(req.url).origin
  const post = (path: string, payload: Record<string, unknown>) =>
    fetch(new URL(path, origin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .catch(err => console.error(`${path} notify failed`, err))

  after(async () => {
    await Promise.all([
      post('/api/push-owner', {
        storeId: delivery.store_id,
        title: 'Pedido soltado',
        body: `${who} soltó el pedido de ${delivery.customer_name}. Volvió a la lista para otro motorizado.${why}`,
        url: '/dashboard/delivery',
      }),
      post('/api/push-driver', {
        storeId: delivery.store_id,
        excludeDriverId: driverId,
        title: 'Pedido disponible',
        body: `El pedido de ${delivery.customer_name} volvió a la lista`,
        url: '/driver',
      }),
    ])
  })

  return Response.json({ ok: true })
}
