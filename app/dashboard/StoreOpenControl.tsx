'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { storeOpenState, type CloseSettings, type OperatingHours } from '../lib/storeHours'

type Settings = CloseSettings & { storeClosedBy?: string; storeClosedAt?: string; storeToggleEmail?: string }

const when = (iso: string) => new Date(iso).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// Close the store so it takes no more orders (e.g. when Caja closes), open it again, and
// optionally close it automatically outside its opening hours. Saves each change at once.
export default function StoreOpenControl({ storeId, compact = false }: { storeId: string; compact?: boolean }) {
  const [cs, setCs] = useState<Settings>({})
  const [hours, setHours] = useState<OperatingHours | null>(null)
  const [message, setMessage] = useState('')
  const [notifyEmail, setNotifyEmail] = useState('')
  const [accountEmail, setAccountEmail] = useState('')
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    supabase.from('stores').select('checkout_settings, operating_hours').eq('id', storeId).maybeSingle().then(({ data }) => {
      if (!alive || !data) return
      const s = (data.checkout_settings ?? {}) as Settings
      setCs(s); setMessage(s.closedMessage ?? ''); setNotifyEmail(s.storeToggleEmail ?? ''); setHours(data.operating_hours as OperatingHours | null); setLoaded(true)
    })
    supabase.auth.getUser().then(({ data }) => { if (alive) setAccountEmail(data.user?.email ?? '') })
    return () => { alive = false }
  }, [storeId])

  // read again right before writing so other settings (cashiers, rate...) changed meanwhile are kept
  const save = useCallback(async (patch: Settings) => {
    setBusy(true); setError('')
    const { data } = await supabase.from('stores').select('checkout_settings').eq('id', storeId).maybeSingle()
    const next = { ...((data?.checkout_settings ?? {}) as Settings), ...patch }
    const { error: err } = await supabase.from('stores').update({ checkout_settings: next }).eq('id', storeId)
    setBusy(false)
    if (err) { setError('No se pudo guardar. Intenta de nuevo.'); return false }
    setCs(next)
    return true
  }, [storeId])

  if (!loaded) return null

  const state = storeOpenState(cs, hours)
  const closedByHand = !!cs.storeClosed
  const anyDayOpen = Object.values(hours ?? {}).some(d => d?.open)

  async function sendTestEmail() {
    setTesting(true); setTestResult(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setTestResult({ ok: false, text: 'Tu sesión venció. Vuelve a entrar.' }); return }
      const res = await fetch('/api/store-toggle-notice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ storeId, test: true }),
      })
      const json = await res.json().catch(() => ({})) as { ok?: boolean; to?: string; error?: string }
      setTestResult(json.ok
        ? { ok: true, text: `Enviado a ${json.to}. Revisa tu bandeja y el spam.` }
        : { ok: false, text: json.error ?? 'No se pudo enviar.' })
    } catch {
      setTestResult({ ok: false, text: 'Sin conexión. Intenta de nuevo.' })
    } finally {
      setTesting(false)
    }
  }

  async function toggleClosed() {
    const closing = !closedByHand
    const ok = await save({ storeClosed: closing, storeClosedBy: 'Administrador', storeClosedAt: new Date().toISOString() })
    if (!ok) return
    // the owner gets an email about it, like when Caja does it
    const { data: { session } } = await supabase.auth.getSession()
    if (session) {
      fetch('/api/store-toggle-notice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ storeId, closed: closing }),
      }).catch(() => {})
    }
  }

  const pill = state.open
    ? { bg: '#DCFCE7', fg: '#166534', text: 'Abierta: recibe pedidos' }
    : { bg: '#FEE2E2', fg: '#991B1B', text: state.reason === 'manual' ? 'Cerrada: no recibe pedidos' : 'Cerrada por horario' }

  return (
    <div style={{ border: '1px solid #E2E8F0', borderRadius: 12, padding: compact ? '12px 14px' : '16px', background: '#fff', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <span style={{ display: 'inline-block', background: pill.bg, color: pill.fg, borderRadius: 100, padding: '4px 12px', fontSize: 12, fontWeight: 800 }}>{pill.text}</span>
          {closedByHand && cs.storeClosedAt && (
            <div style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}>Cerrada por <b style={{ color: '#0F172A' }}>{cs.storeClosedBy ?? 'Caja'}</b> · {when(cs.storeClosedAt)}</div>
          )}
          {!closedByHand && !state.open && <div style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}>{state.message}</div>}
        </div>
        <button
          type="button"
          onClick={toggleClosed}
          disabled={busy}
          style={{ border: 'none', borderRadius: 10, padding: '10px 18px', fontFamily: 'inherit', fontSize: 14, fontWeight: 800, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1, background: closedByHand ? '#16A34A' : '#DC2626', color: '#fff' }}
        >
          {closedByHand ? 'Abrir tienda' : 'Cerrar tienda'}
        </button>
      </div>

      {!compact && (
        <>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#94A3B8', letterSpacing: '0.05em', marginBottom: 5 }}>MENSAJE PARA LOS CLIENTES (OPCIONAL)</div>
            <input
              type="text"
              maxLength={140}
              value={message}
              placeholder="Ej: Cerramos por hoy, volvemos mañana desde las 9:00 a. m."
              onChange={e => setMessage(e.target.value)}
              onBlur={() => { if (message.trim() !== (cs.closedMessage ?? '')) save({ closedMessage: message.trim() }) }}
              style={{ width: '100%', boxSizing: 'border-box', border: '1.5px solid #E2E8F0', borderRadius: 8, padding: '9px 12px', fontSize: 13, outline: 'none', fontFamily: 'inherit', background: '#F8FAFC' }}
            />
          </div>

          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#94A3B8', letterSpacing: '0.05em', marginBottom: 5 }}>CORREO QUE RECIBE EL AVISO AL ABRIR O CERRAR</div>
            <input
              type="email"
              value={notifyEmail}
              placeholder={accountEmail || 'correo@ejemplo.com'}
              onChange={e => setNotifyEmail(e.target.value)}
              onBlur={() => {
                const v = notifyEmail.trim()
                if (v === (cs.storeToggleEmail ?? '')) return
                if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { setError('Escribe un correo válido'); return }
                save({ storeToggleEmail: v })
              }}
              style={{ width: '100%', boxSizing: 'border-box', border: '1.5px solid #E2E8F0', borderRadius: 8, padding: '9px 12px', fontSize: 13, outline: 'none', fontFamily: 'inherit', background: '#F8FAFC' }}
            />
            <div style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}>
              Cada vez que la tienda se abre o se cierra a mano, llega un correo a <b style={{ color: '#0F172A' }}>{cs.storeToggleEmail || accountEmail || 'el correo de tu cuenta'}</b>.{!cs.storeToggleEmail && ' Si quieres otro, escríbelo arriba.'}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
              <button type="button" onClick={sendTestEmail} disabled={testing} style={{ border: '1.5px solid #E2E8F0', background: '#fff', borderRadius: 8, padding: '7px 12px', fontFamily: 'inherit', fontSize: 12, fontWeight: 700, color: '#0F172A', cursor: testing ? 'wait' : 'pointer', opacity: testing ? 0.6 : 1 }}>
                {testing ? 'Enviando...' : 'Enviar correo de prueba'}
              </button>
              {testResult && <span role="status" style={{ fontSize: 12, color: testResult.ok ? '#166534' : '#B91C1C' }}>{testResult.text}</span>}
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={!!cs.autoClose}
            onClick={() => save({ autoClose: !cs.autoClose })}
            disabled={busy}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, textAlign: 'left', width: '100%', background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: '12px 14px', cursor: 'pointer', fontFamily: 'inherit' }}
          >
            <span>
              <strong style={{ display: 'block', fontSize: 13, color: '#0F172A' }}>Cerrar automáticamente fuera del horario</strong>
              <span style={{ fontSize: 12, color: '#64748B' }}>Fuera de las horas operativas de abajo, la tienda no recibe pedidos (hora de Venezuela).</span>
            </span>
            <span style={{ width: 44, height: 26, borderRadius: 13, background: cs.autoClose ? '#0F172A' : '#CBD5E1', position: 'relative', flexShrink: 0, transition: 'background 0.2s' }}>
              <span style={{ position: 'absolute', top: 3, left: cs.autoClose ? 21 : 3, width: 20, height: 20, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.3)' }} />
            </span>
          </button>
          {cs.autoClose && !anyDayOpen && (
            <div style={{ fontSize: 12, color: '#92400E', background: '#FEF3C7', borderRadius: 8, padding: '8px 10px' }}>
              Ningún día tiene horario abierto, así que la tienda quedaría siempre cerrada. Marca los días y horas abajo y guarda.
            </div>
          )}
        </>
      )}
      {error && <div style={{ fontSize: 12, color: '#B91C1C' }}>{error}</div>}
    </div>
  )
}
