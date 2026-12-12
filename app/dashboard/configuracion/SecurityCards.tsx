'use client'

import { useCallback, useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { supabase } from '../../lib/supabase'

// Two cards of Configuración for what is private: the owner's password (changing it signs out every
// other device) and the key that opens the kitchen's own display, with no administrator account.

function Header({ title, desc, open, onToggle }: { title: string; desc: string; open: boolean; onToggle: () => void }) {
  return (
    <div className="cf-section-header" onClick={onToggle}>
      <div className="cf-section-left">
        <div>
          <div className="cf-section-title">{title}</div>
          <div className="cf-section-desc">{desc}</div>
        </div>
      </div>
      <div className="cf-section-right">
        <svg className={`cf-chevron${open ? ' open' : ''}`} viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
          <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
        </svg>
      </div>
    </div>
  )
}

const MIN_PASSWORD = 8

export function PasswordCard({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  // Everything but this device: their sign-in is revoked, so they have to enter again
  async function leaveOthers() {
    const { error: err } = await supabase.auth.signOut({ scope: 'others' })
    return err
  }

  async function change(e: React.FormEvent) {
    e.preventDefault()
    setError(''); setDone('')
    if (next.length < MIN_PASSWORD) { setError(`La clave nueva debe tener al menos ${MIN_PASSWORD} caracteres`); return }
    if (next !== again) { setError('Las dos claves nuevas no son iguales'); return }
    if (next === current) { setError('La clave nueva tiene que ser distinta a la actual'); return }
    setBusy(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user?.email) { setError('No se pudo leer tu cuenta. Entra de nuevo.'); return }
      // the current password is asked again: whoever finds this screen open can't lock the owner out
      const check = await supabase.auth.signInWithPassword({ email: user.email, password: current })
      if (check.error) { setError('La clave actual no es correcta'); return }
      const { error: upErr } = await supabase.auth.updateUser({ password: next })
      if (upErr) { setError(upErr.message); return }
      const outErr = await leaveOthers()
      setCurrent(''); setNext(''); setAgain('')
      setDone(outErr
        ? 'Tu clave cambió, pero no se pudieron cerrar las otras sesiones. Usa el botón de abajo.'
        : 'Tu clave cambió y se cerró la sesión en todos tus otros dispositivos.')
    } catch {
      setError('Sin conexión. Inténtalo de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  async function onlyLeave() {
    if (!confirm('Se cerrará tu sesión en todos los demás dispositivos (este no). ¿Continuar?')) return
    setBusy(true); setError(''); setDone('')
    const err = await leaveOthers()
    setBusy(false)
    if (err) setError('No se pudo cerrar las otras sesiones. Inténtalo de nuevo.')
    else setDone('Se cerró la sesión en todos los demás dispositivos.')
  }

  return (
    <div className="cf-card">
      <Header title="Seguridad" desc="Cambia tu clave y cierra tu sesión en los demás dispositivos" open={open} onToggle={onToggle} />
      {open && (
        <div className="cf-card-body">
          <form onSubmit={change}>
            <div className="cf-group-label">Cambiar mi clave</div>
            <div className="cf-field">
              <label className="cf-label">Clave actual</label>
              <input className="cf-input" type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} />
            </div>
            <div className="cf-field">
              <label className="cf-label">Clave nueva</label>
              <input className="cf-input" type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} placeholder={`Mínimo ${MIN_PASSWORD} caracteres`} />
            </div>
            <div className="cf-field">
              <label className="cf-label">Repite la clave nueva</label>
              <input className="cf-input" type="password" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} />
            </div>
            <div style={{ fontSize: 12, color: '#64748B', marginBottom: 10 }}>
              Al cambiarla, todos los demás dispositivos que tenían tu sesión guardada se cierran y tendrán que entrar con la clave nueva. Este dispositivo sigue abierto.
            </div>
            {error && <div className="cf-error" style={{ marginBottom: 10 }}>{error}</div>}
            {done && <div style={{ fontSize: 13, color: '#166534', background: '#DCFCE7', borderRadius: 10, padding: '10px 14px', marginBottom: 10 }}>{done}</div>}
            <button className="cf-save-btn" type="submit" disabled={busy || !current || !next || !again}>{busy ? 'Guardando…' : 'Cambiar clave'}</button>
          </form>

          <div className="cf-group-label" style={{ marginTop: 22 }}>Sesiones abiertas</div>
          <div style={{ fontSize: 12, color: '#64748B', marginBottom: 10 }}>
            ¿Perdiste un teléfono o dejaste tu sesión en otro equipo? Ciérrala sin cambiar tu clave. Los dispositivos tardan unos minutos en salir.
          </div>
          <button type="button" className="cf-save-btn" style={{ background: '#DC2626' }} onClick={onlyLeave} disabled={busy}>Cerrar sesión en los demás dispositivos</button>
        </div>
      )}
    </div>
  )
}

export function KitchenDisplayCard({ open, onToggle, storeId }: { open: boolean; onToggle: () => void; storeId: string }) {
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [copied, setCopied] = useState(false)
  const link = typeof window === 'undefined' ? '' : `${window.location.origin}/display/${storeId}`

  const call = useCallback(async (method: 'GET' | 'PUT' | 'DELETE', body?: unknown) => {
    const { data: { session } } = await supabase.auth.getSession()
    const url = `/api/display-access${method === 'PUT' ? '' : `?storeId=${storeId}`}`
    const res = await fetch(url, {
      method, cache: 'no-store',
      headers: { Authorization: `Bearer ${session?.access_token ?? ''}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { ok: res.ok, data: await res.json().catch(() => ({})) as Record<string, unknown> }
  }, [storeId])

  useEffect(() => {
    if (!open || configured !== null) return
    call('GET').then(r => setConfigured(r.ok ? !!r.data.configured : false)).catch(() => setConfigured(false))
  }, [open, configured, call])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError(''); setDone('')
    if (!/^\d{6,10}$/.test(key.trim())) { setError('La clave son de 6 a 10 números (la cocina la toca en una pantalla de números)'); return }
    setBusy(true)
    try {
      const r = await call('PUT', { storeId, key: key.trim() })
      if (!r.ok) { setError(String(r.data.error ?? 'No se pudo guardar la clave')); return }
      setKey(''); setConfigured(true)
      setDone('Clave guardada. Los teléfonos que tenían la clave anterior salieron y deben entrar con la nueva.')
    } catch {
      setError('Sin conexión. Inténtalo de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!confirm('Se apagará el display de cocina: todos los teléfonos saldrán y nadie podrá entrar hasta que pongas otra clave. ¿Continuar?')) return
    setBusy(true); setError(''); setDone('')
    try {
      const r = await call('DELETE')
      if (!r.ok) { setError(String(r.data.error ?? 'No se pudo quitar el acceso')); return }
      setConfigured(false)
      setDone('Display de cocina apagado.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="cf-card" id="display-cocina">
      <Header title="Display de cocina" desc="Una pantalla para tu cocina con su propia clave, sin entrar a tu cuenta de administrador" open={open} onToggle={onToggle} />
      {open && (
        <div className="cf-card-body">
          <div style={{ fontSize: 13, color: '#475569', marginBottom: 14, lineHeight: 1.5 }}>
            La cocina abre este enlace en su teléfono o tablet, toca la clave en una pantalla de números (sin teclado) una sola vez y ve las comandas con lo que eligió cada cliente. Puede avanzar los pedidos y manejar los casilleros. No ve teléfonos de clientes, totales ni cómo pagaron.
          </div>

          {configured === null ? <div style={{ fontSize: 13, color: '#94A3B8' }}>Cargando…</div> : (
            <>
              <div className="cf-group-label">Enlace de la cocina</div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                <input className="cf-input" readOnly value={link} style={{ flex: 1, minWidth: 220 }} onFocus={e => e.currentTarget.select()} />
                <button type="button" className="cf-save-btn" style={{ marginTop: 0 }}
                  onClick={() => { navigator.clipboard.writeText(link).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
                  {copied ? 'Copiado' : 'Copiar'}
                </button>
              </div>
              {configured && link && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
                  <div style={{ background: 'white', padding: 8, borderRadius: 10, border: '1px solid #E2E8F0' }}><QRCodeSVG value={link} size={96} /></div>
                  <div style={{ fontSize: 12, color: '#64748B' }}>Escanéalo con el teléfono de la cocina. Luego, en el menú del navegador, “Agregar a pantalla de inicio”.</div>
                </div>
              )}

              <form onSubmit={save}>
                <div className="cf-group-label">{configured ? 'Cambiar la clave de la cocina' : 'Poner una clave'}</div>
                <div className="cf-field" style={{ display: 'flex', gap: 8 }}>
                  <input className="cf-input" type="text" inputMode="numeric" autoComplete="off" maxLength={10} value={key}
                    onChange={e => setKey(e.target.value.replace(/\D/g, ''))} placeholder="De 6 a 10 números" style={{ flex: 1 }} />
                  <button type="button" className="cf-save-btn" style={{ marginTop: 0 }}
                    onClick={() => setKey(String(crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000))}>
                    Generar
                  </button>
                </div>
                <div style={{ fontSize: 12, color: '#64748B', marginBottom: 10 }}>
                  {configured
                    ? 'Al cambiarla, todos los teléfonos de la cocina salen y tienen que entrar con la nueva.'
                    : 'Sin clave, nadie puede abrir el display. Compártela solo con tu equipo de cocina.'}
                </div>
                {error && <div className="cf-error" style={{ marginBottom: 10 }}>{error}</div>}
                {done && <div style={{ fontSize: 13, color: '#166534', background: '#DCFCE7', borderRadius: 10, padding: '10px 14px', marginBottom: 10 }}>{done}</div>}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="cf-save-btn" type="submit" disabled={busy || !key.trim()}>{busy ? 'Guardando…' : configured ? 'Cambiar clave' : 'Activar display'}</button>
                  {configured && <button type="button" className="cf-save-btn" style={{ background: '#DC2626' }} disabled={busy} onClick={remove}>Apagar display</button>}
                </div>
              </form>
            </>
          )}
        </div>
      )}
    </div>
  )
}
