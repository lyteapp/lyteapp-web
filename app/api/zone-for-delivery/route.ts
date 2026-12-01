import { createClient } from '@supabase/supabase-js'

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

type ZoneRow = { name: string; fee: number; color: string; center_lat: number; center_lng: number; radius_m: number }

// Same rule as the single lookup below: first zone whose circle holds the point
function zoneAt(lat: number, lng: number, zones: ZoneRow[]) {
  const z = zones.find(z => haversineM(lat, lng, z.center_lat, z.center_lng) <= z.radius_m)
  return z ? { name: z.name, fee: z.fee, color: z.color } : null
}

// Batch: { storeId, points: [{ id, lat, lng }] } → { zones: { [id]: zone | null } }
export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as { storeId?: unknown; points?: unknown } | null
  if (!body || typeof body.storeId !== 'string' || !body.storeId || !Array.isArray(body.points)) {
    return Response.json({ zones: {} })
  }
  const points = body.points.slice(0, 100).filter((p): p is { id: string; lat: number; lng: number } =>
    !!p && typeof p.id === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lng))
  if (!points.length) return Response.json({ zones: {} })

  const { data: zones } = await supa
    .from('delivery_zones')
    .select('name, fee, color, center_lat, center_lng, radius_m')
    .eq('store_id', body.storeId)

  const out: Record<string, ReturnType<typeof zoneAt>> = {}
  for (const p of points) out[p.id] = zones?.length ? zoneAt(p.lat, p.lng, zones as ZoneRow[]) : null
  return Response.json({ zones: out })
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const storeId = searchParams.get('storeId')
  const lat = parseFloat(searchParams.get('lat') ?? '')
  const lng = parseFloat(searchParams.get('lng') ?? '')

  if (!storeId || isNaN(lat) || isNaN(lng)) {
    return Response.json({ zone: null })
  }

  const { data: zones } = await supa
    .from('delivery_zones')
    .select('name, fee, color, center_lat, center_lng, radius_m')
    .eq('store_id', storeId)

  if (!zones?.length) return Response.json({ zone: null })

  const matched = zones.find(z =>
    haversineM(lat, lng, z.center_lat, z.center_lng) <= z.radius_m
  )

  return Response.json({
    zone: matched ? { name: matched.name, fee: matched.fee, color: matched.color } : null
  })
}
