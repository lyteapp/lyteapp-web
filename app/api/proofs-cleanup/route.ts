import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'

// Vercel cron, daily: payment-proof photos are only kept for 15 days. Only the photo goes (and the
// link to it): the order and its payment data stay.
// Proofs live at store-assets/orders/proofs/<storeId>/<orderId>.<ext>; every
// store's folder is swept, files older than RETENTION_DAYS are deleted and the
// matching order's payment_proof_url is cleared so nothing points at a missing file.

const RETENTION_DAYS = 15
const BUCKET = 'store-assets'
const ROOT = 'orders/proofs'
const PAGE = 1000

const admin = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { auth: { persistSession: false } },
)

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ error: 'unauthorized' }, { status: 401 })
  }

  const supa = admin()
  const bucket = supa.storage.from(BUCKET)
  const cutoff = Date.now() - RETENTION_DAYS * 86_400_000
  let deleted = 0

  for (let storeOffset = 0; ; storeOffset += PAGE) {
    const { data: stores, error } = await bucket.list(ROOT, { limit: PAGE, offset: storeOffset })
    if (error) return Response.json({ error: error.message, deleted }, { status: 500 })
    if (!stores?.length) break

    for (const folder of stores) {
      const dir = `${ROOT}/${folder.name}`
      // Oldest first, so the expired files are always in this first page.
      const { data: files } = await bucket.list(dir, { limit: PAGE, offset: 0, sortBy: { column: 'created_at', order: 'asc' } })
      const old = (files ?? []).filter(f => f.id && f.created_at && new Date(f.created_at).getTime() < cutoff)
      if (!old.length) continue

      const { error: rmErr } = await bucket.remove(old.map(f => `${dir}/${f.name}`))
      if (rmErr) continue
      deleted += old.length

      const orderIds = old.map(f => f.name.replace(/\.[^.]+$/, ''))
      await supa.from('orders').update({ payment_proof_url: null }).in('id', orderIds)
    }
    if (stores.length < PAGE) break
  }

  return Response.json({ ok: true, deleted })
}
