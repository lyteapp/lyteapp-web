'use client'

import { useState } from 'react'
import { useDesignDraft, startDraft, setPublishAt, publishDraft, discardDraft } from '../../lib/designDraft'
import './designSchedule.css'

// Shown at the top of the design tools. Off: changes are immediate, as always, with an option to schedule
// them instead. On (a draft exists): the changes wait, and the owner picks when they go live.

const pad = (n: number) => String(n).padStart(2, '0')
const toLocalInput = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const nowLocalInput = () => toLocalInput(new Date().toISOString())
const nice = (iso: string) => new Date(iso).toLocaleString('es', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function DesignScheduleBar({ storeId, floating = false }: { storeId: string | null; floating?: boolean }) {
  const { draft, loaded } = useDesignDraft(storeId)
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)

  if (!storeId || !loaded) return null

  // after any change of state, the tools load again so they show (and save to) the right version
  const done = (err: string | null) => { if (err) { setError('No se pudo. Inténtalo de nuevo.'); setBusy(false) } else window.location.reload() }
  const act = async (fn: () => Promise<string | null>) => { setBusy(true); setError(''); done(await fn()) }

  const cls = `ds-bar${floating ? ' ds-bar--floating' : ''}`

  if (!draft) {
    return (
      <div className={`${cls} ds-bar--off`}>
        <span>Tus cambios de diseño se ven al instante en tu tienda.</span>
        <button type="button" className="ds-link" disabled={busy}
          onClick={() => {
            if (confirm('Programar cambios: lo que cambies en el diseño se guarda como borrador y NO se ve en tu tienda hasta que lo publiques (el día y la hora que elijas, o cuando tú quieras).\n\nSirve para preparar un lanzamiento sin que tus clientes vean los cambios a medias. ¿Empezar?')) act(() => startDraft(storeId))
          }}>
          Programar cambios
        </button>
        {error && <span className="ds-error">{error}</span>}
      </div>
    )
  }

  return (
    <div className={`${cls} ds-bar--on`}>
      <div className="ds-main">
        <strong>Cambios programados</strong>
        <span>
          Lo que cambies no se ve en tu tienda todavía.{' '}
          {draft.publish_at
            ? <>Se publica el <b>{nice(draft.publish_at)}</b>.</>
            : <>Sin fecha: se publica cuando tú lo decidas.</>}
        </span>
        <button type="button" className="ds-link" onClick={() => setOpen(o => !o)}>{open ? 'Cerrar' : 'Opciones'}</button>
      </div>
      {open && (
        <div className="ds-panel">
          <div className="ds-row">
            <label>Publicar el
              <input type="datetime-local" value={when || toLocalInput(draft.publish_at)} min={nowLocalInput()} onChange={e => setWhen(e.target.value)} />
            </label>
            <button type="button" className="ds-btn" disabled={busy || !(when || draft.publish_at)}
              onClick={() => {
                const v = when || toLocalInput(draft.publish_at)
                const at = new Date(v)
                if (!v || Number.isNaN(at.getTime())) return
                if (at.getTime() < Date.now() - 60_000) { setError('Elige una fecha futura'); return }
                act(() => setPublishAt(storeId, at.toISOString()))
              }}>
              Programar
            </button>
            {draft.publish_at && <button type="button" className="ds-btn ds-btn--ghost" disabled={busy} onClick={() => act(() => setPublishAt(storeId, null))}>Quitar fecha</button>}
          </div>
          <div className="ds-row">
            <button type="button" className="ds-btn ds-btn--go" disabled={busy}
              onClick={() => { if (confirm('Se publica ahora: tus clientes verán todos los cambios ya. ¿Continuar?')) act(() => publishDraft(storeId)) }}>
              Publicar ahora
            </button>
            <button type="button" className="ds-btn ds-btn--danger" disabled={busy}
              onClick={() => { if (confirm('Se descartan todos los cambios del borrador y tu tienda sigue como está. ¿Continuar?')) act(() => discardDraft(storeId)) }}>
              Descartar cambios
            </button>
          </div>
          <div className="ds-hint">
            Cubre el diseño: colores, logo, banner, página de inicio, modo kiosko y bloques. Los ajustes de pagos, entrega y pedidos siguen siendo inmediatos.
            La vista previa de estas pantallas muestra el borrador.
          </div>
        </div>
      )}
      {error && <div className="ds-error">{error}</div>}
    </div>
  )
}
