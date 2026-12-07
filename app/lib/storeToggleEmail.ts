import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

// Emails the store's owner when the store is opened or closed by hand: the address set in Ajustes
// (storeToggleEmail), else the one of the owner's account.
// Needs RESEND_API_KEY, and RESEND_FROM (an address on a domain verified in Resend) to reach anyone.
// Never throws: a failed email must not undo the change.
export async function emailStoreToggle({ storeId, closed, who, at }: { storeId: string; closed: boolean; who: string; at: string }) {
  const key = process.env.RESEND_API_KEY
  if (!key) { console.warn('store toggle email skipped: RESEND_API_KEY is not set'); return }
  try {
    const supa = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false } })
    const { data: store } = await supa.from('stores').select('name, owner_id, checkout_settings').eq('id', storeId).maybeSingle()
    if (!store?.owner_id) return
    const custom = String((store.checkout_settings as { storeToggleEmail?: unknown } | null)?.storeToggleEmail ?? '').trim()
    let to = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(custom) ? custom : undefined
    if (!to) {
      const { data: { user } } = await supa.auth.admin.getUserById(store.owner_id)
      to = user?.email ?? undefined
    }
    if (!to) return

    const state = closed ? 'cerrada' : 'abierta'
    const when = new Date(at).toLocaleString('es-VE', { timeZone: 'America/Caracas', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    const subject = `Tienda ${state} · ${store.name}`
    const line = `La tienda ${store.name} fue ${state} por ${who} (${when}, hora de Venezuela).`
    const note = closed ? 'Mientras esté cerrada, no entran pedidos nuevos.' : 'Ya vuelve a recibir pedidos.'
    const { error } = await new Resend(key).emails.send({
      from: process.env.RESEND_FROM || 'LyteApp <onboarding@resend.dev>',
      to,
      subject,
      text: `${line}\n${note}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0F172A">`
        + `<div style="display:inline-block;padding:4px 12px;border-radius:100px;font-size:12px;font-weight:700;background:${closed ? '#FEE2E2' : '#DCFCE7'};color:${closed ? '#991B1B' : '#166534'}">Tienda ${state}</div>`
        + `<h2 style="margin:14px 0 8px">${esc(store.name)}</h2>`
        + `<p style="margin:0 0 8px;font-size:15px;line-height:1.5">Fue ${state} por <b>${esc(who)}</b>.</p>`
        + `<p style="margin:0 0 8px;font-size:14px;color:#475569">${esc(when)} (hora de Venezuela)</p>`
        + `<p style="margin:0;font-size:14px;color:#475569">${note}</p></div>`,
    })
    if (error) console.error('store toggle email failed', error)
  } catch (err) {
    console.error('store toggle email failed', err)
  }
}
