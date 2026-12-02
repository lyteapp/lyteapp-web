import { createClient } from '@supabase/supabase-js'
import { storeOpenState, type CloseSettings, type OperatingHours } from '../../lib/storeHours'

export const dynamic = 'force-dynamic'

// Same public read the storefront itself does
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  { auth: { persistSession: false } },
)

/** Is the store taking orders right now? (the storefront asks every minute, so a closing shows without reloading) */
export async function GET(req: Request) {
  const storeId = new URL(req.url).searchParams.get('storeId')
  const headers = { 'Cache-Control': 'no-store' }
  if (!storeId) return Response.json({ open: true }, { headers })
  // a lookup problem must never keep a store from taking orders
  const { data, error } = await supabase.from('stores').select('checkout_settings, operating_hours').eq('id', storeId).maybeSingle()
  if (error || !data) return Response.json({ open: true }, { headers })
  const state = storeOpenState(data.checkout_settings as CloseSettings | null, data.operating_hours as OperatingHours | null)
  return Response.json(state, { headers })
}
