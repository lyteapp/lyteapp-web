import { after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { emailStoreToggle, sendStoreToggleEmail } from '../../lib/storeToggleEmail'

export const dynamic = 'force-dynamic'

// The owner opened or closed the store from the dashboard: the same email as when Caja does it.
// With `test`, sends a sample email right away and says exactly what happened (to find why none arrives).
export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as { storeId?: string; closed?: unknown; test?: unknown } | null
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  const test = body?.test === true
  if (!body?.storeId || (!test && typeof body.closed !== 'boolean') || !token) return Response.json({ error: 'Missing fields' }, { status: 400 })

  const supa = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false } })
  const { data: { user } } = await supa.auth.getUser(token)
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: store } = await supa.from('stores').select('id').eq('id', body.storeId).eq('owner_id', user.id).maybeSingle()
  if (!store) return Response.json({ error: 'Unauthorized' }, { status: 403 })

  const { storeId, closed } = { storeId: body.storeId, closed: body.closed as boolean }
  const at = new Date().toISOString()
  if (test) return Response.json(await sendStoreToggleEmail({ storeId, closed: false, who: 'Administrador', at, test: true }))
  after(() => emailStoreToggle({ storeId, closed, who: 'Administrador', at }))
  return Response.json({ ok: true })
}
