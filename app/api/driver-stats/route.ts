import { createClient } from '@supabase/supabase-js'
import { commissionPct, splitFee } from '../../lib/deliveryFees'

const supa = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { auth: { persistSession: false } }
)

function haversineM(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371000
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLng = (lng2 - lng1) * Math.PI / 180
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

type DeliveryRow = {
  driver_fee: number
  created_at: string
  customer_lat: number | null
  customer_lng: number | null
  zone_id: string | null
}

type ZoneRow = {
  id: string
  name: string
  fee: number
  color: string
  center_lat: number
  center_lng: number
  radius_m: number
}

function matchZone(d: DeliveryRow, zones: ZoneRow[]): ZoneRow | null {
  if (d.customer_lat != null && d.customer_lng != null && zones.length) {
    return zones.find(z =>
      haversineM(d.customer_lat!, d.customer_lng!, z.center_lat, z.center_lng) <= z.radius_m
    ) ?? null
  }
  return null
}

function feeForDelivery(d: DeliveryRow, zone: ZoneRow | null, zoneFeesMap: Record<string, number>): number {
  if (zone) return zone.fee
  if (d.zone_id) return zoneFeesMap[d.zone_id] ?? d.driver_fee
  return d.driver_fee
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const driverId = searchParams.get('driverId')
  if (!driverId) return Response.json({ error: 'Missing driverId' }, { status: 400 })

  const { data: driver } = await supa
    .from('delivery_drivers')
    .select('store_id, stores(store_currency, checkout_settings)')
    .eq('id', driverId)
    .maybeSingle()
  if (!driver) return Response.json({ error: 'Driver not found' }, { status: 404 })

  const todayStartParam = searchParams.get('todayStart')
  const todayStart = todayStartParam
    ? new Date(todayStartParam)
    : (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d })()

  const [{ data: allDelivered }, { data: zones }, { count }, { data: deliveredToday }] = await Promise.all([
    supa.from('deliveries')
      .select('driver_fee, created_at, customer_lat, customer_lng, zone_id')
      .eq('driver_id', driverId)
      .eq('status', 'delivered'),
    supa.from('delivery_zones')
      .select('id, name, fee, color, center_lat, center_lng, radius_m')
      .eq('store_id', driver.store_id),
    supa.from('deliveries')
      .select('id', { count: 'exact', head: true })
      .eq('driver_id', driverId)
      .neq('status', 'cancelled'),
    // Today's day sheet: deliveries completed since the driver's local midnight
    supa.from('deliveries')
      .select('id, customer_name, delivered_at, driver_fee, created_at, customer_lat, customer_lng, zone_id')
      .eq('driver_id', driverId)
      .eq('status', 'delivered')
      .gte('delivered_at', todayStart.toISOString())
      .order('delivered_at', { ascending: false }),
  ])

  const zoneFeesMap: Record<string, number> = {}
  if (zones) zones.forEach(z => { zoneFeesMap[z.id] = z.fee })

  const allDels   = (allDelivered ?? []) as DeliveryRow[]
  const todayDels = allDels.filter(d => new Date(d.created_at) >= todayStart)
  const zonesArr  = (zones ?? []) as ZoneRow[]

  // Aggregate totals
  let todayZoneFee = 0
  let totalZoneFee = 0

  // Per-zone breakdown: keyed by zone id (or '_none' for unmatched)
  const breakdown: Record<string, {
    name: string; color: string; fee: number
    todayCount: number; todayFee: number
    totalCount: number; totalFee: number
  }> = {}

  const ensureZone = (z: ZoneRow | null) => {
    const key = z?.id ?? '_none'
    if (!breakdown[key]) {
      breakdown[key] = {
        name: z?.name ?? 'Sin zona', color: z?.color ?? '#64748B', fee: z?.fee ?? 0,
        todayCount: 0, todayFee: 0, totalCount: 0, totalFee: 0,
      }
    }
    return key
  }

  for (const d of allDels) {
    const zone = matchZone(d, zonesArr)
    const fee  = feeForDelivery(d, zone, zoneFeesMap)
    const key  = ensureZone(zone)
    breakdown[key].totalCount++
    breakdown[key].totalFee += fee
    totalZoneFee += fee
  }

  for (const d of todayDels) {
    const zone = matchZone(d, zonesArr)
    const fee  = feeForDelivery(d, zone, zoneFeesMap)
    const key  = ensureZone(zone)
    breakdown[key].todayCount++
    breakdown[key].todayFee += fee
    todayZoneFee += fee
  }

  const todayCount = todayDels.length

  const zoneBreakdown = Object.values(breakdown)
    .filter(z => z.totalCount > 0)
    .sort((a, b) => b.totalCount - a.totalCount)

  // ── Day sheet: only the driver's own earnings (no order totals), net of
  // the store's commission on delivery fees ──
  const pct = commissionPct((driver.stores as unknown as { checkout_settings: unknown } | null)?.checkout_settings)
  type DayRow = DeliveryRow & { id: string; customer_name: string; delivered_at: string }
  let earned = 0
  const day = ((deliveredToday ?? []) as unknown as DayRow[]).map(d => {
    const zone = matchZone(d, zonesArr)
    const fee = splitFee(feeForDelivery(d, zone, zoneFeesMap) || 0, pct).driver
    earned += fee
    return { id: d.id, customer_name: d.customer_name, delivered_at: d.delivered_at, fee, zone: zone?.name ?? null }
  })
  const currency = (driver.stores as unknown as { store_currency: string | null } | null)?.store_currency ?? 'USD'

  // Delivery adjustments made today (a wrong pin on the map): credited in full, no commission
  const { data: adjRows } = await supa.from('delivery_adjustments')
    .select('id, amount, reason, created_at, order:order_id(customer_name)')
    .eq('driver_id', driverId).gte('created_at', todayStart.toISOString()).order('created_at', { ascending: false })
  const adjustments = ((adjRows ?? []) as unknown as { id: string; amount: number; reason: string | null; created_at: string; order: { customer_name: string } | null }[])
    .map(a => ({ id: a.id, customer_name: a.order?.customer_name ?? '', created_at: a.created_at, amount: Number(a.amount), reason: a.reason }))
  earned += adjustments.reduce((s, a) => s + a.amount, 0)


  return Response.json({
    todayCount, totalCount: count ?? 0, todayZoneFee, totalZoneFee, zoneBreakdown,
    today: { currency, deliveries: day.length, earned: Math.round(earned * 100) / 100, list: day, adjustments },
  }, { headers: { 'Cache-Control': 'no-store' } })
}
