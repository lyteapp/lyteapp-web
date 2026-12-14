'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { supabase } from '../../lib/supabase'
import { useDashboardStore } from '../../lib/DashboardStoreProvider'
import './caja.css'
import LyteLeafLoader from '../../components/LyteLeafLoader'
import { salesSummary } from '../../lib/cxc'
import { cashHandlingText, type CashHandling } from '../../lib/cashShift'
import StoreOpenControl from '../StoreOpenControl'
import CashControl from './CashControl'
import { getCurrencyInfo } from './payMethods'
import { exportCajaPagos } from './exportPagos'

type Order = {
  id: string
  customer_name: string
  customer_phone: string
  payment_method: string | null
  payment_proof_url: string | null
  payment_verified_by: string | null
  payment_split?: { method: string; amount: number }[] | null
  payment_modified_by?: string | null
  payment_modified_at?: string | null
  payment_note?: string | null
  payment_note_by?: string | null
  cash_handling?: CashHandling | null
  /** accounts receivable (CXC): what is owed, who set it and when */
  cxc_amount?: number | null
  cxc_by?: string | null
  cxc_at?: string | null
  cxc_collected_at?: string | null
  cxc_collected_by?: string | null
  cxc_collected_method?: string | null
  order_number?: number | null
  total: number
  status: string
  created_at: string
}

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

function CalendarPicker({ from, to, onChange }: {
  from: Date
  to: Date
  onChange: (from: Date, to: Date) => void
}) {
  const [viewYear, setViewYear]   = useState(from.getFullYear())
  const [viewMonth, setViewMonth] = useState(from.getMonth())
  const [picking, setPicking]     = useState<Date | null>(null)
  const today = startOfDay(new Date())

  function prevMonth() {
    if (viewMonth === 0) { setViewYear(y => y - 1); setViewMonth(11) }
    else setViewMonth(m => m - 1)
  }
  function nextMonth() {
    const canGo = viewYear < today.getFullYear() || (viewYear === today.getFullYear() && viewMonth < today.getMonth())
    if (!canGo) return
    if (viewMonth === 11) { setViewYear(y => y + 1); setViewMonth(0) }
    else setViewMonth(m => m + 1)
  }

  function handleDay(date: Date) {
    if (!picking) {
      setPicking(date)
    } else {
      const [a, b] = date.getTime() < picking.getTime() ? [date, picking] : [picking, date]
      onChange(a, b)
      setPicking(null)
    }
  }

  const firstDow  = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7
  const daysInMo  = new Date(viewYear, viewMonth + 1, 0).getDate()
  const cells: (number | null)[] = [...Array(firstDow).fill(null), ...Array.from({ length: daysInMo }, (_, i) => i + 1)]
  const monthLabel = new Date(viewYear, viewMonth, 1).toLocaleDateString('es', { month: 'long', year: 'numeric' })
  const canGoNext  = viewYear < today.getFullYear() || (viewYear === today.getFullYear() && viewMonth < today.getMonth())

  return (
    <div className="cx-calendar">
      <div className={`cx-cal-hint${picking ? ' cx-cal-hint--picking' : ''}`}>
        {picking
          ? `Desde ${picking.toLocaleDateString('es', { day: 'numeric', month: 'long' })} — elige el dia final`
          : 'Elige el primer dia del rango'}
      </div>
      <div className="cx-cal-nav">
        <button className="cx-cal-nav-btn" onClick={prevMonth}>‹</button>
        <span className="cx-cal-month">{monthLabel}</span>
        <button className="cx-cal-nav-btn" onClick={nextMonth} disabled={!canGoNext} style={{ opacity: canGoNext ? 1 : 0.3 }}>›</button>
      </div>
      <div className="cx-cal-dow">
        {['L','M','M','J','V','S','D'].map((d, i) => <span key={i}>{d}</span>)}
      </div>
      <div className="cx-cal-grid">
        {cells.map((day, i) => {
          if (!day) return <span key={i} />
          const date = startOfDay(new Date(viewYear, viewMonth, day))
          const isFuture = date > today
          let cls = 'cx-cal-day'
          if (picking) {
            if (date.getTime() === picking.getTime()) cls += ' cx-cal-day--picking'
            else if (date.getTime() === today.getTime()) cls += ' cx-cal-day--today'
          } else {
            const isStart = date.getTime() === from.getTime()
            const isEnd   = date.getTime() === to.getTime()
            const inRange = date > from && date < to
            if (isStart || isEnd)  cls += ' cx-cal-day--sel'
            else if (inRange)      cls += ' cx-cal-day--in-range'
            else if (date.getTime() === today.getTime()) cls += ' cx-cal-day--today'
          }
          return (
            <button key={i} disabled={isFuture} onClick={() => handleDay(date)} className={cls}>
              {day}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function whatsappUrl(phone: string) {
  let num = phone.replace(/[^\d]/g, '')
  if (num.startsWith('0')) num = '58' + num.slice(1)
  return `https://wa.me/${num}`
}

export default function CajaPage() {
  const { storeId, store } = useDashboardStore()

  // Config state
  const [loading, setLoading]       = useState(true)
  const [checkoutSettings, setCheckoutSettings] = useState<Record<string, unknown>>({})
  const [cajeras, setCajeras]       = useState<{ id: string; name: string; pin: string }[]>([])
  const [newName, setNewName]       = useState('')
  const [newPin, setNewPin]         = useState('')
  const [cajerasSaving, setCajerasSaving] = useState(false)
  const [copied, setCopied]         = useState(false)
  const [showQr, setShowQr]         = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [toast, setToast]           = useState<string | null>(null)
  const toastRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Orders state
  const [orders, setOrders]         = useState<Order[]>([])
  // accounts receivable still open, whatever their date
  const [cxcOpen, setCxcOpen]       = useState<Order[]>([])
  const [cxcHidden, setCxcHidden]   = useState(() => {
    try { return localStorage.getItem('lyte-db-cxc-hidden') === '1' } catch { return false }
  })
  function toggleCxcHidden() {
    setCxcHidden(h => {
      try { localStorage.setItem('lyte-db-cxc-hidden', h ? '0' : '1') } catch { /* private mode */ }
      return !h
    })
  }
  const [bcvRate, setBcvRate]       = useState<number>(0)
  const [lightbox, setLightbox]     = useState<string | null>(null)
  const [dateFrom, setDateFrom]         = useState<Date>(() => startOfDay(new Date()))
  const [dateTo, setDateTo]             = useState<Date>(() => startOfDay(new Date()))
  const [showCalendar, setShowCalendar] = useState(false)
  const [exporting, setExporting]       = useState(false)

  // The payment data of the chosen days as an Excel file
  async function exportExcel() {
    if (!storeId || exporting) return
    setExporting(true)
    try {
      const n = await exportCajaPagos({ storeId, storeName: store?.name ?? '', from: dateFrom, to: dateTo, cxcInSales: checkoutSettings.cxcInSales !== false, bcvRate })
      showToast(n === 0 ? 'No hay pedidos en esas fechas' : `Excel descargado: ${n} pedido${n !== 1 ? 's' : ''}`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'No se pudo crear el Excel')
    } finally {
      setExporting(false)
    }
  }

  function showToast(msg: string) {
    setToast(msg)
    if (toastRef.current) clearTimeout(toastRef.current)
    toastRef.current = setTimeout(() => setToast(null), 2400)
  }

  // The orders of the chosen days, all of them: the API gives at most 1000 rows a request, so read page by page
  const loadSeq = useRef(0)
  const rangeRef = useRef({ from: dateFrom, to: dateTo })
  useEffect(() => { rangeRef.current = { from: dateFrom, to: dateTo } }, [dateFrom, dateTo])
  const fetchOrders = useCallback(async (sid: string, from: Date, to: Date) => {
    const seq = ++loadSeq.current
    const start = new Date(from.getFullYear(), from.getMonth(), from.getDate())
    const end = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999)
    const rows: Order[] = []
    for (let a = 0; ; a += 1000) {
      const { data, error } = await supabase
        .from('orders')
        .select('id,customer_name,customer_phone,payment_method,payment_proof_url,payment_verified_by,payment_split,payment_modified_by,payment_modified_at,payment_note,payment_note_by,cash_handling,total,status,created_at,cxc_amount,cxc_by,cxc_at,cxc_collected_at,cxc_collected_by,cxc_collected_method')
        .eq('store_id', sid)
        .gte('created_at', start.toISOString())
        .lte('created_at', end.toISOString())
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(a, a + 999)
      if (error) return // keep what is on screen rather than showing a partial list
      rows.push(...((data ?? []) as Order[]))
      if (!data || data.length < 1000) break
    }
    if (seq !== loadSeq.current) return // another day was picked meanwhile
    setOrders(rows)
    const { data: open } = await supabase
      .from('orders')
      .select('id,customer_name,customer_phone,payment_method,total,status,created_at,order_number,payment_note,payment_note_by,cxc_amount,cxc_by,cxc_at')
      .eq('store_id', sid)
      .not('cxc_amount', 'is', null)
      .is('cxc_collected_at', null)
      .neq('status', 'cancelled')
      .order('cxc_at', { ascending: true })
    setCxcOpen((open ?? []) as Order[])
  }, [])

  // Initial load
  useEffect(() => {
    if (!storeId) return
    supabase.from('stores').select('checkout_settings').eq('id', storeId).maybeSingle().then(({ data }) => {
      if (data) {
        const cs = (data.checkout_settings as Record<string, unknown>) ?? {}
        setCheckoutSettings(cs)
        setCajeras((cs.cajeros as { id: string; name: string; pin: string }[]) ?? [])
      }
      setLoading(false)
    })
  }, [storeId])

  // The orders follow the days chosen in the calendar
  useEffect(() => {
    if (storeId) fetchOrders(storeId, dateFrom, dateTo)
  }, [storeId, dateFrom, dateTo, fetchOrders])

  // Realtime orders
  useEffect(() => {
    if (!storeId) return
    const channel = supabase
      .channel(`dashboard-caja-${storeId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `store_id=eq.${storeId}` },
        () => fetchOrders(storeId, rangeRef.current.from, rangeRef.current.to))
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [storeId, fetchOrders])

  // BCV rate
  useEffect(() => {
    if (!storeId) return
    fetch(`/api/bcv-rate?store=${storeId}`)
      .then(r => r.json())
      .then(d => { const r = d.rate ?? d.rates?.USD; if (r > 0) setBcvRate(r) })
      .catch(() => {})
  }, [storeId])

  // Cajera actions
  // (settings are read again right before writing: other screens change them too, e.g. closing the store)
  async function patchCheckout(patch: Record<string, unknown>) {
    const { data } = await supabase.from('stores').select('checkout_settings').eq('id', storeId!).maybeSingle()
    const next = { ...((data?.checkout_settings ?? {}) as Record<string, unknown>), ...patch }
    await supabase.from('stores').update({ checkout_settings: next }).eq('id', storeId!)
    setCheckoutSettings(next)
  }

  async function addCajera() {
    if (!storeId || !newName.trim() || !newPin.trim()) return
    setCajerasSaving(true)
    const next = [...cajeras, { id: crypto.randomUUID(), name: newName.trim(), pin: newPin.trim() }]
    await patchCheckout({ cajeros: next })
    setCajeras(next)
    setNewName(''); setNewPin('')
    setCajerasSaving(false)
    showToast('Cajera agregada')
  }

  async function removeCajera(id: string) {
    if (!storeId) return
    const next = cajeras.filter(c => c.id !== id)
    await patchCheckout({ cajeros: next })
    setCajeras(next)
    showToast('Cajera eliminada')
  }

  // Whether what customers still owe (CXC) counts in the sales total (on unless the store turned it off)
  const cxcInSales = checkoutSettings.cxcInSales !== false
  async function toggleCxcInSales() {
    if (!storeId) return
    await patchCheckout({ cxcInSales: !cxcInSales })
    showToast(!cxcInSales ? 'La CXC cuenta en la venta' : 'La CXC no cuenta hasta cobrarse')
  }

  function copyCajeroLink() {
    if (!cajeroUrl) return
    navigator.clipboard.writeText(cajeroUrl)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
    showToast('Link copiado')
  }

  const cajeroUrl = storeId ? `https://lyte-app.com/cajero/${storeId}` : ''

  // Filtered orders
  const today = startOfDay(new Date())
  const filteredOrders = orders.filter(o => {
    if (o.status === 'cancelled') return false
    const d = startOfDay(new Date(o.created_at))
    return d >= dateFrom && d <= dateTo
  })
  const isSingleDay = dateFrom.getTime() === dateTo.getTime()
  const dateLabel = isSingleDay && dateFrom.getTime() === today.getTime()
    ? 'Hoy'
    : isSingleDay
    ? dateFrom.toLocaleDateString('es', { day: 'numeric', month: 'long' })
    : `${dateFrom.toLocaleDateString('es', { day: 'numeric', month: 'short' })} — ${dateTo.toLocaleDateString('es', { day: 'numeric', month: 'short' })}`

  // Per-method totals
  const methodTotals = Object.values(
    filteredOrders.reduce((acc, o) => {
      // a mixed payment counts each part under its own method
      const parts = o.payment_split?.length ? o.payment_split : [{ method: o.payment_method ?? '', amount: Number(o.total) }]
      for (const p of parts) {
        const info = getCurrencyInfo(p.method || null)
        if (!acc[info.label]) acc[info.label] = { ...info, total: 0 }
        acc[info.label].total += Number(p.amount)
      }
      return acc
    }, {} as Record<string, { label: string; currency: string; symbol: string; total: number }>)
  )

  if (loading) return <div className="cx-spinner-wrap"><LyteLeafLoader size={48} /></div>

  const sales = salesSummary(filteredOrders, cxcInSales)
  const owedTotal = cxcOpen.reduce((a, o) => a + Number(o.cxc_amount ?? 0), 0)
  const when = (iso: string) => new Date(iso).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

  return (
    <div className="cx-root">
      <div className="cx-view cx-cierre-view">

        {/* Close the store so nothing arrives once Caja is closed */}
        {storeId && <StoreOpenControl storeId={storeId} compact />}

        {/* The register's cash: float at the opening, count at the close */}
        {storeId && <CashControl storeId={storeId} />}

        {/* ── Pagos de hoy ── */}
        <div className="cx-breakdown-section">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div>
              <div className="cx-breakdown-title">Pagos · {dateLabel}</div>
              <div style={{ fontSize: 12, color: '#94A3B8', marginTop: 2 }}>
                {filteredOrders.length} pedido{filteredOrders.length !== 1 ? 's' : ''}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                onClick={() => setShowCalendar(v => !v)}
                className={`cx-settings-btn${showCalendar ? ' cx-settings-btn--active' : ''}`}
                title="Filtrar por fecha"
              >
                <svg viewBox="0 0 20 20" fill="currentColor" width="15" height="15">
                  <path fillRule="evenodd" d="M6 2a1 1 0 00-1 1v1H4a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V6a2 2 0 00-2-2h-1V3a1 1 0 10-2 0v1H7V3a1 1 0 00-1-1zm0 5a1 1 0 000 2h8a1 1 0 100-2H6z" clipRule="evenodd"/>
                </svg>
                {dateLabel}
              </button>
              <button
                onClick={exportExcel}
                disabled={exporting}
                className="cx-settings-btn"
                title="Descargar los pagos de estas fechas en Excel"
                style={exporting ? { opacity: 0.6, cursor: 'wait' } : undefined}
              >
                <svg viewBox="0 0 20 20" fill="currentColor" width="15" height="15">
                  <path d="M10 3a1 1 0 011 1v6.586l1.793-1.793a1 1 0 111.414 1.414l-3.5 3.5a1 1 0 01-1.414 0l-3.5-3.5a1 1 0 111.414-1.414L9 10.586V4a1 1 0 011-1z"/>
                  <path d="M4 14a1 1 0 011 1v1h10v-1a1 1 0 112 0v1a2 2 0 01-2 2H5a2 2 0 01-2-2v-1a1 1 0 011-1z"/>
                </svg>
                {exporting ? 'Creando...' : 'Excel'}
              </button>
              <button
                onClick={() => setShowSettings(true)}
                className="cx-settings-btn"
                title="Ajustes de caja"
              >
                <svg viewBox="0 0 20 20" fill="currentColor" width="15" height="15">
                  <path fillRule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.533 1.533 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.533 1.533 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z" clipRule="evenodd"/>
                </svg>
              </button>
            </div>
          </div>

          {showCalendar && (
            <CalendarPicker
              from={dateFrom}
              to={dateTo}
              onChange={(a, b) => { setDateFrom(a); setDateTo(b); setShowCalendar(false) }}
            />
          )}

          {/* Per-method totals */}
          {(filteredOrders.length > 0 || owedTotal > 0) && (
            <div className="cx-day-totals">
              <div className="cx-day-total-card" style={{ background: '#0F172A', borderColor: '#0F172A' }}>
                <div className="cx-day-total-label" style={{ color: 'rgba(255,255,255,0.7)' }}>Total vendido</div>
                <div className="cx-day-total-amount" style={{ color: '#fff' }}>${sales.sold.toFixed(2)}</div>
                {!cxcInSales && sales.owed > 0 && <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)' }}>sin contar ${sales.owed.toFixed(2)} por cobrar</div>}
              </div>
              {owedTotal > 0 && (
                <div className="cx-day-total-card" style={{ background: '#FFFBEB', borderColor: '#FDE68A' }}>
                  <div className="cx-day-total-label" style={{ color: '#92400E' }}>CXC por cobrar</div>
                  <div className="cx-day-total-amount" style={{ color: '#92400E' }}>${owedTotal.toFixed(2)}</div>
                  <div style={{ fontSize: 11, color: '#92400E' }}>{cxcOpen.length} cuenta{cxcOpen.length !== 1 ? 's' : ''}</div>
                </div>
              )}
            </div>
          )}
          {filteredOrders.length > 0 && (
            <div className="cx-day-totals">
              {methodTotals.map(m => {
                const isVES = m.currency === 'VES'
                const displayAmount = isVES
                  ? bcvRate > 0
                    ? `Bs ${(m.total * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : 'Bs ...'
                  : `${m.symbol}${m.total.toFixed(2)}`
                return (
                  <div key={m.label} className="cx-day-total-card">
                    <div className="cx-day-total-label">{m.label}</div>
                    <div className="cx-day-total-amount">{displayAmount}</div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Cuentas por cobrar pendientes: quién las puso y desde cuándo */}
          {cxcOpen.length > 0 && (
            <div style={{ border: '1.5px solid #FDE68A', borderRadius: 12, overflow: 'hidden', marginBottom: 12 }}>
              <button type="button" onClick={toggleCxcHidden} aria-expanded={!cxcHidden} style={{ width: '100%', border: 'none', background: '#FFFBEB', padding: '9px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontFamily: 'inherit', fontSize: 11, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#92400E', cursor: 'pointer', textAlign: 'left' }}>
                <span>Cuentas por cobrar pendientes</span>
                <span style={{ fontSize: 13, letterSpacing: 0 }}>${owedTotal.toFixed(2)} · {cxcOpen.length}<span aria-hidden="true" style={{ display: 'inline-block', marginLeft: 8, transform: cxcHidden ? 'rotate(-90deg)' : 'none', transition: 'transform 0.15s' }}>▾</span></span>
              </button>
              {!cxcHidden && cxcOpen.map(o => (
                <div key={o.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 14px', borderTop: '1px solid #FEF3C7' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A' }}>{o.customer_name}{o.order_number != null ? ` \u00b7 #${o.order_number}` : ''}</div>
                    <div style={{ fontSize: 12, color: '#64748B' }}>Puesta por <b style={{ color: '#0F172A' }}>{o.cxc_by ?? 'Caja'}</b>{o.cxc_at ? ` \u00b7 ${when(o.cxc_at)}` : ''}</div>
                    {o.payment_note && <div style={{ fontSize: 12, color: '#334155', marginTop: 2 }}>Nota: {o.payment_note}{o.payment_note_by ? ` \u2014 ${o.payment_note_by}` : ''}</div>}
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#B45309', flexShrink: 0 }}>${Number(o.cxc_amount).toFixed(2)}</div>
                </div>
              ))}
            </div>
          )}

          {/* Order list */}
          {filteredOrders.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '28px 0', color: '#94A3B8', fontSize: 13 }}>
              Sin pedidos hoy
            </div>
          ) : (
            <div className="cx-pay-list">
              {filteredOrders.map((order, idx) => {
                const info    = getCurrencyInfo(order.payment_method)
                const amount  = Number(order.total)
                const isVES   = info.currency === 'VES'
                const displayAmount = isVES
                  ? bcvRate > 0
                    ? `Bs ${(amount * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : 'Bs ...'
                  : `${info.symbol}${amount.toFixed(2)}`
                const orderNum = filteredOrders.length - idx
                const hasProof = !!order.payment_proof_url
                // what the payment was modified to: each part in its own currency
                const parts = order.payment_split?.length ? order.payment_split : [{ method: order.payment_method ?? '', amount }]
                const partText = (p: { method: string; amount: number }) => {
                  const pi = getCurrencyInfo(p.method || null)
                  const usd = `$${Number(p.amount).toFixed(2)}`
                  if (pi.currency === 'VES' && bcvRate > 0) return `${pi.label} Bs ${(Number(p.amount) * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${usd})`
                  return `${pi.label} ${pi.symbol}${Number(p.amount).toFixed(2)}`
                }

                return (
                  <div key={order.id} className={`cx-pay-row${hasProof ? ' cx-pay-row--proof' : ''}`} onClick={() => hasProof && setLightbox(order.payment_proof_url!)}>
                    <div className="cx-pay-num">#{orderNum}</div>
                    <div className="cx-pay-info">
                      <div className="cx-pay-name">{order.customer_name}</div>
                      <span className="cx-method-chip">{info.label}</span>
                      {order.payment_split && order.payment_split.length > 0 && !order.payment_modified_by && (
                        <span className="cx-pay-split">
                          {order.payment_split.map(l => `${l.method} $${Number(l.amount).toFixed(2)}`).join(' · ')}
                        </span>
                      )}
                      {order.payment_verified_by && (
                        <span className="cx-pay-verified">Verificado por {order.payment_verified_by}</span>
                      )}
                      {order.payment_modified_by && (
                        <span className="cx-pay-modified">MODIFICADO POR {order.payment_modified_by}</span>
                      )}
                      {order.payment_modified_by && (
                        <div className="cx-pay-modified-box">
                          <b>Modificado a:</b> {parts.map(partText).join(' · ')}
                          {order.payment_modified_at && (
                            <span> · {new Date(order.payment_modified_at).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                          )}
                        </div>
                      )}
                      {order.payment_note && (
                        <span className="cx-pay-note">Nota: {order.payment_note}{order.payment_note_by ? ` — ${order.payment_note_by}` : ''}</span>
                      )}
                      {order.cash_handling && <span className="cx-pay-note">{cashHandlingText(order.cash_handling)}</span>}
                      {order.cxc_amount != null && (
                        <span className="cx-pay-note" style={{ background: order.cxc_collected_at ? '#DCFCE7' : '#FEF3C7', color: order.cxc_collected_at ? '#166534' : '#92400E' }}>
                          {order.cxc_collected_at
                            ? `CXC cobrada por ${order.cxc_collected_by ?? 'Caja'} · ${order.cxc_collected_method ?? ''} · ${when(order.cxc_collected_at)}`
                            : `CXC $${Number(order.cxc_amount).toFixed(2)} por cobrar · puesta por ${order.cxc_by ?? 'Caja'}${order.cxc_at ? ` · ${when(order.cxc_at)}` : ''}`}
                        </span>
                      )}
                    </div>
                    <div className="cx-pay-right">
                      <div className="cx-pay-amount">{displayAmount}</div>
                      <div className="cx-pay-actions">
                        {hasProof && (
                          <div className="cx-pay-proof-icon" title="Ver comprobante">
                            <svg viewBox="0 0 20 20" fill="currentColor" width="14" height="14">
                              <path fillRule="evenodd" d="M4 3a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V5a2 2 0 00-2-2H4zm12 12H4l4-8 3 6 2-4 3 6z" clipRule="evenodd"/>
                            </svg>
                          </div>
                        )}
                        {order.customer_phone && (
                          <a
                            href={whatsappUrl(order.customer_phone)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cx-pay-wa"
                            onClick={e => e.stopPropagation()}
                            title="Abrir WhatsApp"
                          >
                            <svg viewBox="0 0 24 24" fill="currentColor" width="15" height="15">
                              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                            </svg>
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

      </div>

      {/* ── SETTINGS MODAL ── */}
      {showSettings && (
        <div onClick={() => setShowSettings(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()} className="cx-settings-panel">
            <div className="cx-settings-header">
              <span className="cx-settings-title">Ajustes de caja</span>
              <button onClick={() => setShowSettings(false)} className="cx-settings-close">
                <svg viewBox="0 0 20 20" fill="currentColor" width="18" height="18"><path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd"/></svg>
              </button>
            </div>

            <div className="cx-settings-body">
              {/* Link */}
              <div className="cx-breakdown-section">
                <div className="cx-breakdown-title">Link de acceso para cajeros</div>
                <div style={{ fontSize: 13, color: '#64748B' }}>Comparte este link con tus cajeros o escanea el QR desde el dispositivo de caja.</div>
                <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 8, padding: '10px 12px', fontSize: 12, color: '#475569', fontFamily: 'monospace', wordBreak: 'break-all' }}>{cajeroUrl}</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={copyCajeroLink} style={{ flex: 1, background: copied ? '#10B981' : 'var(--lyte-navy)', color: 'white', border: 'none', borderRadius: 8, padding: '9px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', transition: 'background 0.2s' }}>
                    {copied ? 'Copiado' : 'Copiar link'}
                  </button>
                  <button onClick={() => setShowQr(true)} style={{ background: '#F1F5F9', color: '#0F172A', border: '1px solid #E2E8F0', borderRadius: 8, padding: '9px 12px', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center' }}>
                    <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
                      <path fillRule="evenodd" d="M3 4a1 1 0 011-1h3a1 1 0 011 1v3a1 1 0 01-1 1H4a1 1 0 01-1-1V4zm2 2V5h1v1H5zM3 13a1 1 0 011-1h3a1 1 0 011 1v3a1 1 0 01-1 1H4a1 1 0 01-1-1v-3zm2 2v-1h1v1H5zM13 3a1 1 0 00-1 1v3a1 1 0 001 1h3a1 1 0 001-1V4a1 1 0 00-1-1h-3zm1 2v1h1V5h-1z" clipRule="evenodd"/>
                      <path d="M11 4a1 1 0 10-2 0v1a1 1 0 002 0V4zM10 7a1 1 0 011 1v1h2a1 1 0 110 2h-3a1 1 0 01-1-1V8a1 1 0 011-1zM16 9a1 1 0 100 2 1 1 0 000-2zM9 13a1 1 0 011-1h1a1 1 0 110 2v2a1 1 0 11-2 0v-3zM15 13a1 1 0 10-2 0v3a1 1 0 102 0v-3zM11 19a1 1 0 110-2h2a1 1 0 110 2h-2z"/>
                    </svg>
                  </button>
                  <a href={cajeroUrl} target="_blank" rel="noopener noreferrer" style={{ background: '#F1F5F9', color: '#0F172A', border: '1px solid #E2E8F0', borderRadius: 8, padding: '9px 12px', fontSize: 13, fontWeight: 500, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <svg viewBox="0 0 20 20" fill="currentColor" width="13" height="13"><path d="M11 3a1 1 0 100 2h2.586l-6.293 6.293a1 1 0 101.414 1.414L15 6.414V9a1 1 0 102 0V4a1 1 0 00-1-1h-5z"/><path d="M5 5a2 2 0 00-2 2v8a2 2 0 002 2h8a2 2 0 002-2v-3a1 1 0 10-2 0v3H5V7h3a1 1 0 000-2H5z"/></svg>
                    Abrir
                  </a>
                </div>
              </div>

              {/* Cuentas por cobrar */}
              <div className="cx-breakdown-section">
                <div className="cx-breakdown-title">Cuentas por cobrar (CXC)</div>
                <div style={{ fontSize: 13, color: '#64748B' }}>Cuando una cajera deja un pago por cobrar, queda en Caja con su nombre hasta que se cobre.</div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={cxcInSales}
                  onClick={toggleCxcInSales}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, textAlign: 'left', width: '100%', background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: '12px 14px', cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  <span>
                    <strong style={{ display: 'block', fontSize: 13, color: '#0F172A' }}>Contar la CXC en el total de la venta</strong>
                    <span style={{ fontSize: 12, color: '#64748B' }}>{cxcInSales ? 'Lo que está por cobrar suma al total vendido.' : 'Lo que está por cobrar no suma al total vendido hasta que se cobre.'}</span>
                  </span>
                  <span style={{ width: 44, height: 26, borderRadius: 13, background: cxcInSales ? 'var(--lyte-navy)' : '#CBD5E1', position: 'relative', flexShrink: 0, transition: 'background 0.2s' }}>
                    <span style={{ position: 'absolute', top: 3, left: cxcInSales ? 21 : 3, width: 20, height: 20, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.3)' }} />
                  </span>
                </button>
              </div>

              {/* Cajeras */}
              <div className="cx-breakdown-section">
                <div className="cx-breakdown-title">Cajeras</div>
                <div style={{ fontSize: 13, color: '#64748B' }}>Cada cajera tiene su propio PIN. Al ingresar, la app muestra su nombre en el encabezado.</div>
                {cajeras.length > 0 && (
                  <table className="cx-breakdown-table">
                    <thead><tr><th>Nombre</th><th>PIN</th><th></th></tr></thead>
                    <tbody>
                      {cajeras.map(c => (
                        <tr key={c.id}>
                          <td style={{ fontWeight: 500 }}>{c.name}</td>
                          <td style={{ fontFamily: 'monospace', letterSpacing: '0.1em', color: '#64748B' }}>{'•'.repeat(c.pin.length)}</td>
                          <td style={{ textAlign: 'right' }}>
                            <button onClick={() => removeCajera(c.id)} style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', padding: '2px 6px' }}>Eliminar</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <div style={{ flex: 2, minWidth: 120 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: '#94A3B8', marginBottom: 5 }}>NOMBRE</div>
                    <input type="text" placeholder="Ej: Maria" value={newName} onChange={e => setNewName(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', border: '1.5px solid #E2E8F0', borderRadius: 8, padding: '9px 12px', fontSize: 13, outline: 'none', fontFamily: 'inherit', background: '#F8FAFC' }} />
                  </div>
                  <div style={{ flex: 1, minWidth: 90 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: '#94A3B8', marginBottom: 5 }}>PIN</div>
                    <input type="password" inputMode="numeric" placeholder="1234" value={newPin} onChange={e => setNewPin(e.target.value)} onKeyDown={e => e.key === 'Enter' && addCajera()} style={{ width: '100%', boxSizing: 'border-box', border: '1.5px solid #E2E8F0', borderRadius: 8, padding: '9px 12px', fontSize: 13, outline: 'none', fontFamily: 'inherit', background: '#F8FAFC' }} />
                  </div>
                  <button onClick={addCajera} disabled={cajerasSaving || !newName.trim() || !newPin.trim()} style={{ background: 'var(--lyte-navy)', color: 'white', border: 'none', borderRadius: 8, padding: '9px 18px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', opacity: cajerasSaving ? 0.6 : 1, flexShrink: 0 }}>Agregar</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── LIGHTBOX ── */}
      {lightbox && (
        <div onClick={() => setLightbox(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.88)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <img src={lightbox} onClick={e => e.stopPropagation()} alt="Comprobante" style={{ maxWidth: '100%', maxHeight: '90vh', borderRadius: 12, objectFit: 'contain' }} />
          <button onClick={() => setLightbox(null)} style={{ position: 'absolute', top: 20, right: 20, background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', cursor: 'pointer' }}>
            <svg viewBox="0 0 20 20" fill="currentColor" width="18" height="18"><path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd"/></svg>
          </button>
        </div>
      )}

      {/* ── QR MODAL ── */}
      {showQr && cajeroUrl && (
        <div onClick={() => setShowQr(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 20, padding: '28px 28px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, maxWidth: 320, width: '100%' }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A' }}>App de cajero</div>
            <QRCodeSVG value={cajeroUrl} size={220} bgColor="#ffffff" fgColor="#0F172A" />
            <div style={{ fontSize: 11, color: '#94A3B8', textAlign: 'center', wordBreak: 'break-all' }}>{cajeroUrl}</div>
            <button onClick={() => setShowQr(false)} style={{ width: '100%', background: '#F1F5F9', color: '#0F172A', border: 'none', borderRadius: 10, padding: '10px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Cerrar</button>
          </div>
        </div>
      )}

      {/* ── TOAST ── */}
      {toast && (
        <div className="cx-toast">
          <span className="cx-toast-check">
            <svg viewBox="0 0 20 20" fill="currentColor" width="13" height="13"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"/></svg>
          </span>
          {toast}
        </div>
      )}
    </div>
  )
}
