import { createClient } from '@supabase/supabase-js'
import { signPreview } from '../../lib/designPreview'

// A token for the dashboard to preview the store's draft design (see lib/designPreview.ts). Only the
// store's owner gets one.

export async function GET(req: Request) {
  const storeId = new URL(req.url).searchParams.get('storeId')
  const jwt = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  if (!jwt || !storeId) return Response.json({ error: 'No autorizado' }, { status: 403 })
  const supa = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false } })
  const { data: { user } } = await supa.auth.getUser(jwt)
  if (!user) return Response.json({ error: 'No autorizado' }, { status: 403 })
  const { data: store } = await supa.from('stores').select('id').eq('id', storeId).eq('owner_id', user.id).maybeSingle()
  if (!store) return Response.json({ error: 'No autorizado' }, { status: 403 })
  return Response.json({ token: signPreview(storeId) }, { headers: { 'Cache-Control': 'no-store' } })
}
