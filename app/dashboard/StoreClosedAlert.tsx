'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { supabase } from '../lib/supabase'
import { useLyteSound } from '../lib/useLyteSound'
import { storeOpenState, type CloseSettings, type OperatingHours } from '../lib/storeHours'

type Closed = { reason: 'manual' | 'schedule'; by: string | null; at: string | null }
type Snapshot = { closed: Closed | null; lastBy: string | null; lastAt: string | null }

const when = (iso: string) => new Date(iso).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// Tells the owner, in every dashboard screen, that the store is closed and who closed it
// ("Tienda cerrada por María"), and flashes a notice when that changes while the dashboard is open.
export default function StoreClosedAlert({ storeId }: { storeId: string }) {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const last = useRef<{ manualClosed: boolean; at: string | null } | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { play } = useLyteSound()

  const load = useCallback(async () => {
    const { data } = await supabase.from('stores').select('checkout_settings, operating_hours').eq('id', storeId).maybeSingle()
    if (!data) return
    const cs = (data.checkout_settings ?? {}) as CloseSettings & { storeClosedBy?: string; storeClosedAt?: string }
    const state = storeOpenState(cs, data.operating_hours as OperatingHours | null)
    const by = cs.storeClosedBy ?? null
    const at = cs.storeClosedAt ?? null
    const manualClosed = !state.open && state.reason === 'manual'
    setSnap({ closed: state.open ? null : { reason: state.reason, by, at }, lastBy: by, lastAt: at })

    // a change by hand while the dashboard is open (not the first read): say who did it
    const before = last.current
    last.current = { manualClosed, at }
    if (before && at && before.at !== at && before.manualClosed !== manualClosed) {
      setToast(`${manualClosed ? 'Tienda cerrada' : 'Tienda abierta'} por ${by ?? 'Caja'}`)
      play()
      if (toastTimer.current) clearTimeout(toastTimer.current)
      toastTimer.current = setTimeout(() => setToast(null), 8000)
    }
  }, [storeId, play])

  useEffect(() => {
    const first = setTimeout(load, 0)
    const id = setInterval(load, 20_000)
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    // instant when the table's realtime is on; otherwise the check above covers it
    const channel = supabase
      .channel(`store-open-${storeId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'stores', filter: `id=eq.${storeId}` }, () => load())
      .subscribe()
    return () => {
      clearTimeout(first)
      clearInterval(id)
      window.removeEventListener('focus', onFocus)
      supabase.removeChannel(channel)
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [storeId, load])

  const closed = snap?.closed
  return (
    <>
      {closed && (
        <div className="db-closed-banner" role="status">
          <span className="db-closed-dot" aria-hidden="true" />
          <span className="db-closed-text">
            <strong>Tienda cerrada</strong>
            {closed.reason === 'manual' ? <> por <b>{closed.by ?? 'Caja'}</b></> : ' por horario'}
            {closed.reason === 'manual' && closed.at ? ` · ${when(closed.at)}` : ''}
            {' · no recibe pedidos'}
          </span>
          <Link href="/dashboard/caja" className="db-closed-link">Ver en Caja</Link>
        </div>
      )}
      {toast && (
        <div className="db-order-toast" role="status">
          <div className="db-toast-bell">
            <svg viewBox="0 0 20 20" fill="currentColor" width="18" height="18">
              <path d="M10 2a6 6 0 00-6 6c0 4.5-2 6-2 6h16s-2-1.5-2-6a6 6 0 00-6-6zM8.7 17a1.5 1.5 0 002.6 0H8.7z" />
            </svg>
          </div>
          <div className="db-toast-body">
            <div className="db-toast-title">{toast}</div>
            {snap?.lastAt && <div className="db-toast-sub">{when(snap.lastAt)}</div>}
          </div>
          <button className="db-toast-close" onClick={() => setToast(null)} aria-label="Cerrar">
            <svg viewBox="0 0 20 20" fill="currentColor" width="11" height="11">
              <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>
        </div>
      )}
    </>
  )
}
