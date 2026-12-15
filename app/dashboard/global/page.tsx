'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { useDashboardStore } from '../../lib/DashboardStoreProvider'
import { useSedes, fmtMoney as fmt, agoText as ago, type Period } from '../../lib/globalSedes'
import LyteLeafLoader from '../../components/LyteLeafLoader'
import './global.css'

// The global dashboard: every sede (store and branch) of the owner side by side, with what they sell,
// what is in each queue now, and the best sellers of all of them together.

type Top = { product_name: string; qty: number; total: number }

const PERIODS: { id: Period; label: string }[] = [{ id: 1, label: 'Hoy' }, { id: 7, label: '7 días' }, { id: 30, label: '30 días' }]

export default function GlobalDashboard() {
  const { user } = useAuth()
  const router = useRouter()
  const { setActiveStoreId } = useDashboardStore()
  const [period, setPeriod] = useState<Period>(7)
  const { stores, sedes, totals, rows, days, error, loading, orderTotal, queueTotal, openCount } = useSedes(period)
  const [top, setTop] = useState<Top[] | null>(null)

  // the best sellers follow the period
  useEffect(() => {
    if (!user || loading) return
    let alive = true
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTop(null)
    supabase.rpc('owner_top_products', { p_days: period }).then(({ data }) => {
      if (alive) setTop(((data ?? []) as Top[]).map(t => ({ ...t, qty: Number(t.qty), total: Number(t.total) })))
    })
    return () => { alive = false }
  }, [user, loading, period])

  const chart = useMemo(() => {
    const byDay = days.map(d => {
      const parts = sedes.map(s => ({ id: s.id, name: s.name, color: s.color, v: (rows ?? []).filter(r => r.store_id === s.id && String(r.day).slice(0, 10) === d).reduce((a, r) => a + r.sold, 0) }))
      return { day: d, total: parts.reduce((a, p) => a + p.v, 0), parts }
    })
    return { byDay, max: Math.max(1, ...byDay.map(d => d.total)) }
  }, [days, sedes, rows])

  if (loading) return <div className="gl-center"><LyteLeafLoader size={40} /></div>

  if (stores.length < 2) {
    return (
      <div className="gl-page">
        <div className="gl-title">Vista global</div>
        <div className="gl-card gl-empty">
          <p>Esta vista junta todas tus sedes. Por ahora tienes una sola.</p>
          <Link href="/dashboard/tienda/nueva" className="gl-btn">Crear otra sede</Link>
        </div>
      </div>
    )
  }
  if (error) return <div className="gl-page"><div className="gl-card gl-empty">{error}</div></div>

  const multiCurrency = totals.size > 1
  const maxTop = Math.max(1, ...(top ?? []).map(t => t.total))

  return (
    <div className="gl-page">
      <div className="gl-head">
        <div>
          <div className="gl-title">Vista global</div>
          <div className="gl-sub">Todas tus sedes juntas: ventas, pedidos y lo que hay en cola ahora.</div>
        </div>
        <div className="gl-pills">
          {PERIODS.map(p => (
            <button key={p.id} type="button" className={`gl-pill${period === p.id ? ' on' : ''}`} onClick={() => setPeriod(p.id)}>{p.label}</button>
          ))}
        </div>
      </div>

      <div className="gl-kpis">
        <div className="gl-card gl-kpi gl-kpi--main">
          <div className="gl-kpi-label">Ventas · {PERIODS.find(p => p.id === period)?.label.toLowerCase()}</div>
          {[...totals.entries()].map(([cur, t]) => <div key={cur} className="gl-kpi-value">{fmt(cur, t.sold)}</div>)}
        </div>
        <div className="gl-card gl-kpi"><div className="gl-kpi-label">Pedidos</div><div className="gl-kpi-value">{orderTotal.toLocaleString('es')}</div></div>
        <div className="gl-card gl-kpi">
          <div className="gl-kpi-label">Ticket promedio</div>
          {[...totals.entries()].map(([cur, t]) => <div key={cur} className="gl-kpi-value">{t.orders ? fmt(cur, t.sold / t.orders) : fmt(cur, 0)}</div>)}
        </div>
        <div className="gl-card gl-kpi"><div className="gl-kpi-label">En cola ahora</div><div className="gl-kpi-value">{queueTotal}</div></div>
        <div className="gl-card gl-kpi"><div className="gl-kpi-label">Sedes abiertas</div><div className="gl-kpi-value">{openCount}<span>/{sedes.length}</span></div></div>
      </div>
      {multiCurrency && <div className="gl-note">Tus sedes venden en más de una moneda: los totales se muestran por separado, sin convertir.</div>}

      {period > 1 && (
        <div className="gl-card">
          <div className="gl-card-title">Ventas por día</div>
          <div className="gl-chart">
            {chart.byDay.map(d => (
              <div key={d.day} className="gl-chart-col" title={`${d.day}: ${d.total.toFixed(2)}`}>
                <div className="gl-chart-bar" style={{ height: `${Math.max(2, (d.total / chart.max) * 100)}%` }}>
                  {d.parts.filter(p => p.v > 0).map(p => <span key={p.id} style={{ flex: p.v, background: p.color }} />)}
                </div>
                <div className="gl-chart-label">{period === 7 ? d.day.slice(5) : (Number(d.day.slice(8)) % 5 === 0 ? d.day.slice(5) : '')}</div>
              </div>
            ))}
          </div>
          <div className="gl-legend">
            {sedes.map(s => <span key={s.id}><i style={{ background: s.color }} />{s.name}</span>)}
          </div>
        </div>
      )}

      <div className="gl-card">
        <div className="gl-card-title">Sedes</div>
        <div className="gl-table">
          <div className="gl-row gl-row--head">
            <span>Sede</span><span>Estado</span><span>Ventas</span><span>% del total</span><span>Pedidos</span><span>Ticket prom.</span><span>En cola</span><span>Último pedido</span><span />
          </div>
          {sedes.map(s => {
            const total = totals.get(s.currency)?.sold ?? 0
            const share = total > 0 ? (s.sold / total) * 100 : 0
            return (
              <div key={s.id} className="gl-row">
                <span className="gl-sede">
                  <i className="gl-dot" style={{ background: s.color }} />
                  <span>
                    <b>{s.name}</b>
                    <small>{s.parent ? `sucursal de ${s.parent}` : 'sede principal'}</small>
                  </span>
                </span>
                <span data-l="Estado"><span className={`gl-badge ${s.open ? 'open' : 'closed'}`}>{s.open ? 'Abierta' : 'Cerrada'}</span></span>
                <span data-l="Ventas"><b>{fmt(s.currency, s.sold)}</b></span>
                <span data-l="% del total" className="gl-share"><span className="gl-share-bar"><span style={{ width: `${share}%`, background: s.color }} /></span>{share.toFixed(0)}%</span>
                <span data-l="Pedidos">{s.orders}</span>
                <span data-l="Ticket prom.">{s.orders ? fmt(s.currency, s.ticket) : '—'}</span>
                <span data-l="En cola" className={s.inQueue > 0 ? 'gl-queue' : ''}>{s.inQueue}</span>
                <span data-l="Último pedido">{ago(s.lastOrder)}</span>
                <span><button type="button" className="gl-link" onClick={() => { setActiveStoreId(s.id); router.push('/dashboard') }}>Abrir</button></span>
              </div>
            )
          })}
        </div>
      </div>

      <div className="gl-card">
        <div className="gl-card-title">Lo más vendido en todas las sedes</div>
        {top === null ? <div className="gl-sub">Cargando…</div> : top.length === 0 ? <div className="gl-sub">Todavía no hay ventas en este período.</div> : (
          <div className="gl-top">
            {top.map((t, i) => (
              <div key={t.product_name} className="gl-top-row">
                <span className="gl-top-n">{i + 1}</span>
                <span className="gl-top-name">{t.product_name}<small>{t.qty.toLocaleString('es')} vendidos</small></span>
                <span className="gl-top-bar"><span style={{ width: `${(t.total / maxTop) * 100}%` }} /></span>
                <span className="gl-top-total">{multiCurrency ? t.total.toLocaleString('es', { maximumFractionDigits: 0 }) : fmt([...totals.keys()][0] ?? 'USD', t.total)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
