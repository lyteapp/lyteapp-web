'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { useDashboardStore } from '../../lib/DashboardStoreProvider'
import { storeOpenState, type CloseSettings, type OperatingHours } from '../../lib/storeHours'
import LyteLeafLoader from '../../components/LyteLeafLoader'
import './global.css'

// The global dashboard: every sede (store and branch) of the owner side by side, with what they sell,
// what is in each queue now, and the best sellers of all of them together.

type DayRow = { store_id: string; day: string; orders: number; sold: number }
type Live = { store_id: string; in_queue: number; last_order_at: string | null }
type StoreInfo = { id: string; store_currency: string | null; checkout_settings: CloseSettings | null; operating_hours: OperatingHours | null }
type Top = { product_name: string; qty: number; total: number }
type Period = 1 | 7 | 30

const PERIODS: { id: Period; label: string }[] = [{ id: 1, label: 'Hoy' }, { id: 7, label: '7 días' }, { id: 30, label: '30 días' }]
const COLORS = ['#1C1B3A', '#9AB7FD', '#34336B', '#F59E0B', '#10B981', '#EF4444', '#8B5CF6', '#0EA5E9']
const SYMBOL: Record<string, string> = { USD: '$', EUR: '€' }

const caracasToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const fmt = (cur: string, n: number) => `${SYMBOL[cur] ?? `${cur} `}${n.toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const ago = (iso: string | null) => {
  if (!iso) return 'sin pedidos'
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000)
  if (m < 1) return 'ahora'
  if (m < 60) return `hace ${m} min`
  const h = Math.floor(m / 60)
  return h < 24 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} d`
}

export default function GlobalDashboard() {
  const { user } = useAuth()
  const router = useRouter()
  const { stores, setActiveStoreId, loading: storesLoading } = useDashboardStore()
  const [period, setPeriod] = useState<Period>(7)
  const [rows, setRows] = useState<DayRow[] | null>(null)
  const [live, setLive] = useState<Live[]>([])
  const [info, setInfo] = useState<StoreInfo[]>([])
  const [top, setTop] = useState<Top[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!user || storesLoading) return
    let alive = true
    ;(async () => {
      const [sales, status, meta] = await Promise.all([
        supabase.rpc('owner_sales_by_day', { p_days: 30 }),
        supabase.rpc('owner_live_status'),
        supabase.from('stores').select('id, store_currency, checkout_settings, operating_hours').eq('owner_id', user.id),
      ])
      if (!alive) return
      if (sales.error) { setError('No se pudieron cargar las ventas'); return }
      setRows((sales.data ?? []).map((r: DayRow) => ({ ...r, sold: Number(r.sold), orders: Number(r.orders) })))
      setLive((status.data ?? []) as Live[])
      setInfo((meta.data ?? []) as StoreInfo[])
    })()
    return () => { alive = false }
  }, [user, storesLoading])

  // the best sellers follow the period
  useEffect(() => {
    if (!user || storesLoading) return
    let alive = true
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTop(null)
    supabase.rpc('owner_top_products', { p_days: period }).then(({ data }) => {
      if (alive) setTop(((data ?? []) as Top[]).map(t => ({ ...t, qty: Number(t.qty), total: Number(t.total) })))
    })
    return () => { alive = false }
  }, [user, storesLoading, period])

  const today = caracasToday()
  const days = useMemo(() => Array.from({ length: period }, (_, i) => shiftDay(today, i - (period - 1))), [today, period])

  const sedes = useMemo(() => {
    const color = new Map(stores.map((s, i) => [s.id, COLORS[i % COLORS.length]]))
    const infoOf = new Map(info.map(i => [i.id, i]))
    const liveOf = new Map(live.map(l => [l.store_id, l]))
    const inPeriod = (rows ?? []).filter(r => days.includes(String(r.day).slice(0, 10)))
    return stores.map(s => {
      const mine = inPeriod.filter(r => r.store_id === s.id)
      const i = infoOf.get(s.id)
      const orders = mine.reduce((a, r) => a + r.orders, 0)
      const sold = mine.reduce((a, r) => a + r.sold, 0)
      return {
        ...s, color: color.get(s.id) ?? COLORS[0],
        currency: i?.store_currency ?? 'USD',
        open: i ? storeOpenState(i.checkout_settings, i.operating_hours).open : true,
        orders, sold, ticket: orders ? sold / orders : 0,
        inQueue: liveOf.get(s.id)?.in_queue ?? 0, lastOrder: liveOf.get(s.id)?.last_order_at ?? null,
        parent: s.parent_store_id ? stores.find(p => p.id === s.parent_store_id)?.name ?? null : null,
      }
    }).sort((a, b) => b.sold - a.sold)
  }, [stores, info, live, rows, days])

  // totals by currency (sedes in different currencies are never added together)
  const totals = useMemo(() => {
    const by = new Map<string, { sold: number; orders: number }>()
    for (const s of sedes) {
      const t = by.get(s.currency) ?? { sold: 0, orders: 0 }
      t.sold += s.sold; t.orders += s.orders
      by.set(s.currency, t)
    }
    return by
  }, [sedes])
  const orderTotal = sedes.reduce((a, s) => a + s.orders, 0)
  const queueTotal = sedes.reduce((a, s) => a + s.inQueue, 0)
  const openCount = sedes.filter(s => s.open).length

  const chart = useMemo(() => {
    const byDay = days.map(d => {
      const parts = sedes.map(s => ({ id: s.id, name: s.name, color: s.color, v: (rows ?? []).filter(r => r.store_id === s.id && String(r.day).slice(0, 10) === d).reduce((a, r) => a + r.sold, 0) }))
      return { day: d, total: parts.reduce((a, p) => a + p.v, 0), parts }
    })
    return { byDay, max: Math.max(1, ...byDay.map(d => d.total)) }
  }, [days, sedes, rows])

  if (storesLoading || (!rows && !error)) return <div className="gl-center"><LyteLeafLoader size={40} /></div>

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
