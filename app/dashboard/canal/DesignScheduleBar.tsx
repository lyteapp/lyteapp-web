'use client'

import { useEffect, useRef, useState } from 'react'
import { useDesignDraft, startDraft, setPublishAt, publishDraft, discardDraft } from '../../lib/designDraft'
import './designSchedule.css'

// A clock button on the design tools' preview. Its card is where changes are scheduled: off, changes are
// immediate as always; on (a draft exists), they wait and the owner picks when they go live.

const pad = (n: number) => String(n).padStart(2, '0')
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
const nice = (iso: string) => new Date(iso).toLocaleString('es', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function morning(daysAhead: number) {
  const d = new Date(); d.setDate(d.getDate() + daysAhead); d.setHours(9, 0, 0, 0)
  return d
}

const Clock = ({ size = 18 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
  </svg>
)

export default function DesignScheduleBar({ storeId, variant = 'inline' }: { storeId: string | null; variant?: 'inline' | 'corner' | 'fixed' }) {
  const { draft, loaded } = useDesignDraft(storeId)
  const [open, setOpen] = useState(false)
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  if (!storeId || !loaded) return null

  // after any change of state, the tools load again so they show (and save to) the right version
  const act = async (fn: () => Promise<string | null>) => {
    setBusy(true); setError('')
    const err = await fn()
    if (err) { setError('No se pudo. Inténtalo de nuevo.'); setBusy(false) } else window.location.reload()
  }
  const schedule = (at: Date) => {
    if (Number.isNaN(at.getTime())) return
    if (at.getTime() < Date.now() - 60_000) { setError('Elige una fecha futura'); return }
    act(() => setPublishAt(storeId, at.toISOString()))
  }

  const on = !!draft
  const picked = when || (draft?.publish_at ? toLocalInput(new Date(draft.publish_at)) : '')

  return (
    <div ref={root} className={`ds-clock ds-clock--${variant}`}>
      <button type="button" className={`ds-clock-btn${on ? ' on' : ''}`} onClick={() => setOpen(o => !o)}
        aria-expanded={open} aria-label="Cambios programados" title="Cambios programados">
        <Clock />
        {on && <span className="ds-clock-label">{draft?.publish_at ? nice(draft.publish_at) : 'Borrador'}</span>}
        {on && <span className="ds-clock-dot" />}
      </button>

      {open && (
        <div className="ds-card" role="dialog" aria-label="Cambios programados">
          <div className="ds-card-head">
            <span className={`ds-card-icon${on ? ' on' : ''}`}><Clock size={20} /></span>
            <div>
              <div className="ds-card-title">Cambios programados</div>
              <div className="ds-card-sub">{on ? 'Borrador activo' : 'Desactivado'}</div>
            </div>
          </div>

          {!on ? (
            <>
              <p className="ds-text">Hoy tus cambios de diseño se ven al instante. Si estás preparando un lanzamiento, programa los cambios: se guardan como borrador, tu tienda no se mueve y tú eliges cuándo se publican.</p>
              <button type="button" className="ds-primary" disabled={busy} onClick={() => act(() => startDraft(storeId))}>Empezar a programar</button>
            </>
          ) : (
            <>
              <div className="ds-status">
                <b>Tu tienda sigue como está.</b>{' '}
                {draft?.publish_at ? <>Los cambios saldrán el <b>{nice(draft.publish_at)}</b>.</> : <>Sin fecha: se publican cuando tú lo decidas.</>}
              </div>

              <label className="ds-label">Publicar el</label>
              <div className="ds-chips">
                <button type="button" onClick={() => setWhen(toLocalInput(morning(1)))}>Mañana 9:00</button>
                <button type="button" onClick={() => setWhen(toLocalInput(morning(7)))}>En 1 semana</button>
              </div>
              <input className="ds-input" type="datetime-local" value={picked} min={toLocalInput(new Date())} onChange={e => { setWhen(e.target.value); setError('') }} />
              <div className="ds-actions">
                <button type="button" className="ds-primary" disabled={busy || !picked} onClick={() => schedule(new Date(picked))}>Programar</button>
                {draft?.publish_at && <button type="button" className="ds-ghost" disabled={busy} onClick={() => act(() => setPublishAt(storeId, null))}>Quitar fecha</button>}
              </div>

              <div className="ds-sep" />
              <button type="button" className="ds-go" disabled={busy}
                onClick={() => { if (confirm('Se publica ahora: tus clientes verán todos los cambios ya. ¿Continuar?')) act(() => publishDraft(storeId)) }}>
                Publicar ahora
              </button>
              <button type="button" className="ds-discard" disabled={busy}
                onClick={() => { if (confirm('Se descartan todos los cambios del borrador y tu tienda sigue como está. ¿Continuar?')) act(() => discardDraft(storeId)) }}>
                Descartar cambios
              </button>
              <p className="ds-hint">Cubre colores, logo, banner, página de inicio, modo kiosko y bloques. Pagos, entrega y pedidos siguen siendo inmediatos. La vista previa muestra el borrador.</p>
            </>
          )}
          {error && <div className="ds-error">{error}</div>}
        </div>
      )}
    </div>
  )
}
