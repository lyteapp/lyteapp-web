import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

// Emails the store's owner when the store is opened or closed by hand: the address set in Ajustes
// (storeToggleEmail), else the one of the owner's account. A `test` one says so and changes nothing.
// Needs RESEND_API_KEY, and RESEND_FROM (an address on a domain verified in Resend) to reach anyone.
export type ToggleEmailResult = { ok: true; to: string } | { ok: false; error: string; to?: string }

export async function sendStoreToggleEmail({ storeId, closed, who, at, test = false }: { storeId: string; closed: boolean; who: string; at: string; test?: boolean }): Promise<ToggleEmailResult> {
  const key = process.env.RESEND_API_KEY
  if (!key) return { ok: false, error: 'Falta la variable RESEND_API_KEY en Vercel (o falta redesplegar después de agregarla).' }
  try {
    const supa = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false } })
    const { data: store } = await supa.from('stores').select('name, owner_id, checkout_settings').eq('id', storeId).maybeSingle()
    if (!store?.owner_id) return { ok: false, error: 'No se encontró la tienda.' }
    const custom = String((store.checkout_settings as { storeToggleEmail?: unknown } | null)?.storeToggleEmail ?? '').trim()
    let to = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(custom) ? custom : undefined
    if (!to) {
      const { data: { user } } = await supa.auth.admin.getUserById(store.owner_id)
      to = user?.email ?? undefined
    }
    if (!to) return { ok: false, error: 'La cuenta no tiene un correo registrado.' }

    const state = closed ? 'cerrada' : 'abierta'
    const when = new Date(at).toLocaleString('es-VE', { timeZone: 'America/Caracas', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    const subject = test ? `Correo de prueba · ${store.name}` : `Tienda ${state} · ${store.name}`
    const line = test
      ? `Prueba: así llegará el aviso cuando la tienda ${store.name} se abra o se cierre.`
      : `La tienda ${store.name} fue ${state} por ${who} (${when}, hora de Venezuela).`
    const note = test ? 'Si lo ves, los avisos están funcionando.' : closed ? 'Mientras esté cerrada, no entran pedidos nuevos.' : 'Ya vuelve a recibir pedidos.'
    const red = closed && !test
    const { error } = await new Resend(key).emails.send({
      from: process.env.RESEND_FROM || 'LyteApp <onboarding@resend.dev>',
      to,
      subject,
      text: `${line}\n${note}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0F172A">`
        + `<div style="display:inline-block;padding:4px 12px;border-radius:100px;font-size:12px;font-weight:700;background:${red ? '#FEE2E2' : '#DCFCE7'};color:${red ? '#991B1B' : '#166534'}">${test ? 'Prueba' : `Tienda ${state}`}</div>`
        + `<h2 style="margin:14px 0 8px">${esc(store.name)}</h2>`
        + (test
          ? `<p style="margin:0 0 8px;font-size:15px;line-height:1.5">${esc(line)}</p>`
          : `<p style="margin:0 0 8px;font-size:15px;line-height:1.5">Fue ${state} por <b>${esc(who)}</b>.</p>`
            + `<p style="margin:0 0 8px;font-size:14px;color:#475569">${esc(when)} (hora de Venezuela)</p>`)
        + `<p style="margin:0;font-size:14px;color:#475569">${note}</p></div>`,
    })
    if (error) return { ok: false, to, error: error.message || 'Resend rechazó el envío.' }
    return { ok: true, to }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

// The automatic notice: never throws (a failed email must not undo the change) and logs why it failed.
export async function emailStoreToggle(args: { storeId: string; closed: boolean; who: string; at: string }) {
  const r = await sendStoreToggleEmail(args)
  if (!r.ok) console.error('store toggle email failed:', r.error)
}
