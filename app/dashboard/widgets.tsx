'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { supabase } from '../lib/supabase'
import { soldAmount, CXC } from '../lib/cxc'
import { fetchCxcInSales } from '../lib/cxcSetting'
import { useOrdersTick } from '../lib/useOrdersLive'
import { useSedes, fmtMoney, currencySymbol, type Period } from '../lib/globalSedes'

// The live delivery map (same one as the Delivery section), loaded only
// when its widget is on the home
const MapView = dynamic(() => import('./delivery/MapView'), {
  ssr: false,
  loading: () => <div className="dw-map-loading">Cargando mapa…</div>,
})

// The dashboard home's widgets: each one loads its own data for the store
// and renders in a card. The home page (page.tsx) decides which ones show,
// in what order — the owner picks them in "Personalizar".

export type WidgetSize = 'sm' | 'md' | 'lg'
export type WidgetProps = { storeId: string; storeSlug: string }
export type WidgetDef = {
  id: string
  title: string
  desc: string
  size: WidgetSize
  /** sizes the owner can pick for it (default size first) */
  sizes: WidgetSize[]
  icon: React.ReactNode
  Component: (p: WidgetProps) => React.ReactNode
}

const money = (n: number) => `$${n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d }
const daysAgo = (n: number) => { const d = startOfToday(); d.setDate(d.getDate() - n); return d }

// A number that counts up to its value (from 0 the first time, then from
// the previous value when it changes), easing out over ~1 s.
function useCountUp(target: number, ms = 1100): number {
  const [v, setV] = useState(0)
  const from = useRef(0)
  useEffect(() => {
    const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const start = from.current
    if (reduce || start === target) { from.current = target; setV(target); return }
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms)
      const e = 1 - Math.pow(1 - p, 3)
      const cur = start + (target - start) * e
      setV(cur)
      from.current = cur
      if (p < 1) raf = requestAnimationFrame(tick)
      else from.current = target
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return v
}
function Num({ value, money: isMoney }: { value: number; money?: boolean }) {
  const v = useCountUp(value)
  return <>{isMoney ? money(v) : Math.round(v).toLocaleString('en')}</>
}

function Head({ title, meta, href, link }: { title: string; meta?: React.ReactNode; href?: string; link?: string }) {
  return (
    <div className="dh-section-head dw-head">
      <div className="dh-section-title">{title}{meta && <span className="dh-meta">{meta}</span>}</div>
      {href && <Link href={href} className="dh-section-link">{link ?? 'Ver todo'}</Link>}
    </div>
  )
}
function Empty({ children }: { children: React.ReactNode }) {
  return <div className="dw-empty">{children}</div>
}

// ── Resumen (ventas, pedidos, ticket, clientes nuevos) ───────────────────
function Summary({ storeId }: WidgetProps) {
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('day')
  const [s, setS] = useState({ sales: 0, orders: 0, ticket: 0, newCustomers: 0 })
  const tick = useOrdersTick(storeId)
  useEffect(() => {
    let off = false
    ;(async () => {
      const start = startOfToday()
      if (period === 'week') start.setDate(start.getDate() - start.getDay())
      if (period === 'month') start.setDate(1)
      const [{ data }, inSales] = await Promise.all([
        supabase.from('orders').select('total, customer_phone, status, cxc_amount, cxc_collected_at')
          .eq('store_id', storeId).gte('created_at', start.toISOString()),
        fetchCxcInSales(storeId),
      ])
      const ok = (data ?? []).filter(o => o.status !== 'cancelled')
      const sales = ok.reduce((a, o) => a + soldAmount(o, inSales), 0)
      // new = whose phone has no order before this period
      const phones = [...new Set(ok.map(o => o.customer_phone).filter(Boolean))] as string[]
      let newCustomers = 0
      if (phones.length) {
        const { data: before } = await supabase.from('orders').select('customer_phone')
          .eq('store_id', storeId).lt('created_at', start.toISOString()).in('customer_phone', phones.slice(0, 200))
        const seen = new Set((before ?? []).map(o => o.customer_phone))
        newCustomers = phones.filter(p => !seen.has(p)).length
      }
      if (!off) setS({ sales, orders: ok.length, ticket: ok.length ? sales / ok.length : 0, newCustomers })
    })()
    return () => { off = true }
  }, [storeId, period, tick])
  const label = period === 'day' ? 'Hoy' : period === 'week' ? 'Esta semana' : 'Este mes'
  return (
    <>
      <div className="dh-section-head dw-head">
        <div className="dh-section-title">Resumen</div>
        <div className="dw-seg">
          {(['day', 'week', 'month'] as const).map(p => (
            <button key={p} type="button" className={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>
              {p === 'day' ? 'Día' : p === 'week' ? 'Semana' : 'Mes'}
            </button>
          ))}
        </div>
      </div>
      {/* total sales, big, like an account balance */}
      <div className="dw-balance">
        <div className="dw-balance-label">Ventas · {label}</div>
        <div className="dw-balance-value"><Balance value={s.sales} /></div>
      </div>
      <div className="dw-subkpis">
        {[
          { k: 'Pedidos', v: <Num value={s.orders} /> },
          { k: 'Ticket promedio', v: <Num value={s.ticket} money /> },
          { k: 'Clientes nuevos', v: <Num value={s.newCustomers} /> },
        ].map(x => (
          <div key={x.k} className="dw-subkpi">
            <span>{x.k}</span>
            <b>{x.v}</b>
          </div>
        ))}
      </div>
    </>
  )
}

// "$1,234" big with ".56" small, counting up
function Balance({ value, cur = '$' }: { value: number; cur?: string }) {
  const v = useCountUp(value, 1300)
  const whole = Math.floor(v)
  const cents = String(Math.floor((v - whole) * 100 + 1e-6)).padStart(2, '0')
  return <><span className="dw-cur">{cur}</span>{whole.toLocaleString('en')}<span className="dw-cents">.{cents}</span></>
}

// ── Pedidos en curso ─────────────────────────────────────────────────────
const ORDER_STATUS: Record<string, { label: string; color: string }> = {
  pending: { label: 'Nuevo', color: '#F59E0B' },
  confirmed: { label: 'Confirmado', color: '#3B82F6' },
  processing: { label: 'En proceso', color: '#8B5CF6' },
  ready: { label: 'Listo', color: '#10B981' },
}
function ActiveOrders({ storeId }: WidgetProps) {
  const [rows, setRows] = useState<{ id: string; order_number: number | null; customer_name: string; total: number; status: string; created_at: string }[] | null>(null)
  useEffect(() => {
    let off = false
    const load = async () => {
      const { data } = await supabase.from('orders').select('id, order_number, customer_name, total, status, created_at')
        .eq('store_id', storeId).in('status', Object.keys(ORDER_STATUS)).gte('created_at', daysAgo(2).toISOString())
        .order('created_at', { ascending: false }).limit(40)
      if (!off) setRows(data ?? [])
    }
    load()
    const t = setInterval(load, 30000)
    return () => { off = true; clearInterval(t) }
  }, [storeId])
  const counts = Object.keys(ORDER_STATUS).map(k => ({ k, n: (rows ?? []).filter(r => r.status === k).length }))
  return (
    <>
      <Head title="Pedidos en curso" href="/dashboard/pedidos" link="Ir a pedidos" />
      <div className="dw-pills">
        {counts.map(c => (
          <div key={c.k} className="dw-pill">
            <span className="dw-dot" style={{ background: ORDER_STATUS[c.k].color }} />
            <b><Num value={c.n} /></b> {ORDER_STATUS[c.k].label}
          </div>
        ))}
      </div>
      {rows && rows.length === 0 && <Empty>No hay pedidos en curso.</Empty>}
      <div className="dw-list">
        {(rows ?? []).slice(0, 5).map(r => (
          <Link key={r.id} href="/dashboard/pedidos" className="dw-row">
            <span className="dw-row-num">#{r.order_number ?? r.id.slice(0, 5).toUpperCase()}</span>
            <span className="dw-row-name">{r.customer_name || 'Cliente'}</span>
            <span className="dw-badge" style={{ color: ORDER_STATUS[r.status]?.color, background: `${ORDER_STATUS[r.status]?.color}1A` }}>{ORDER_STATUS[r.status]?.label}</span>
            <span className="dw-row-amount">{money(Number(r.total ?? 0))}</span>
          </Link>
        ))}
      </div>
    </>
  )
}

// ── Ventas de la semana (barras por día) ─────────────────────────────────
function SalesWeek({ storeId }: WidgetProps) {
  const [days, setDays] = useState<{ label: string; total: number }[]>([])
  const tick = useOrdersTick(storeId)
  useEffect(() => {
    let off = false
    ;(async () => {
      const [{ data }, inSales] = await Promise.all([
        supabase.from('orders').select('total, created_at, status, cxc_amount, cxc_collected_at')
          .eq('store_id', storeId).gte('created_at', daysAgo(6).toISOString()),
        fetchCxcInSales(storeId),
      ])
      const list = Array.from({ length: 7 }, (_, i) => {
        const d = daysAgo(6 - i)
        return { key: d.toDateString(), label: d.toLocaleDateString('es', { weekday: 'short' }).replace('.', ''), total: 0 }
      })
      for (const o of data ?? []) {
        if (o.status === 'cancelled') continue
        const day = list.find(x => x.key === new Date(o.created_at).toDateString())
        if (day) day.total += soldAmount(o, inSales)
      }
      if (!off) setDays(list)
    })()
    return () => { off = true }
  }, [storeId, tick])
  const max = Math.max(1, ...days.map(d => d.total))
  const sum = days.reduce((a, d) => a + d.total, 0)
  return (
    <>
      <Head title="Ventas de la semana" meta={<Num value={sum} money />} href="/dashboard/analitics" link="Analíticas" />
      <div className="dw-bars">
        {days.map((d, i) => (
          <div key={d.label + i} className="dw-bar-col" title={money(d.total)}>
            <div className="dw-bar-track"><div className={`dw-bar${i === days.length - 1 ? ' today' : ''}`} style={{ height: `${Math.max(3, (d.total / max) * 100)}%` }} /></div>
            <div className="dw-bar-label">{d.label}</div>
          </div>
        ))}
      </div>
    </>
  )
}

// ── Lo más vendido (últimos 30 días) ─────────────────────────────────────
function TopProducts({ storeId }: WidgetProps) {
  const [top, setTop] = useState<{ name: string; qty: number; total: number }[] | null>(null)
  useEffect(() => {
    let off = false
    ;(async () => {
      const { data } = await supabase.from('order_items')
        .select('product_name, quantity, subtotal, orders!inner(store_id, created_at, status)')
        .eq('orders.store_id', storeId).gte('orders.created_at', daysAgo(30).toISOString()).neq('orders.status', 'cancelled')
        .limit(2000)
      const by = new Map<string, { name: string; qty: number; total: number }>()
      for (const it of data ?? []) {
        const name = it.product_name || 'Producto'
        const cur = by.get(name) ?? { name, qty: 0, total: 0 }
        cur.qty += Number(it.quantity ?? 0); cur.total += Number(it.subtotal ?? 0)
        by.set(name, cur)
      }
      if (!off) setTop([...by.values()].sort((a, b) => b.qty - a.qty).slice(0, 5))
    })()
    return () => { off = true }
  }, [storeId])
  const max = Math.max(1, ...(top ?? []).map(t => t.qty))
  return (
    <>
      <Head title="Lo más vendido" meta="30 días" href="/dashboard/productos" link="Productos" />
      {top && top.length === 0 && <Empty>Aún no hay ventas este mes.</Empty>}
      <div className="dh-top-list">
        {(top ?? []).map((p, i) => (
          <div key={p.name} className="dh-top-row">
            <div className="dh-top-rank">0{i + 1}</div>
            <div>
              <div className="dh-top-name">{p.name}</div>
              <div className="dh-top-bar"><div className="dh-top-fill" style={{ width: `${(p.qty / max) * 100}%` }} /></div>
            </div>
            <div className="dh-top-meta"><Num value={p.qty} /><span>vendidos</span></div>
          </div>
        ))}
      </div>
    </>
  )
}

// ── Tiempos de entrega (hoy) ─────────────────────────────────────────────
const BUCKETS = [
  { label: '0–15 min', min: 0, max: 15 },
  { label: '15–30 min', min: 15, max: 30 },
  { label: '30–45 min', min: 30, max: 45 },
  { label: '+45 min', min: 45, max: Infinity },
]
function DeliveryTimes({ storeId }: WidgetProps) {
  const [m, setM] = useState({ driver: [] as number[], instore: [] as number[], total: [] as number[] })
  useEffect(() => {
    let off = false
    const load = async () => {
      const since = startOfToday().toISOString()
      const mins = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000)
      const { data } = await supabase.from('deliveries').select('created_at, delivered_at, driver_id, order:order_id(created_at)')
        .eq('store_id', storeId).not('delivered_at', 'is', null).gte('delivered_at', since)
      const rows = data ?? []
      if (off) return
      setM({
        driver: rows.filter(d => d.driver_id).map(d => mins(d.created_at, d.delivered_at)),
        instore: rows.filter(d => !d.driver_id).map(d => mins(d.created_at, d.delivered_at)),
        total: rows.map(d => {
          const oc = (d.order as unknown as { created_at: string } | null)?.created_at
          return oc ? mins(oc, d.delivered_at) : 0
        }).filter(x => x > 0),
      })
    }
    load()
    const t = setInterval(load, 60000)
    return () => { off = true; clearInterval(t) }
  }, [storeId])
  const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null)
  const all = [...m.driver, ...m.instore]
  const counts = BUCKETS.map(b => all.filter(x => x >= b.min && x < b.max).length)
  const cmax = Math.max(1, ...counts)
  return (
    <>
      <Head title="Tiempos de entrega" meta="hoy" href="/dashboard/analitics" link="Ver detalle" />
      <div className="dw-stats3">
        {[
          { k: 'Delivery', sub: 'con despachador', v: avg(m.driver), n: m.driver.length },
          { k: 'En tienda', sub: 'sin despachador', v: avg(m.instore), n: m.instore.length },
          { k: 'Total', sub: 'pedido a entrega', v: avg(m.total), n: m.total.length },
        ].map(x => (
          <div key={x.k} className="dw-stat">
            <div className="dw-stat-k">{x.k}</div>
            <div className="dw-stat-v">{x.v === null ? '—' : <><Num value={x.v} /><small>min</small></>}</div>
            <div className="dw-stat-sub">{x.sub} · {x.n}</div>
          </div>
        ))}
      </div>
      {all.length === 0 ? <Empty>Sin entregas completadas hoy.</Empty> : (
        <div className="dw-hbars">
          {BUCKETS.map((b, i) => (
            <div key={b.label} className="dw-hbar">
              <span>{b.label}</span>
              <div className="dw-hbar-track"><div style={{ width: `${(counts[i] / cmax) * 100}%` }} /></div>
              <b><Num value={counts[i]} /></b>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

// ── Caja de hoy (por método de pago) ─────────────────────────────────────
const PAY_LABEL: Record<string, string> = {
  pago_movil: 'Pago Móvil', 'pago movil': 'Pago Móvil', zelle: 'Zelle', zinli: 'Zinli', paypal: 'PayPal', usdt: 'USDT',
  efectivo: 'Efectivo', transferencia: 'Transferencia', binance: 'Binance Pay', punto_venta: 'Punto de venta', 'punto de venta': 'Punto de venta',
}
function CashToday({ storeId }: WidgetProps) {
  const [rows, setRows] = useState<{ method: string; total: number; n: number }[] | null>(null)
  const tick = useOrdersTick(storeId)
  useEffect(() => {
    let off = false
    ;(async () => {
      const [{ data }, inSales] = await Promise.all([
        supabase.from('orders').select('payment_method, payment_split, total, status, cxc_amount, cxc_collected_at')
          .eq('store_id', storeId).gte('created_at', startOfToday().toISOString()),
        fetchCxcInSales(storeId),
      ])
      const by = new Map<string, { method: string; total: number; n: number }>()
      for (const o of data ?? []) {
        if (o.status === 'cancelled') continue
        // a mixed payment counts each part under its own method
        const split = o.payment_split as { method: string; amount: number }[] | null
        const parts = split?.length ? split : [{ method: o.payment_method ?? '', amount: Number(o.total ?? 0) }]
        for (const p of parts) {
          if (!inSales && p.method === CXC) continue // still owed
          const name = p.method || 'Sin método'
          const key = name.toLowerCase()
          const cur = by.get(key) ?? { method: PAY_LABEL[key] ?? name, total: 0, n: 0 }
          cur.total += Number(p.amount); cur.n++
          by.set(key, cur)
        }
      }
      if (!off) setRows([...by.values()].sort((a, b) => b.total - a.total))
    })()
    return () => { off = true }
  }, [storeId, tick])
  const sum = (rows ?? []).reduce((a, r) => a + r.total, 0)
  return (
    <>
      <Head title="Caja de hoy" meta={<Num value={sum} money />} href="/dashboard/caja" link="Ir a caja" />
      {rows && rows.length === 0 && <Empty>Aún no hay cobros hoy.</Empty>}
      <div className="dw-list">
        {(rows ?? []).map(r => (
          <div key={r.method} className="dw-row static">
            <span className="dw-row-name">{r.method}</span>
            <span className="dw-row-sub">{r.n} {r.n === 1 ? 'pedido' : 'pedidos'}</span>
            <span className="dw-row-amount"><Num value={r.total} money /></span>
          </div>
        ))}
      </div>
    </>
  )
}

// ── Delivery en vivo ─────────────────────────────────────────────────────
function DeliveryLive({ storeId }: WidgetProps) {
  const [c, setC] = useState({ waiting: 0, ready: 0, route: 0, done: 0 })
  useEffect(() => {
    let off = false
    const load = async () => {
      const { data } = await supabase.from('deliveries').select('status')
        .eq('store_id', storeId).gte('created_at', startOfToday().toISOString())
      const s = (data ?? []).map(d => d.status)
      if (!off) setC({
        waiting: s.filter(x => x === 'pending' || x === 'preparing').length,
        ready: s.filter(x => x === 'ready').length,
        route: s.filter(x => x === 'picked_up').length,
        done: s.filter(x => x === 'delivered').length,
      })
    }
    load()
    const t = setInterval(load, 30000)
    return () => { off = true; clearInterval(t) }
  }, [storeId])
  return (
    <>
      <Head title="Delivery de hoy" href="/dashboard/delivery" link="Ver mapa" />
      <div className="dw-grid2">
        {[
          { k: 'En preparación', v: c.waiting }, { k: 'Listos para salir', v: c.ready },
          { k: 'En camino', v: c.route }, { k: 'Entregados', v: c.done },
        ].map(x => (
          <div key={x.k} className="dw-mini"><b><Num value={x.v} /></b><span>{x.k}</span></div>
        ))}
      </div>
    </>
  )
}

// ── Inventario bajo ──────────────────────────────────────────────────────
function LowStock({ storeId }: WidgetProps) {
  const [rows, setRows] = useState<{ name: string; qty: number; min: number; unit: string }[] | null>(null)
  useEffect(() => {
    let off = false
    ;(async () => {
      const { data: items } = await supabase.from('inv_items').select('id, name, unit, min_stock')
        .eq('store_id', storeId).eq('active', true).gt('min_stock', 0)
      const ids = (items ?? []).map(i => i.id)
      const { data: stock } = ids.length
        ? await supabase.from('inv_stock').select('item_id, qty').eq('store_id', storeId).in('item_id', ids)
        : { data: [] as { item_id: string; qty: number }[] }
      const qty = new Map<string, number>()
      for (const s of stock ?? []) qty.set(s.item_id, (qty.get(s.item_id) ?? 0) + Number(s.qty ?? 0))
      const low = (items ?? []).map(i => ({ name: i.name, qty: qty.get(i.id) ?? 0, min: Number(i.min_stock), unit: i.unit ?? '' }))
        .filter(i => i.qty <= i.min).sort((a, b) => a.qty / a.min - b.qty / b.min)
      if (!off) setRows(low)
    })()
    return () => { off = true }
  }, [storeId])
  return (
    <>
      <Head title="Inventario bajo" meta={rows ? <Num value={rows.length} /> : undefined} href="/dashboard/inventario" link="Inventario" />
      {rows && rows.length === 0 && <Empty>Todo en orden. Ningún artículo bajo el mínimo.</Empty>}
      <div className="dw-list">
        {(rows ?? []).slice(0, 6).map(r => (
          <div key={r.name} className="dw-row static">
            <span className="dw-row-name">{r.name}</span>
            <span className="dw-row-sub">mín. {r.min} {r.unit}</span>
            <span className="dw-row-amount" style={{ color: r.qty <= 0 ? '#DC2626' : '#D97706' }}>{r.qty} {r.unit}</span>
          </div>
        ))}
      </div>
    </>
  )
}

// ── Tu tienda pública ────────────────────────────────────────────────────
function StoreLink({ storeSlug }: WidgetProps) {
  const [copied, setCopied] = useState(false)
  return (
    <>
      <Head title="Tu tienda pública" />
      {storeSlug ? (
        <>
          <button type="button" className="dw-link-box" onClick={() => {
            navigator.clipboard.writeText(`https://lyte-app.com/${storeSlug}`); setCopied(true); setTimeout(() => setCopied(false), 1500)
          }}>
            <span>lyte-app.com/{storeSlug}</span>
            <small>{copied ? 'Copiado ✓' : 'Copiar'}</small>
          </button>
          <div className="dw-actions">
            <Link href={`/${storeSlug}`} target="_blank" className="dw-btn dark">Ver tienda</Link>
            <Link href="/dashboard/canal/vitrina/editor" className="dw-btn">Editar diseño</Link>
          </div>
        </>
      ) : <Empty>Configura tu tienda primero.</Empty>}
    </>
  )
}

// ── Accesos rápidos ──────────────────────────────────────────────────────
function QuickActions() {
  const items = [
    { href: '/dashboard/productos', label: 'Productos' },
    { href: '/dashboard/pedidos', label: 'Ver pedidos' },
    { href: '/dashboard/caja', label: 'Abrir caja' },
    { href: '/dashboard/productos/categorias', label: 'Categorías' },
    { href: '/dashboard/canal/vitrina/editor', label: 'Diseñar vitrina' },
    { href: '/dashboard/delivery', label: 'Delivery' },
  ]
  return (
    <>
      <Head title="Accesos rápidos" />
      <div className="dw-quick">
        {items.map(i => <Link key={i.href} href={i.href} className="dw-quick-btn">{i.label}<span>→</span></Link>)}
      </div>
    </>
  )
}

// ── Mapa de deliverys (en vivo) ──────────────────────────────────────────
type MapDelivery = {
  id: string; customer_name: string; delivery_address: string; status: string
  driver_id: string | null; picked_up_at: string | null
  customer_lat: number | null; customer_lng: number | null
}
type MapDriverLoc = { driver_id: string; lat: number; lng: number; is_sharing: boolean; updated_at: string }
function DeliveryMap({ storeId }: WidgetProps) {
  const [dels, setDels] = useState<MapDelivery[]>([])
  const [drivers, setDrivers] = useState<{ id: string; name: string; avatar_url?: string | null }[]>([])
  const [locs, setLocs] = useState<MapDriverLoc[]>([])
  const [storePos, setStorePos] = useState<[number, number] | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let off = false
    supabase.from('stores').select('store_lat, store_lng').eq('id', storeId).maybeSingle().then(({ data }) => {
      if (!off && data?.store_lat != null && data?.store_lng != null) setStorePos([data.store_lat, data.store_lng])
    })
    const load = async () => {
      const [{ data: d }, { data: dr }, { data: l }] = await Promise.all([
        supabase.from('deliveries').select('id, customer_name, delivery_address, status, driver_id, picked_up_at, customer_lat, customer_lng')
          .eq('store_id', storeId).gte('created_at', startOfToday().toISOString()).limit(300),
        supabase.from('delivery_drivers').select('id, name, avatar_url').eq('store_id', storeId),
        supabase.from('driver_locations').select('*').eq('store_id', storeId),
      ])
      if (off) return
      setDels((d as MapDelivery[]) ?? []); setDrivers(dr ?? []); setLocs((l as MapDriverLoc[]) ?? [])
      setReady(true)
    }
    load()
    // live: new/updated deliveries and drivers moving
    const ch = supabase.channel(`home-map-${storeId}-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries', filter: `store_id=eq.${storeId}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'driver_locations', filter: `store_id=eq.${storeId}` }, payload => {
        const row = payload.new as MapDriverLoc
        if (row?.driver_id) setLocs(prev => (prev.some(x => x.driver_id === row.driver_id) ? prev.map(x => (x.driver_id === row.driver_id ? row : x)) : [...prev, row]))
      })
      .subscribe()
    return () => { off = true; supabase.removeChannel(ch) }
  }, [storeId])
  const name = (id: string | null) => drivers.find(x => x.id === id)?.name ?? null
  const inRoute = dels.filter(d => d.status === 'picked_up')
  const waiting = dels.filter(d => ['pending', 'preparing', 'ready'].includes(d.status)).length
  return (
    <>
      <Head title="Mapa de deliverys" meta="en vivo" href="/dashboard/delivery" link="Abrir mapa" />
      <div className="dw-map-pills">
        <div className="dw-pill"><span className="dw-dot" style={{ background: '#1C1B3A' }} /><b><Num value={inRoute.length} /></b> En camino</div>
        <div className="dw-pill"><span className="dw-dot" style={{ background: '#F59E0B' }} /><b><Num value={waiting} /></b> Por salir</div>
        <div className="dw-pill"><span className="dw-dot" style={{ background: '#15803D' }} /><b><Num value={locs.filter(l => l.is_sharing).length} /></b> Repartidores activos</div>
      </div>
      <div className="dw-map">
        {ready && <MapView
          inRoute={inRoute.map(d => ({ id: d.id, customer_name: d.customer_name, driver_name: name(d.driver_id), driver_id: d.driver_id, picked_up_at: d.picked_up_at }))}
          driverLocations={locs}
          drivers={drivers}
          customerPins={dels.filter(d => d.customer_lat != null && d.customer_lng != null).map(d => ({
            id: d.id, customer_name: d.customer_name, delivery_address: d.delivery_address, status: d.status,
            customer_lat: d.customer_lat!, customer_lng: d.customer_lng!,
          }))}
          mapboxToken={process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? ''}
          fallbackCenter={storePos}
        />}
      </div>
    </>
  )
}

// ── Todas las sedes (ventas de todas las sedes del dueño juntas) ─────────
function AllSedes() {
  const [period, setPeriod] = useState<Period>(1)
  const g = useSedes(period, 60_000)
  const label = period === 1 ? 'Hoy' : period === 7 ? 'Últimos 7 días' : 'Últimos 30 días'
  if (g.loading) return <><Head title="Todas las sedes" /><Empty>Cargando…</Empty></>
  if (g.stores.length < 2) {
    return (
      <>
        <Head title="Todas las sedes" href="/dashboard/tienda/nueva" link="Crear sede" />
        <Empty>Aún tienes una sola sede. Cuando crees otra, aquí verás todas juntas.</Empty>
      </>
    )
  }
  const totals = [...g.totals.entries()]
  const [mainCur, main] = totals[0] ?? ['USD', { sold: 0, orders: 0 }]
  const share = (s: { currency: string; sold: number }) => {
    const t = g.totals.get(s.currency)?.sold ?? 0
    return t > 0 ? (s.sold / t) * 100 : 0
  }
  return (
    <>
      <div className="dh-section-head dw-head">
        <div className="dh-section-title">Todas las sedes<span className="dh-meta">{g.stores.length} sedes</span></div>
        <div className="dw-seg">
          {([1, 7, 30] as const).map(p => (
            <button key={p} type="button" className={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>{p === 1 ? 'Hoy' : `${p} d`}</button>
          ))}
        </div>
      </div>
      <div className="dw-balance">
        <div className="dw-balance-label">Ventas · {label}</div>
        <div className="dw-balance-value"><Balance value={main.sold} cur={currencySymbol(mainCur)} /></div>
        {totals.slice(1).map(([cur, t]) => <div key={cur} className="dw-sedes-extra">+ {fmtMoney(cur, t.sold, 'en')}</div>)}
      </div>
      <div className="dw-subkpis dw-subkpis--4">
        {[
          { k: 'Pedidos', v: <Num value={g.orderTotal} /> },
          { k: 'Ticket prom.', v: <>{fmtMoney(mainCur, main.orders ? main.sold / main.orders : 0, 'en')}</> },
          { k: 'En cola', v: <Num value={g.queueTotal} /> },
          { k: 'Abiertas', v: <>{g.openCount}/{g.sedes.length}</> },
        ].map(x => (
          <div key={x.k} className="dw-subkpi"><span>{x.k}</span><b>{x.v}</b></div>
        ))}
      </div>
      <div className="dw-sedes-list">
        {g.sedes.map(s => (
          <div key={s.id} className="dw-sede">
            <i className="dw-sede-dot" style={{ background: s.color }} />
            <div className="dw-sede-main">
              <div className="dw-sede-name">
                {s.name}
                <span className={`dw-sede-state ${s.open ? 'open' : 'closed'}`}>{s.open ? 'Abierta' : 'Cerrada'}</span>
                {s.inQueue > 0 && <span className="dw-sede-queue">{s.inQueue} en cola</span>}
              </div>
              <div className="dw-sede-bar"><span style={{ width: `${share(s)}%`, background: s.color }} /></div>
            </div>
            <div className="dw-sede-amt"><b>{fmtMoney(s.currency, s.sold, 'en')}</b><small>{s.orders} {s.orders === 1 ? 'pedido' : 'pedidos'}</small></div>
          </div>
        ))}
      </div>
      <Link href="/dashboard/global" className="dw-sedes-more">Ver vista global →</Link>
    </>
  )
}

const I = (d: React.ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>

export const WIDGETS: WidgetDef[] = [
  { id: 'summary', title: 'Resumen', desc: 'Ventas, pedidos, ticket promedio y clientes nuevos del día, la semana o el mes.', size: 'lg', sizes: ['lg', 'md'], icon: I(<><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>), Component: Summary },
  { id: 'all-sedes', title: 'Todas las sedes', desc: 'Las ventas, los pedidos y la cola de todas tus sedes juntas, con cada una al lado de las otras.', size: 'lg', sizes: ['lg', 'md', 'sm'], icon: I(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3a14 14 0 010 18M12 3a14 14 0 000 18" /></>), Component: AllSedes },
  { id: 'active-orders', title: 'Pedidos en curso', desc: 'Los pedidos nuevos, en proceso y listos, al momento.', size: 'md', sizes: ['md', 'lg', 'sm'], icon: I(<><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" /><path d="M3 6h18" /></>), Component: ActiveOrders },
  { id: 'sales-week', title: 'Ventas de la semana', desc: 'Lo que vendiste cada día de los últimos 7 días.', size: 'md', sizes: ['md', 'lg', 'sm'], icon: I(<><rect x="3" y="12" width="4" height="8" rx="1" /><rect x="10" y="7" width="4" height="13" rx="1" /><rect x="17" y="3" width="4" height="17" rx="1" /></>), Component: SalesWeek },
  { id: 'top-products', title: 'Lo más vendido', desc: 'Tus 5 productos estrella de los últimos 30 días.', size: 'md', sizes: ['md', 'lg', 'sm'], icon: I(<path d="M12 2l3 6.5 7 .9-5.1 4.8 1.3 7L12 17.8 5.8 21.2l1.3-7L2 9.4l7-.9z" />), Component: TopProducts },
  { id: 'cash-today', title: 'Caja de hoy', desc: 'Cuánto entró hoy por cada método de pago.', size: 'md', sizes: ['md', 'lg', 'sm'], icon: I(<><rect x="2.5" y="5.5" width="19" height="13" rx="2" /><path d="M2.5 10h19" /></>), Component: CashToday },
  { id: 'delivery-times', title: 'Tiempos de entrega', desc: 'Cuánto tardan tus entregas de hoy.', size: 'md', sizes: ['md', 'lg'], icon: I(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>), Component: DeliveryTimes },
  { id: 'delivery-map', title: 'Mapa de deliverys', desc: 'El mapa en vivo con tus repartidores y las entregas de hoy.', size: 'lg', sizes: ['lg', 'md'], icon: I(<><path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z" /><path d="M9 4v14M15 6v14" /></>), Component: DeliveryMap },
  { id: 'delivery-live', title: 'Delivery de hoy', desc: 'Entregas en preparación, listas, en camino y entregadas.', size: 'sm', sizes: ['sm', 'md'], icon: I(<><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="17.5" r="1.6" /><circle cx="17" cy="17.5" r="1.6" /></>), Component: DeliveryLive },
  { id: 'low-stock', title: 'Inventario bajo', desc: 'Artículos por debajo de su stock mínimo.', size: 'md', sizes: ['md', 'lg', 'sm'], icon: I(<><path d="M21 8l-9-5-9 5 9 5 9-5z" /><path d="M3 8v8l9 5 9-5V8" /></>), Component: LowStock },
  { id: 'store-link', title: 'Tu tienda pública', desc: 'El enlace de tu tienda para copiar, verla o editar su diseño.', size: 'sm', sizes: ['sm', 'md'], icon: I(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>), Component: StoreLink },
  { id: 'quick-actions', title: 'Accesos rápidos', desc: 'Atajos a lo que más usas.', size: 'sm', sizes: ['sm', 'md'], icon: I(<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />), Component: QuickActions },
]

export const DEFAULT_WIDGETS = ['summary', 'active-orders', 'sales-week', 'top-products', 'cash-today', 'store-link']
