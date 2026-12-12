import { createClient } from '@supabase/supabase-js'
import { MIN_KEY_LENGTH, loadAccess, makeKeyHash } from '../../lib/displayAccess'

// The key staff use to open the mobile order display. Set from the
// dashboard (Pedidos → Display móvil) by the store's owner only. The key
// never comes back out: the dashboard only learns whether one is set.

const NO_STORE = { 'Cache-Control': 'no-store' }
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE })

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false } })
}

async function owner(req: Request, storeId: string | null | undefined) {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  if (!token || !storeId) return null
  const supa = admin()
  const { data: { user } } = await supa.auth.getUser(token)
  if (!user) return null
  const { data: store } = await supa.from('stores').select('id').eq('id', storeId).eq('owner_id', user.id).maybeSingle()
  return store ? { supa, userId: user.id } : null
}

export async function GET(req: Request) {
  const storeId = new URL(req.url).searchParams.get('storeId')
  const who = await owner(req, storeId)
  if (!who) return json({ error: 'No autorizado' }, 403)
  const row = await loadAccess(who.supa, storeId!)
  return json({ configured: !!row, updatedAt: row?.updated_at ?? null })
}

export async function PUT(req: Request) {
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const storeId = typeof body.storeId === 'string' ? body.storeId : ''
  const who = await owner(req, storeId)
  if (!who) return json({ error: 'No autorizado' }, 403)

  const key = typeof body.key === 'string' ? body.key.trim() : ''
  // typed on the display's number pad: digits only
  if (!/^\d+$/.test(key)) return json({ error: 'La clave son solo números' }, 400)
  if (key.length < MIN_KEY_LENGTH) return json({ error: `La clave debe tener al menos ${MIN_KEY_LENGTH} números` }, 400)
  if (key.length > 10) return json({ error: 'La clave es demasiado larga (máximo 10 números)' }, 400)

  const existing = await loadAccess(who.supa, storeId)
  const row = {
    ...(await makeKeyHash(key)),
    // a new key signs every phone out; the attempts counter starts clean
    key_version: (existing?.key_version ?? 0) + 1,
    failed_attempts: 0, locked_until: null,
    updated_at: new Date().toISOString(), updated_by: who.userId,
  }
  const { error } = existing
    ? await who.supa.from('store_display_access').update(row).eq('store_id', storeId)
    : await who.supa.from('store_display_access').insert({ store_id: storeId, ...row })
  if (error) return json({ error: 'No se pudo guardar la clave' }, 500)
  return json({ ok: true })
}

// Turns the access off: every phone is signed out and nobody can sign in
export async function DELETE(req: Request) {
  const storeId = new URL(req.url).searchParams.get('storeId')
  const who = await owner(req, storeId)
  if (!who) return json({ error: 'No autorizado' }, 403)
  const { error } = await who.supa.from('store_display_access').delete().eq('store_id', storeId!)
  if (error) return json({ error: 'No se pudo quitar el acceso' }, 500)
  return json({ ok: true })
}
