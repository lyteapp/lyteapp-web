'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useParams } from 'next/navigation'
import './cajero.css'
import { isOpenCxc, salesSummary, CXC } from '../../lib/cxc'
import { CHANGE_KINDS, cashHandlingText, cashHandlingTotals, type CashHandling, type ChangeKind } from '../../lib/cashShift'

type Order = {
  id: string
  customer_name: string
  customer_phone: string
  payment_method: string | null
  payment_proof_url: string | null
  payment_status: string | null
  payment_verified_by: string | null
  /** a mixed payment: each part with its own method (amounts in the order's currency) */
  payment_split?: { method: string; amount: number }[] | null
  /** the cash handed over and what became of the excess */
  cash_handling?: CashHandling | null
  /** who last changed a payment already recorded */
  payment_modified_by?: string | null
  payment_modified_at?: string | null
  /** a cashier's note on the payment, and who wrote it */
  payment_note?: string | null
  payment_note_by?: string | null
  total: number
  status: string
  created_at: string
  delivery_type: string | null
  order_number?: number | null
  /** a payment the staff collects in person (cash at a kiosk, point of sale) */
  cash_call_at?: string | null
  /** placed at a kiosk: the customer is waiting there */
  from_kiosk?: boolean
  /** accounts receivable (CXC): what is owed, who set it and when; then who collected it and how */
  cxc_amount?: number | null
  cxc_by?: string | null
  cxc_at?: string | null
  cxc_collected_at?: string | null
  cxc_collected_by?: string | null
  cxc_collected_method?: string | null
}

/** the delivery of an order: who took it and what it cost by the zone of the customer's pin */
type DeliveryInfo = { id: string; order_id: string; driver_id: string | null; driver: string | null; zone: string | null; fee: number }
type ZoneInfo = { id: string; name: string; fee: number }
/** a delivery adjustment: the difference charged to a customer who put the pin in the wrong spot, credited to the driver */
type Adjustment = {
  id: string; order_id: string; driver_id: string; driver_name?: string | null; amount: number; paid_fee: number | null; real_zone: string | null; reason: string | null
  created_by: string | null; created_at: string; sent_at: string | null; paid_at: string | null; paid_by: string | null; paid_method: string | null
}

type SelectedOptions = {
  variables?: Record<string, string[] | string>
  color?: string
  additionals?: { name: string; price: number }[]
  notes?: string
}
type OrderItem = { product_name: string; quantity: number; subtotal: number; selected_options?: SelectedOptions | null }

// What the customer picked for one product (size, base, extras, notes…)
function ItemOptions({ opts }: { opts?: SelectedOptions | null }) {
  if (!opts) return null
  const groups = Object.entries(opts.variables ?? {})
    .map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).filter(Boolean)] as const)
    .filter(([, vals]) => vals.length > 0)
  if (!groups.length && !opts.color && !opts.additionals?.length && !opts.notes) return null
  return (
    <div className="cj-item-opts">
      {groups.map(([k, vals]) => <div key={k} className="cj-opt"><span className="cj-opt-k">{k}</span>{vals.join(' · ')}</div>)}
      {opts.color && <div className="cj-opt"><span className="cj-opt-k">Color</span>{opts.color}</div>}
      {!!opts.additionals?.length && (
        <div className="cj-opt"><span className="cj-opt-k">Extras</span>{opts.additionals.map(a => `+ ${a.name}`).join(' · ')}</div>
      )}
      {opts.notes && <div className="cj-opt cj-opt-note">{opts.notes}</div>}
    </div>
  )
}

// A short two-note chime, made on the spot (no sound file)
function chime(ctx: AudioContext) {
  const now = ctx.currentTime
  ;[[880, 0], [660, 0.22], [880, 0.6], [660, 0.82]].forEach(([f, at]) => {
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.type = 'sine'; o.frequency.value = f
    g.gain.setValueAtTime(0.0001, now + at)
    g.gain.exponentialRampToValueAtTime(0.35, now + at + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.2)
    o.connect(g).connect(ctx.destination)
    o.start(now + at); o.stop(now + at + 0.22)
  })
}

const METHOD_CURRENCY: Record<string, { label: string; currency: string; symbol: string }> = {
  'pago movil':       { label: 'Pago Movil',       currency: 'VES', symbol: 'Bs' },
  'pago móvil':       { label: 'Pago Movil',       currency: 'VES', symbol: 'Bs' },
  'efectivo bs':      { label: 'Efectivo Bs',      currency: 'VES', symbol: 'Bs' },
  'transferencia':    { label: 'Transferencia',    currency: 'VES', symbol: 'Bs' },
  'transferencia bs': { label: 'Transferencia Bs', currency: 'VES', symbol: 'Bs' },
  'punto de venta':   { label: 'Punto de Venta',   currency: 'VES', symbol: 'Bs' },
  'punto_venta':      { label: 'Punto de Venta',   currency: 'VES', symbol: 'Bs' },
  'zelle':            { label: 'Zelle',            currency: 'USD', symbol: '$'  },
  'zinli':            { label: 'Zinli',            currency: 'USD', symbol: '$'  },
  'efectivo usd':     { label: 'Efectivo USD',     currency: 'USD', symbol: '$'  },
  'efectivo':         { label: 'Efectivo USD',     currency: 'USD', symbol: '$'  },
  'usdt':             { label: 'USDT',             currency: 'USDT', symbol: '₮' },
  'binance':          { label: 'Binance Pay',      currency: 'USDT', symbol: '₮' },
  'binance pay':      { label: 'Binance Pay',      currency: 'USDT', symbol: '₮' },
  'cxc':              { label: 'CXC',              currency: 'USD', symbol: '$'  },
}

function whatsappUrl(phone: string, text?: string) {
  let num = phone.replace(/[^\d]/g, '')
  if (num.startsWith('0')) num = '58' + num.slice(1)
  return `https://wa.me/${num}${text ? `?text=${encodeURIComponent(text)}` : ''}`
}

function getCurrencyInfo(method: string | null) {
  if (!method) return { label: 'Otro', currency: 'USD', symbol: '$' }
  return METHOD_CURRENCY[method.toLowerCase().trim()] ?? { label: method, currency: 'USD', symbol: '$' }
}

// The ways a payment can be recorded (same list the server accepts); CXC = pay later
const PAY_METHODS = ['Efectivo USD', 'Efectivo Bs', 'Punto de Venta', 'Pago Móvil', 'Transferencia Bs', 'Zelle', 'Zinli', 'USDT', 'Binance Pay', CXC]
// what each option is called in the pickers
const METHOD_LABEL = (m: string) => (m === CXC ? 'CXC · Cuenta por cobrar' : m)
// a CXC is paid later with any real method
const COLLECT_METHODS = PAY_METHODS.filter(m => m !== CXC)
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
function canonicalMethod(m: string | null) {
  const k = plain(m ?? '')
  const hit = PAY_METHODS.find(p => plain(p) === k)
  if (hit) return hit
  if (k === 'transferencia') return 'Transferencia Bs'
  if (k === 'punto_venta') return 'Punto de Venta'
  if (k === 'binance') return 'Binance Pay'
  return 'Efectivo USD'
}

const isCashLine = (m: string) => m === 'Efectivo USD' || m === 'Efectivo Bs'
// an order that is to be paid in cash (the cashier counts what the customer hands over)
const isCashOrder = (o: Order) => /efectivo/i.test(o.payment_method ?? '')
const round2 = (n: number) => Math.round(n * 100) / 100

type PayLineState = { method: string; amount: string }
type ChangeRow = { kind: ChangeKind; amount: string }
type CashState = { received: string; change: ChangeRow[] }
type PayEditState = { order: Order; lines: PayLineState[]; cash: CashState; quick?: boolean }

function isToday(iso: string) {
  const d = new Date(iso), n = new Date()
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()
}

const SESSION_KEY    = (id: string) => `cajero-pin-${id}`
const SESSION_CAJERA = (id: string) => `cajero-name-${id}`

const when = (iso: string) => new Date(iso).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
function daysAgo(iso: string) {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  return d <= 0 ? 'hoy' : d === 1 ? 'hace 1 día' : `hace ${d} días`
}

export default function CajeroPage() {
  const params  = useParams()
  const storeId = params.storeId as string

  // Auth
  const [authState, setAuthState]   = useState<'checking' | 'pin' | 'ok' | 'notfound' | 'error'>('checking')
  const [pinInput, setPinInput]     = useState('')
  const [pinError, setPinError]     = useState('')
  const [pinLoading, setPinLoading] = useState(false)
  const pinRef = useRef<HTMLInputElement>(null)

  // App
  const [storeName, setStoreName]   = useState('')
  const [cajeraName, setCajeraName] = useState('')
  const [orders, setOrders]         = useState<Order[]>([])
  // accounts receivable (CXC): all still owed, and collected in the last 30 days
  const [cxc, setCxc]               = useState<{ open: Order[]; collected: Order[] }>({ open: [], collected: [] })
  // whether what is owed counts in the sales total (a store setting)
  const [cxcInSales, setCxcInSales] = useState(true)
  const [cxcHidden, setCxcHidden]   = useState(() => {
    try { return localStorage.getItem(`lyte-cj-cxc-hidden-${storeId}`) === '1' } catch { return false }
  })
  function toggleCxcHidden() {
    setCxcHidden(h => {
      try { localStorage.setItem(`lyte-cj-cxc-hidden-${storeId}`, h ? '0' : '1') } catch { /* private mode */ }
      return !h
    })
  }
  // whether the store takes orders (closed by hand or by its hours), and who closed it
  const [storeState, setStoreState] = useState<{ open: boolean; reason: 'manual' | 'schedule' | null; by: string | null; at: string | null }>({ open: true, reason: null, by: null, at: null })
  const [storeCode, setStoreCode] = useState<{ closing: boolean; value: string; cash: string; floatOnly?: boolean } | null>(null)
  // the shift of the register: who opened it, and the float they put in
  const [shift, setShift] = useState<{ opened_by: string | null; opened_at: string; opening_float: number | null } | null>(null)
  const [storeBusy, setStoreBusy]   = useState(false)
  const [storeError, setStoreError] = useState('')
  const [cxcCollect, setCxcCollect] = useState<{ order: Order; method: string } | null>(null)
  const [cxcSaving, setCxcSaving]   = useState(false)
  const [cxcError, setCxcError]     = useState('')
  // deliveries of the last days, the zones, and the delivery adjustments (unpaid ones whatever their date)
  const [deliveries, setDeliveries]   = useState<DeliveryInfo[]>([])
  const [zones, setZones]             = useState<ZoneInfo[]>([])
  const [adjustments, setAdjustments] = useState<Adjustment[]>([])
  // the adjustment editor: the order, the zone it really is, the difference and why; `made` once it is saved
  const [adjEdit, setAdjEdit]         = useState<{ order: Order; delivery: DeliveryInfo; zoneId: string; amount: string; reason: string; made: Adjustment | null } | null>(null)
  const [adjSaving, setAdjSaving]     = useState(false)
  const [adjError, setAdjError]       = useState('')
  // an adjustment being marked paid, and how
  const [adjPay, setAdjPay]           = useState<{ adj: Adjustment; method: string } | null>(null)
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date())
  const [bcvRate, setBcvRate]       = useState<number>(0)
  const [lightbox, setLightbox]     = useState<string | null>(null)
  const [verifying, setVerifying]   = useState<Set<string>>(new Set())
  // the payment editor (mixed payment / edit): the order and its parts
  const [payEdit, setPayEdit]       = useState<PayEditState | null>(null)
  const [paySaving, setPaySaving]   = useState(false)
  const [payError, setPayError]     = useState('')
  // the note on a payment
  const [noteEdit, setNoteEdit]     = useState<{ order: Order; text: string } | null>(null)
  const [noteSaving, setNoteSaving] = useState(false)
  const [noteError, setNoteError]   = useState('')
  // an order opened to see its products and what the customer chose
  const [orderView, setOrderView]   = useState<{ order: Order; items: OrderItem[] | null; notes: string | null; deliveryType: string | null; error: string } | null>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // the alert's sound: browsers only allow it after a touch on the page
  const audioRef = useRef<AudioContext | null>(null)
  const [soundOn, setSoundOn] = useState(false)

  const doFetch = useCallback(async (pin: string): Promise<{ ok: boolean; requiresPin?: boolean; notFound?: boolean; error?: boolean }> => {
    try {
      const res = await fetch(`/api/caja?storeId=${storeId}`, {
        headers: { 'x-cajero-pin': pin },
      })
      if (res.status === 404) return { ok: false, notFound: true }
      if (res.status === 401) return { ok: false, requiresPin: true }
      if (!res.ok)            return { ok: false, error: true }
      const json = await res.json()
      setStoreName(json.store?.name ?? '')
      if (json.cajera?.name) setCajeraName(json.cajera.name)
      setOrders(json.orders ?? [])
      setCxc(json.cxc ?? { open: [], collected: [] })
      setCxcInSales(json.store?.cxcInSales !== false)
      setStoreState({ open: json.store?.open !== false, reason: json.store?.closedReason ?? null, by: json.store?.closedBy ?? null, at: json.store?.closedAt ?? null })
      setShift(json.shift ?? null)
      setDeliveries(json.deliveries ?? [])
      setZones(json.zones ?? [])
      setAdjustments(json.adjustments ?? [])
      setLastUpdate(new Date())
      return { ok: true }
    } catch {
      return { ok: false, error: true }
    }
  }, [storeId])

  // Initial auth
  useEffect(() => {
    const savedPin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
    doFetch(savedPin).then(result => {
      if (result.notFound)    { setAuthState('notfound'); return }
      if (result.requiresPin) { setAuthState('pin');      return }
      if (result.error)       { setAuthState('error');    return }
      if (result.ok)            setAuthState('ok')
    })
  }, [storeId, doFetch])

  // Realtime via SSE
  useEffect(() => {
    if (authState !== 'ok') return
    const pin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
    let abort = new AbortController()
    let reconnectTimer: ReturnType<typeof setTimeout>

    const connect = async () => {
      try {
        const res = await fetch(`/api/caja/stream?storeId=${storeId}`, {
          headers: { 'x-cajero-pin': pin },
          signal: abort.signal,
        })
        if (!res.ok || !res.body) { reconnectTimer = setTimeout(connect, 4000); return }
        const reader = res.body.getReader()
        const dec = new TextDecoder()
        let buf = ''
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          const lines = buf.split('\n')
          buf = lines.pop() ?? ''
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue
            try {
              const msg = JSON.parse(line.slice(6))
              if (msg.type === 'change') doFetch(pin)
            } catch { /* ignore */ }
          }
        }
        reconnectTimer = setTimeout(connect, 2000)
      } catch (e: unknown) {
        if ((e as { name?: string })?.name !== 'AbortError') reconnectTimer = setTimeout(connect, 4000)
      }
    }

    connect()
    // the live stream can drop without anyone noticing (a sleeping tablet,
    // a flaky Wi-Fi): a short poll as well, and an immediate one whenever
    // the screen comes back, so a charge to collect is never missed
    pollRef.current = setInterval(() => { if (document.visibilityState === 'visible') doFetch(pin) }, 8000)
    const refresh = () => { if (document.visibilityState === 'visible') doFetch(pin) }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)

    return () => {
      abort.abort()
      clearTimeout(reconnectTimer)
      if (pollRef.current) clearInterval(pollRef.current)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [authState, storeId, doFetch])

  // BCV rate
  useEffect(() => {
    if (authState !== 'ok') return
    fetch(`/api/bcv-rate?store=${storeId}`)
      .then(r => r.json())
      .then(d => { const r = d.rate ?? d.rates?.USD; if (r > 0) setBcvRate(r) })
      .catch(() => {})
  }, [authState, storeId])

  // Focus PIN input
  useEffect(() => {
    if (authState === 'pin') setTimeout(() => pinRef.current?.focus(), 100)
  }, [authState])

  async function submitPin() {
    if (!pinInput.trim()) return
    setPinLoading(true)
    setPinError('')
    const result = await doFetch(pinInput.trim())
    if (result.ok) {
      sessionStorage.setItem(SESSION_KEY(storeId), pinInput.trim())
      setAuthState('ok')
    } else if (result.requiresPin) {
      setPinError('PIN incorrecto. Intentalo de nuevo.')
      setPinInput('')
      pinRef.current?.focus()
    }
    setPinLoading(false)
  }

  async function verifyPayment(orderId: string, e: React.MouseEvent) {
    e.stopPropagation()
    const pin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
    setVerifying(prev => new Set(prev).add(orderId))
    try {
      const res = await fetch('/api/caja', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cajero-pin': pin },
        body: JSON.stringify({ orderId, storeId, status: 'approved', verifiedBy: cajeraName }),
      })
      if (res.ok) {
        setOrders(prev => prev.map(o =>
          o.id === orderId ? { ...o, payment_status: 'approved', payment_verified_by: cajeraName } : o
        ))
      }
    } finally {
      setVerifying(prev => { const s = new Set(prev); s.delete(orderId); return s })
    }
  }

  // ── Mixed payment / edit a recorded payment ──
  const num = (s: string) => Math.round(parseFloat(s.replace(',', '.')) * 100) / 100
  const isRecorded = (o: Order) => !!o.payment_verified_by || !!o.payment_split?.length

  // The cash part of a payment and the unit the screen counts it in: Bs when all of it is Bs cash (the
  // cashier speaks bolívares then), dollars otherwise. Amounts typed are in that unit.
  function cashFigures(lines: PayLineState[], cash: CashState) {
    const cashLines = lines.filter(l => isCashLine(l.method))
    const due = round2(cashLines.reduce((a, l) => a + (num(l.amount) || 0), 0))
    const bs = bcvRate > 0 && cashLines.length > 0 && cashLines.every(l => l.method === 'Efectivo Bs')
    const f = bs ? bcvRate : 1
    const dueU = round2(due * f)
    const recU = cash.received === '' ? dueU : (num(cash.received) || 0)
    return { has: due > 0, due, bs, f, dueU, recU, excessU: round2(recU - dueU) }
  }

  // what is left over is always fully assigned: one row with all of it, or the last row takes the rest
  function fitChange(change: ChangeRow[], excessU: number): ChangeRow[] {
    if (excessU <= 0.004) return []
    if (!change.length) return [{ kind: 'cash', amount: excessU.toFixed(2) }]
    return balanceLines(change, excessU, -1)
  }

  function withLines(p: PayEditState, lines: PayLineState[]): PayEditState {
    return { ...p, lines, cash: { ...p.cash, change: fitChange(p.cash.change, cashFigures(lines, p.cash).excessU) } }
  }

  function openPayEditor(order: Order, e?: React.MouseEvent, quick = false) {
    e?.stopPropagation()
    const lines = order.payment_split?.length
      ? order.payment_split.map(l => ({ method: l.method, amount: Number(l.amount).toFixed(2) }))
      : [{ method: canonicalMethod(order.payment_method), amount: Number(order.total).toFixed(2) }]
    // a cash payment already recorded comes back as it was
    let cash: CashState = { received: '', change: [] }
    const h = order.cash_handling
    const fig = cashFigures(lines, cash)
    if (h && fig.has) {
      cash = { received: (h.received * fig.f).toFixed(2), change: h.change.map(x => ({ kind: x.kind, amount: (x.amount * fig.f).toFixed(2) })) }
    }
    setPayError('')
    setPayEdit({ order, lines, cash, quick })
  }

  // Typing an amount settles the rest by itself: what's left of the total goes
  // to the last line the cashier isn't typing in, so the parts always add up
  function balanceLines<T extends { amount: string }>(lines: T[], total: number, typing: number): T[] {
    let target = -1
    for (let j = lines.length - 1; j >= 0; j--) if (j !== typing) { target = j; break }
    if (target < 0) return lines
    const others = lines.reduce((a, l, j) => (j === target ? a : a + (num(l.amount) || 0)), 0)
    const left = Math.round((total - others) * 100) / 100
    return lines.map((l, j) => (j === target ? { ...l, amount: left > 0 ? left.toFixed(2) : '' } : l))
  }

  function setPayLine(i: number, patch: Partial<{ method: string; amount: string }>) {
    setPayEdit(p => {
      if (!p) return p
      const lines = p.lines.map((l, j) => j === i ? { ...l, ...patch } : l)
      return withLines(p, patch.amount !== undefined ? balanceLines(lines, Number(p.order.total), i) : lines)
    })
  }

  function addPayLine() {
    setPayEdit(p => {
      if (!p) return p
      const left = Math.round((Number(p.order.total) - p.lines.reduce((a, l) => a + (num(l.amount) || 0), 0)) * 100) / 100
      const used = new Set(p.lines.map(l => l.method))
      const method = PAY_METHODS.find(m => !used.has(m)) ?? PAY_METHODS[0]
      return withLines(p, [...p.lines, { method, amount: left > 0 ? left.toFixed(2) : '' }])
    })
  }

  // the cash handed over, and what is done with the excess
  function setCashReceived(received: string) {
    setPayEdit(p => {
      if (!p) return p
      const cash = { ...p.cash, received }
      return { ...p, cash: { ...cash, change: fitChange(cash.change, cashFigures(p.lines, cash).excessU) } }
    })
  }
  function setChangeRow(i: number, patch: Partial<ChangeRow>) {
    setPayEdit(p => {
      if (!p) return p
      const rows = p.cash.change.map((r, j) => j === i ? { ...r, ...patch } : r)
      const excessU = cashFigures(p.lines, p.cash).excessU
      return { ...p, cash: { ...p.cash, change: patch.amount !== undefined ? balanceLines(rows, excessU, i) : rows } }
    })
  }
  function addChangeRow() {
    setPayEdit(p => {
      if (!p) return p
      const used = new Set(p.cash.change.map(r => r.kind))
      const kind = CHANGE_KINDS.find(k => !used.has(k.kind))?.kind ?? 'cash'
      return { ...p, cash: { ...p.cash, change: [...p.cash.change, { kind, amount: '' }] } }
    })
  }
  function removeChangeRow(i: number) {
    setPayEdit(p => {
      if (!p) return p
      const rows = p.cash.change.filter((_, j) => j !== i)
      return { ...p, cash: { ...p.cash, change: fitChange(rows, cashFigures(p.lines, p.cash).excessU) } }
    })
  }

  async function savePayment() {
    if (!payEdit) return
    const { order, lines } = payEdit
    const parts = lines.map(l => ({ method: l.method, amount: num(l.amount) })).filter(l => l.amount > 0)
    if (!parts.length) { setPayError('Escribe el monto de cada forma de pago'); return }
    const total = Number(order.total)
    if (Math.abs(parts.reduce((a, l) => a + l.amount, 0) - total) > 0.01) { setPayError(`Las partes deben sumar $${total.toFixed(2)}`); return }
    // the cash handed over, and what was done with what is left (in dollars, whatever the screen counted in)
    let cashBody: { received: number; change: { kind: ChangeKind; amount: number }[] } | undefined
    const fig = cashFigures(lines, payEdit.cash)
    if (fig.has) {
      const u = (n: number) => (fig.bs ? `Bs ${n.toFixed(2)}` : `$${n.toFixed(2)}`)
      if (fig.excessU < -0.004) { setPayError(`El cliente debe entregar al menos ${u(fig.dueU)} en efectivo`); return }
      const rows = payEdit.cash.change.map(c => ({ kind: c.kind, amount: num(c.amount) })).filter(c => c.amount > 0)
      const received = round2(fig.recU / fig.f)
      const change = rows.map(c => ({ kind: c.kind, amount: round2(c.amount / fig.f) }))
      if (fig.excessU > 0.004) {
        if (!rows.length || Math.abs(rows.reduce((a, c) => a + c.amount, 0) - fig.excessU) > 0.02) { setPayError(`Di qué hiciste con los ${u(fig.excessU)} que sobran`); return }
        // a cent lost converting from bolívares goes to the last row
        const gap = round2((received - fig.due) - change.reduce((a, c) => a + c.amount, 0))
        change[change.length - 1].amount = round2(change[change.length - 1].amount + gap)
      }
      cashBody = { received, change: fig.excessU > 0.004 ? change : [] }
    }
    const pin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
    setPaySaving(true); setPayError('')
    try {
      const res = await fetch('/api/caja', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cajero-pin': pin },
        body: JSON.stringify({ action: 'set_payment', orderId: order.id, storeId, split: parts, cash: cashBody, verifiedBy: cajeraName }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setPayError(json.error ?? 'No se pudo guardar el pago'); return }
      setOrders(prev => prev.map(o => o.id === order.id ? { ...o, ...json.update } : o))
      setPayEdit(null)
      doFetch(pin) // brings the accounts receivable list up to date too
    } catch {
      setPayError('Error de conexion. Intentalo de nuevo.')
    } finally {
      setPaySaving(false)
    }
  }

  // ── Close or open the store (no new orders while it is closed): asks for a cashier's code and the cash ──
  // Opening takes the float of the day; closing, everything counted in the register (float included)
  async function setStoreClosed(closed: boolean, code: string, cash: string, floatOnly = false) {
    const pin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
    const amount = num(cash)
    if (!Number.isFinite(amount) || amount < 0) { setStoreError(closed ? 'Escribe el efectivo que hay en caja' : 'Escribe el fondo de caja'); return }
    setStoreBusy(true); setStoreError('')
    try {
      const res = await fetch('/api/caja', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cajero-pin': pin },
        body: JSON.stringify(floatOnly
          ? { action: 'cash_start', storeId, code, cash: amount, verifiedBy: cajeraName }
          : { action: 'set_store_closed', storeId, closed, code, cash: amount, verifiedBy: cajeraName }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setStoreError(json.error ?? 'No se pudo guardar'); return }
      setStoreCode(null)
      doFetch(pin)
    } catch {
      setStoreError('Error de conexion. Intentalo de nuevo.')
    } finally {
      setStoreBusy(false)
    }
  }

  // ── Accounts receivable (CXC): collect what a customer owes ──
  function openCxcCollect(order: Order, e?: React.MouseEvent) {
    e?.stopPropagation()
    setCxcError('')
    setCxcCollect({ order, method: 'Efectivo USD' })
  }

  async function saveCxcCollect() {
    if (!cxcCollect) return
    const { order, method } = cxcCollect
    const pin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
    setCxcSaving(true); setCxcError('')
    try {
      const res = await fetch('/api/caja', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cajero-pin': pin },
        body: JSON.stringify({ action: 'cxc_collect', orderId: order.id, storeId, method, verifiedBy: cajeraName }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setCxcError(json.error ?? 'No se pudo registrar el cobro'); if (res.status === 409) doFetch(pin); return }
      setOrders(prev => prev.map(o => o.id === order.id ? { ...o, ...json.update } : o))
      setCxc(prev => ({
        open: prev.open.filter(o => o.id !== order.id),
        collected: [{ ...order, ...json.update }, ...prev.collected.filter(o => o.id !== order.id)],
      }))
      setCxcCollect(null)
    } catch {
      setCxcError('Error de conexion. Intentalo de nuevo.')
    } finally {
      setCxcSaving(false)
    }
  }

  // ── Delivery adjustment: the customer's pin was in the wrong spot, so they paid too little for the delivery ──
  // The difference is sent to the customer and credited in full to the driver who took the delivery
  function openAdjust(order: Order, delivery: DeliveryInfo, e?: React.MouseEvent) {
    e?.stopPropagation()
    setAdjError('')
    setAdjEdit({ order, delivery, zoneId: '', amount: '', reason: '', made: null })
  }

  // choosing the zone it really is fills in the difference with what that zone costs over what was paid
  function pickAdjustZone(zoneId: string) {
    setAdjEdit(a => {
      if (!a) return a
      const zone = zones.find(z => z.id === zoneId)
      const diff = zone ? round2(zone.fee - a.delivery.fee) : 0
      return { ...a, zoneId, amount: diff > 0 ? diff.toFixed(2) : '', reason: zone ? `Ubicaci\u00f3n en el mapa: la zona real es ${zone.name}` : a.reason }
    })
  }

  async function postAdjust(body: Record<string, unknown>) {
    const pin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
    const res = await fetch('/api/caja', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cajero-pin': pin },
      body: JSON.stringify({ ...body, storeId, verifiedBy: cajeraName }),
    })
    const json = await res.json().catch(() => ({}))
    return { ok: res.ok, json }
  }

  async function saveAdjust() {
    if (!adjEdit) return
    const amount = num(adjEdit.amount)
    if (!(amount > 0)) { setAdjError('Escribe la diferencia a cobrar'); return }
    setAdjSaving(true); setAdjError('')
    try {
      const zone = zones.find(z => z.id === adjEdit.zoneId)
      const { ok, json } = await postAdjust({ action: 'delivery_adjust', orderId: adjEdit.order.id, amount, reason: adjEdit.reason, realZone: zone?.name })
      if (!ok) { setAdjError(json.error ?? 'No se pudo guardar el ajuste'); return }
      setAdjustments(prev => [json.adjustment as Adjustment, ...prev])
      setAdjEdit(a => a && { ...a, made: json.adjustment as Adjustment })
    } catch {
      setAdjError('Error de conexion. Intentalo de nuevo.')
    } finally {
      setAdjSaving(false)
    }
  }

  // the WhatsApp message with the difference to pay
  function adjustMessage(a: Adjustment) {
    const o = orders.find(x => x.id === a.order_id)
    const bs = bcvRate > 0 ? ` (Bs ${(a.amount * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} al cambio de hoy)` : ''
    return `Hola ${o?.customer_name ?? ''}, te escribimos de ${storeName}. La ubicaci\u00f3n que marcaste en el mapa para tu pedido${o?.order_number != null ? ` #${o.order_number}` : ''} qued\u00f3 en otra zona de delivery${a.real_zone ? ` (${a.real_zone})` : ''}, por eso el delivery te sali\u00f3 m\u00e1s barato. Falta la diferencia: $${a.amount.toFixed(2)}${bs}. Resp\u00f3ndenos por aqu\u00ed para coordinar el pago. \u00a1Gracias!`
  }

  async function adjustSent(a: Adjustment) {
    if (a.sent_at) return
    const { ok, json } = await postAdjust({ action: 'delivery_adjust_sent', adjustmentId: a.id })
    if (ok) {
      setAdjustments(prev => prev.map(x => x.id === a.id ? { ...x, ...json.update } : x))
      setAdjEdit(e => (e?.made?.id === a.id ? { ...e, made: { ...e.made, ...json.update } } : e))
    }
  }

  async function adjustPaid() {
    if (!adjPay) return
    setAdjSaving(true); setAdjError('')
    try {
      const { ok, json } = await postAdjust({ action: 'delivery_adjust_paid', adjustmentId: adjPay.adj.id, method: adjPay.method })
      if (!ok) { setAdjError(json.error ?? 'No se pudo guardar'); return }
      setAdjustments(prev => prev.map(x => x.id === adjPay.adj.id ? { ...x, ...json.update } : x))
      setAdjPay(null)
    } catch {
      setAdjError('Error de conexion. Intentalo de nuevo.')
    } finally {
      setAdjSaving(false)
    }
  }

  async function adjustCancel(a: Adjustment) {
    if (!confirm(`Quitar el ajuste de $${a.amount.toFixed(2)}? Deja de sumarse al despachador.`)) return
    const { ok, json } = await postAdjust({ action: 'delivery_adjust_cancel', adjustmentId: a.id })
    if (!ok) { alert(json.error ?? 'No se pudo quitar el ajuste'); return }
    setAdjustments(prev => prev.filter(x => x.id !== a.id))
    setAdjEdit(null)
  }

  async function openOrder(order: Order, e?: React.MouseEvent) {
    e?.stopPropagation()
    setOrderView({ order, items: null, notes: null, deliveryType: order.delivery_type, error: '' })
    const pin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
    const fail = (error: string) => setOrderView(v => (v && v.order.id === order.id ? { ...v, error } : v))
    try {
      const res = await fetch(`/api/caja?storeId=${storeId}&orderId=${order.id}`, { headers: { 'x-cajero-pin': pin } })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { fail(json.error ?? 'No se pudo cargar el pedido'); return }
      setOrderView(v => (v && v.order.id === order.id
        ? { ...v, items: json.items ?? [], notes: json.customer_notes ?? null, deliveryType: json.delivery_type ?? v.deliveryType }
        : v))
    } catch {
      fail('Error de conexion. Intentalo de nuevo.')
    }
  }

  function openNoteEditor(order: Order, e: React.MouseEvent) {
    e.stopPropagation()
    setNoteError('')
    setNoteEdit({ order, text: order.payment_note ?? '' })
  }

  async function saveNote() {
    if (!noteEdit) return
    const { order, text } = noteEdit
    const pin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
    setNoteSaving(true); setNoteError('')
    try {
      const res = await fetch('/api/caja', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cajero-pin': pin },
        body: JSON.stringify({ action: 'set_note', orderId: order.id, storeId, note: text, verifiedBy: cajeraName }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setNoteError(json.error ?? 'No se pudo guardar la nota'); return }
      setOrders(prev => prev.map(o => o.id === order.id ? { ...o, ...json.update } : o))
      setNoteEdit(null)
    } catch {
      setNoteError('Error de conexion. Intentalo de nuevo.')
    } finally {
      setNoteSaving(false)
    }
  }

  // one part of a payment, in its own currency
  const lineAmount = (l: { method: string; amount: number }) => {
    const i = getCurrencyInfo(l.method)
    if (i.currency === 'VES') {
      return bcvRate > 0 ? `Bs ${(l.amount * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `$${l.amount.toFixed(2)}`
    }
    return `${i.symbol}${l.amount.toFixed(2)}`
  }

  // a kiosk call to charge on the point-of-sale terminal (not cash)
  const isPos = (o: Order) => /punto/i.test(o.payment_method ?? '')
  // ── Kiosk customers waiting to pay cash (or by card on the terminal) ──
  // Each one shows as a loud alert at the top (with a chime every few
  // seconds) until "Cobrado" marks its payment collected — which also tells
  // the kiosk, so it frees itself for the next customer
  const toCollect = orders.filter(o =>
    o.cash_call_at && o.payment_status !== 'approved' && o.status !== 'cancelled' && isToday(o.cash_call_at))
  // loud: someone waiting at a kiosk; quiet: online orders paid on the
  // point-of-sale terminal at pickup or on delivery
  const cashCalls = toCollect.filter(o => o.from_kiosk)
  const posToCollect = toCollect.filter(o => !o.from_kiosk)
  const calling = cashCalls.length > 0
  useEffect(() => {
    const unlock = () => {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AC) return
      if (!audioRef.current) audioRef.current = new AC()
      audioRef.current.resume().then(() => setSoundOn(audioRef.current?.state === 'running')).catch(() => {})
    }
    window.addEventListener('pointerdown', unlock)
    return () => window.removeEventListener('pointerdown', unlock)
  }, [])
  useEffect(() => {
    if (!calling) return
    const ring = () => { const ctx = audioRef.current; if (ctx && ctx.state === 'running') chime(ctx) }
    ring()
    const t = setInterval(ring, 7000)
    return () => clearInterval(t)
  }, [calling, soundOn])
  // any new charge to collect (online point of sale too) chimes once
  const seenToCollect = useRef<Set<string> | null>(null)
  const toCollectKey = toCollect.map(o => o.id).join(',')
  useEffect(() => {
    const ids = toCollectKey ? toCollectKey.split(',') : []
    const seen = seenToCollect.current
    seenToCollect.current = new Set(ids)
    if (!seen) return // (first load: nothing is "new")
    if (ids.some(id => !seen.has(id))) { const ctx = audioRef.current; if (ctx && ctx.state === 'running') chime(ctx) }
  }, [toCollectKey])
  // the count in the tab's title, seen even from another tab
  useEffect(() => {
    const base = 'Caja'
    document.title = toCollect.length ? `(${toCollect.length}) Por cobrar · ${base}` : base
  }, [toCollect.length])
  // keep the screen awake while Caja is open (re-asked when it comes back)
  useEffect(() => {
    if (authState !== 'ok') return
    type WakeLock = { release: () => Promise<void> }
    let lock: WakeLock | null = null
    const ask = async () => {
      try {
        const wl = (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<WakeLock> } }).wakeLock
        if (wl && document.visibilityState === 'visible') lock = await wl.request('screen')
      } catch { /* not allowed here: fine */ }
    }
    ask()
    const again = () => { if (document.visibilityState === 'visible') ask() }
    document.addEventListener('visibilitychange', again)
    return () => { document.removeEventListener('visibilitychange', again); lock?.release().catch(() => {}) }
  }, [authState])

  async function collectCash(orderId: string) {
    const pin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
    setVerifying(prev => new Set(prev).add(orderId))
    try {
      const res = await fetch('/api/caja', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cajero-pin': pin },
        body: JSON.stringify({ orderId, storeId, status: 'approved', verifiedBy: cajeraName }),
      })
      if (res.ok) {
        setOrders(prev => prev.map(o =>
          o.id === orderId ? { ...o, payment_status: 'approved', payment_verified_by: cajeraName } : o
        ))
      }
    } finally {
      setVerifying(prev => { const s = new Set(prev); s.delete(orderId); return s })
    }
  }

  function logout() {
    sessionStorage.removeItem(SESSION_KEY(storeId))
    sessionStorage.removeItem(SESSION_CAJERA(storeId))
    setCajeraName('')
    setPinInput('')
    setPinError('')
    setAuthState('pin')
  }

  // ── SCREENS ──
  if (authState === 'checking') return (
    <div className="cj-loading"><div className="cj-spinner" /></div>
  )

  if (authState === 'notfound') return (
    <div className="cj-loading">
      <div style={{ fontWeight: 700, fontSize: 16 }}>Caja no encontrada</div>
      <div style={{ fontSize: 13, color: '#94A3B8', marginTop: 4 }}>Verifica el link con el administrador</div>
    </div>
  )

  if (authState === 'error') return (
    <div className="cj-loading">
      <div style={{ fontWeight: 700, fontSize: 16, color: '#DC2626' }}>Error de conexion</div>
      <div style={{ fontSize: 13, color: '#94A3B8', marginTop: 4, textAlign: 'center', maxWidth: 260 }}>
        No se pudo conectar con el servidor. Revisa la conexion y vuelve a intentar.
      </div>
      <button
        onClick={() => {
          setAuthState('checking')
          const pin = sessionStorage.getItem(SESSION_KEY(storeId)) ?? ''
          doFetch(pin).then(r => {
            if (r.ok) setAuthState('ok')
            else if (r.requiresPin) setAuthState('pin')
            else setAuthState('error')
          })
        }}
        style={{ marginTop: 16, background: '#7C3AED', color: 'white', border: 'none', borderRadius: 10, padding: '10px 24px', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
      >
        Reintentar
      </button>
    </div>
  )

  if (authState === 'pin') return (
    <div className="cj-pin-screen" onContextMenu={e => e.preventDefault()}>
      <div className="cj-pin-card">
        <div className="cj-pin-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" width="32" height="32">
            <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"/>
          </svg>
        </div>
        <h1 className="cj-pin-title">Caja — Acceso restringido</h1>
        <p className="cj-pin-sub">Ingresa el PIN proporcionado por el administrador</p>
        <input
          ref={pinRef}
          className="cj-pin-input"
          type="password"
          inputMode="numeric"
          placeholder="PIN"
          value={pinInput}
          onChange={e => { setPinInput(e.target.value); setPinError('') }}
          onKeyDown={e => e.key === 'Enter' && submitPin()}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
        />
        {pinError && <div className="cj-pin-error">{pinError}</div>}
        <button className="cj-pin-btn" onClick={submitPin} disabled={pinLoading || !pinInput.trim()}>
          {pinLoading ? 'Verificando...' : 'Entrar'}
        </button>
      </div>
    </div>
  )

  // ── MAIN APP ──
  const todayOrders = orders.filter(o => o.status !== 'cancelled' && isToday(o.created_at))

  const methodTotals = Object.values(
    todayOrders.reduce((acc, o) => {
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

  // today's sales (what is owed on CXC left out when the store prefers) and everything still owed
  const sales = salesSummary(todayOrders, cxcInSales)
  const openOwed = cxc.open.reduce((a, o) => a + Number(o.cxc_amount ?? 0), 0)
  const collectedToday = cxc.collected.filter(o => o.cxc_collected_at && isToday(o.cxc_collected_at)).reduce((a, o) => a + Number(o.cxc_amount ?? 0), 0)
  const cxcReminder = (o: Order) =>
    `Hola ${o.customer_name}, te escribimos de ${storeName}. Te recordamos que tienes un pago pendiente de $${Number(o.cxc_amount).toFixed(2)}${o.order_number != null ? ` (pedido #${o.order_number})` : ''}. ¿Cuándo podrías cancelarlo? Gracias.`

  const payTotal = payEdit ? Number(payEdit.order.total) : 0
  const payRemaining = payEdit ? Math.round((payTotal - payEdit.lines.reduce((a, l) => a + (num(l.amount) || 0), 0)) * 100) / 100 : 0
  const payFig = payEdit ? cashFigures(payEdit.lines, payEdit.cash) : null
  const payUnit = payFig?.bs ? 'Bs' : '$'
  const fmtU = (n: number) => (payFig?.bs ? `Bs ${n.toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `$${n.toFixed(2)}`)
  // the cash of today: handed over, and what became of the excess
  const cashToday = cashHandlingTotals(todayOrders)
  // delivery adjustments: what is still to be charged to customers, and what of it was recently paid
  const deliveryOf = new Map(deliveries.map(d => [d.order_id, d]))
  const adjOpen = adjustments.filter(a => !a.paid_at)
  const adjPaid = adjustments.filter(a => a.paid_at)
  const adjCustomer = (a: Adjustment) => orders.find(o => o.id === a.order_id)

  return (
    <div className="cj-root" onContextMenu={e => e.preventDefault()} style={{ userSelect: 'none' }}>

      {/* HEADER */}
      <header className="cj-header">
        <div className="cj-header-inner">
          <div>
            <div className="cj-header-title">Caja · {storeName}</div>
            <div className="cj-header-store">{cajeraName || 'Sin identificar'}</div>
          </div>
          <div className="cj-header-right">
            <div className="cj-update-time">
              {lastUpdate.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}
            </div>
            <button className="cj-logout-btn" onClick={logout} title="Cambiar cajera">
              <svg viewBox="0 0 20 20" fill="currentColor" width="15" height="15">
                <path fillRule="evenodd" d="M3 3a1 1 0 00-1 1v12a1 1 0 102 0V4a1 1 0 00-1-1zm10.293 9.293a1 1 0 001.414 1.414l3-3a1 1 0 000-1.414l-3-3a1 1 0 10-1.414 1.414L14.586 9H7a1 1 0 100 2h7.586l-1.293 1.293z" clipRule="evenodd"/>
              </svg>
            </button>
          </div>
        </div>
      </header>

      {/* THE STORE: open (taking orders) or closed */}
      <div className={`cj-store${storeState.open ? '' : ' closed'}`}>
        <div className="cj-store-text">
          {storeState.open
            ? <>Tienda abierta · recibe pedidos{shift?.opening_float != null ? <> · Fondo de caja <b>${shift.opening_float.toFixed(2)}</b></> : null}</>
            : storeState.reason === 'schedule'
              ? 'Tienda cerrada por horario · no recibe pedidos'
              : <>Tienda cerrada{storeState.by ? <> por <b>{storeState.by}</b></> : null}{storeState.at ? ` · ${when(storeState.at)}` : ''} · no recibe pedidos</>}
        </div>
        {(storeState.open || storeState.reason === 'manual') && (
          <div className="cj-store-btns">
            {storeState.open && !shift && (
              <button className="cj-store-btn" onClick={() => { setStoreError(''); setStoreCode({ closing: false, value: '', cash: '', floatOnly: true }) }} disabled={storeBusy}>
                Fondo de caja
              </button>
            )}
            <button className="cj-store-btn" onClick={() => { setStoreError(''); setStoreCode({ closing: storeState.open, value: '', cash: '' }) }} disabled={storeBusy}>
              {storeState.open ? 'Cerrar tienda' : 'Abrir tienda'}
            </button>
          </div>
        )}
      </div>

      {!soundOn && (
        <button type="button" className="cj-sound-banner">
          🔔 Toca aquí para activar el sonido de los cobros
        </button>
      )}

      {/* KIOSK CASH CALLS */}
      {calling && (
        <div className="cj-cash-calls" role="alert">
          {cashCalls.map(o => (
            <div key={o.id} className="cj-cash-call">
              <div className="cj-cash-call-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="30" height="30">
                  {isPos(o)
                    ? <><rect x="5" y="2.5" width="14" height="19" rx="2.5" /><rect x="8" y="5.5" width="8" height="5" rx="1" /><path d="M8.5 14h1M11.5 14h1M14.5 14h1M8.5 17h1M11.5 17h1M14.5 17h1" /></>
                    : <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.6" /><path d="M6 9.5v5M18 9.5v5" /></>}
                </svg>
              </div>
              <div className="cj-cash-call-text">
                <div className="cj-cash-call-kicker">{isPos(o) ? 'Cobro con punto de venta en el kiosko' : 'Cobro en efectivo en el kiosko'}</div>
                <div className="cj-cash-call-name">
                  {o.customer_name}{o.order_number != null ? <span> · #{o.order_number}</span> : null}
                </div>
                <button type="button" className="cj-view-link" onClick={() => openOrder(o)}>Ver pedido</button>
                {isPos(o) ? (
                  <div className="cj-cash-call-sub">
                    Lleva el punto de venta al kiosko y cobra <strong>{bcvRate > 0
                      ? `Bs ${(Number(o.total) * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      : `$${Number(o.total).toFixed(2)}`}</strong>{bcvRate > 0 ? ` ($${Number(o.total).toFixed(2)})` : ''}
                  </div>
                ) : (
                  <div className="cj-cash-call-sub">Ve al kiosko a cobrar <strong>${Number(o.total).toFixed(2)}</strong> y lleva el cambio</div>
                )}
              </div>
              <button className="cj-cash-call-btn" disabled={verifying.has(o.id)} onClick={() => (isPos(o) ? collectCash(o.id) : openPayEditor(o, undefined, true))}>
                {verifying.has(o.id) ? '...' : 'Cobrado'}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* ONLINE ORDERS TO CHARGE ON THE POINT-OF-SALE TERMINAL */}
      {posToCollect.length > 0 && (
        <div className="cj-pos-todo">
          <div className="cj-pos-todo-title">Por cobrar con punto de venta · {posToCollect.length}</div>
          {posToCollect.map(o => (
            <div key={o.id} className="cj-pos-todo-row">
              <div className="cj-pos-todo-text">
                <div className="cj-pos-todo-name">
                  {o.customer_name}{o.order_number != null ? <span> · #{o.order_number}</span> : null}
                </div>
                <button type="button" className="cj-view-link" onClick={() => openOrder(o)}>Ver pedido</button>
                <div className="cj-pos-todo-sub">
                  <strong>{bcvRate > 0
                    ? `Bs ${(Number(o.total) * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : `$${Number(o.total).toFixed(2)}`}</strong>{bcvRate > 0 ? ` ($${Number(o.total).toFixed(2)})` : ''}
                  {' · '}
                  {o.delivery_type === 'delivery' ? 'Delivery: que el repartidor lleve el punto de venta' : 'Viene a la caja a pagar · se confirma al cobrar'}
                </div>
              </div>
              <button className="cj-pos-todo-btn" disabled={verifying.has(o.id)} onClick={() => collectCash(o.id)}>
                {verifying.has(o.id) ? '...' : 'Cobrado'}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* ACCOUNTS RECEIVABLE (CXC): what customers still owe, kept until collected */}
      {(cxc.open.length > 0 || cxc.collected.length > 0) && (
        <div className="cj-cxc">
          <button type="button" className="cj-cxc-head cj-cxc-head--btn" onClick={toggleCxcHidden} aria-expanded={!cxcHidden}>
            <div className="cj-cxc-title">Cuentas por cobrar</div>
            <div className="cj-cxc-total">${openOwed.toFixed(2)} · {cxc.open.length}<span className={`cj-cxc-chev${cxcHidden ? '' : ' open'}`} aria-hidden="true">▾</span></div>
          </button>
          {!cxcHidden && (cxc.open.length === 0 ? (
            <div className="cj-cxc-empty">No hay cuentas pendientes.</div>
          ) : cxc.open.map(o => (
            <div key={o.id} className="cj-cxc-row">
              <div className="cj-cxc-main">
                <div className="cj-cxc-name">{o.customer_name}{o.order_number != null ? <span> · #{o.order_number}</span> : null}</div>
                <div className="cj-cxc-meta">
                  Puesta por <b>{o.cxc_by ?? 'Caja'}</b>{o.cxc_at ? <> · {when(o.cxc_at)} · {daysAgo(o.cxc_at)}</> : null}
                </div>
                {o.payment_note && (
                  <div className="cj-cxc-note">Nota: {o.payment_note}{o.payment_note_by ? <em> — {o.payment_note_by}</em> : null}</div>
                )}
              </div>
              <div className="cj-cxc-side">
                <div className="cj-cxc-amount">${Number(o.cxc_amount).toFixed(2)}</div>
                <div className="cj-cxc-actions">
                  <button className="cj-cxc-btn" onClick={e => openCxcCollect(o, e)}>Cobrar</button>
                  <button className="cj-note-btn" onClick={e => openOrder(o, e)}>Ver pedido</button>
                  <button className="cj-note-btn" onClick={e => openNoteEditor(o, e)}>{o.payment_note ? 'Editar nota' : '+ Nota'}</button>
                  {o.customer_phone && (
                    <a className="cj-note-btn" href={whatsappUrl(o.customer_phone, cxcReminder(o))} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>WhatsApp</a>
                  )}
                </div>
              </div>
            </div>
          )))}
          {!cxcHidden && cxc.collected.length > 0 && (
            <details className="cj-cxc-done">
              <summary>Cobradas en los últimos 30 días · {cxc.collected.length}{collectedToday > 0 ? ` · hoy $${collectedToday.toFixed(2)}` : ''}</summary>
              {cxc.collected.map(o => (
                <div key={o.id} className="cj-cxc-row cj-cxc-row--done">
                  <div className="cj-cxc-main">
                    <div className="cj-cxc-name">{o.customer_name}{o.order_number != null ? <span> · #{o.order_number}</span> : null}</div>
                    <div className="cj-cxc-meta">
                      Puesta por <b>{o.cxc_by ?? 'Caja'}</b> · cobrada por <b>{o.cxc_collected_by ?? 'Caja'}</b>
                      {o.cxc_collected_at ? <> · {when(o.cxc_collected_at)}</> : null}{o.cxc_collected_method ? <> · {o.cxc_collected_method}</> : null}
                    </div>
                  </div>
                  <div className="cj-cxc-side"><div className="cj-cxc-amount">${Number(o.cxc_amount).toFixed(2)}</div></div>
                </div>
              ))}
            </details>
          )}
        </div>
      )}

      {/* DELIVERY ADJUSTMENTS: the difference charged to customers whose pin was in the wrong spot */}
      {adjustments.length > 0 && (
        <div className="cj-adj">
          <div className="cj-adj-head">
            <div className="cj-adj-title">Ajustes de delivery</div>
            <div className="cj-adj-total">{adjOpen.length > 0 ? `$${adjOpen.reduce((s, a) => s + a.amount, 0).toFixed(2)} por cobrar · ${adjOpen.length}` : 'Todo cobrado'}</div>
          </div>
          {adjOpen.map(a => {
            const o = adjCustomer(a)
            return (
              <div key={a.id} className="cj-adj-row">
                <div className="cj-adj-main">
                  <div className="cj-adj-name">{o?.customer_name ?? 'Cliente'}{o?.order_number != null ? <span> · #{o.order_number}</span> : null}</div>
                  <div className="cj-adj-meta">
                    Se le suma a <b>{a.driver_name ?? 'el despachador'}</b>{a.real_zone ? <> · zona real {a.real_zone}</> : null} · {a.sent_at ? `enviado ${when(a.sent_at)}` : 'sin enviar al cliente'}
                  </div>
                </div>
                <div className="cj-adj-side">
                  <div className="cj-adj-amount">${a.amount.toFixed(2)}</div>
                  <div className="cj-adj-actions">
                    {o?.customer_phone ? (
                      <a className="cj-cxc-btn" href={whatsappUrl(o.customer_phone, adjustMessage(a))} target="_blank" rel="noopener noreferrer" onClick={() => adjustSent(a)}>
                        {a.sent_at ? 'Reenviar' : 'Enviar al cliente'}
                      </a>
                    ) : <span className="cj-adj-meta">Sin tel&eacute;fono</span>}
                    <button className="cj-note-btn" onClick={() => { setAdjError(''); setAdjPay({ adj: a, method: 'Pago M\u00f3vil' }) }}>Cobrado</button>
                    <button className="cj-note-btn" onClick={() => adjustCancel(a)}>Quitar</button>
                  </div>
                </div>
              </div>
            )
          })}
          {adjPaid.length > 0 && (
            <details className="cj-cxc-done">
              <summary>Cobrados &middot; {adjPaid.length}</summary>
              {adjPaid.map(a => (
                <div key={a.id} className="cj-adj-row cj-adj-row--done">
                  <div className="cj-adj-main">
                    <div className="cj-adj-name">{adjCustomer(a)?.customer_name ?? 'Cliente'}</div>
                    <div className="cj-adj-meta">Cobrado por <b>{a.paid_by ?? 'Caja'}</b> &middot; {a.paid_method}{a.paid_at ? <> &middot; {when(a.paid_at)}</> : null}</div>
                  </div>
                  <div className="cj-adj-side"><div className="cj-adj-amount">${a.amount.toFixed(2)}</div></div>
                </div>
              ))}
            </details>
          )}
        </div>
      )}

      {/* ORDER LIST */}
      <div className="cj-view">
        <div className="cj-list-header">
          {todayOrders.length} pedido{todayOrders.length !== 1 ? 's' : ''} hoy
        </div>

        {(todayOrders.length > 0 || openOwed > 0) && (
          <div className="cj-sum">
            <div className="cj-sum-card">
              <div className="cj-sum-label">Total vendido</div>
              <div className="cj-sum-amount">${sales.sold.toFixed(2)}</div>
              {!cxcInSales && sales.owed > 0 && <div className="cj-sum-sub">sin contar ${sales.owed.toFixed(2)} por cobrar</div>}
            </div>
            {openOwed > 0 && (
              <div className="cj-sum-card cj-sum-card--cxc">
                <div className="cj-sum-label">CXC por cobrar</div>
                <div className="cj-sum-amount">${openOwed.toFixed(2)}</div>
                <div className="cj-sum-sub">{cxc.open.length} cuenta{cxc.open.length !== 1 ? 's' : ''}</div>
              </div>
            )}
          </div>
        )}

        {methodTotals.length > 0 && (
          <div className="cj-totals">
            {methodTotals.map(m => {
              const isVES = m.currency === 'VES'
              const displayAmount = isVES
                ? bcvRate > 0
                  ? `Bs ${(m.total * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                  : 'Bs ...'
                : `${m.symbol}${m.total.toFixed(2)}`
              return (
                <div key={m.label} className="cj-total-card">
                  <div className="cj-total-label">{m.label}</div>
                  <div className="cj-total-amount">{displayAmount}</div>
                </div>
              )
            })}
          </div>
        )}

        {cashToday.received > 0 && (
          <div className="cj-cashday">
            <div className="cj-cashday-title">Efectivo de hoy</div>
            <div className="cj-cashday-grid">
              <div><span>Recibido</span><b>${cashToday.received.toFixed(2)}</b></div>
              {cashToday.changeCash > 0 && <div><span>Vuelto en efectivo</span><b>${cashToday.changeCash.toFixed(2)}</b></div>}
              {cashToday.changePm > 0 && <div><span>Vuelto por Pago M&oacute;vil</span><b>${cashToday.changePm.toFixed(2)}</b></div>}
              {cashToday.changeOther > 0 && <div><span>Otro vuelto</span><b>${cashToday.changeOther.toFixed(2)}</b></div>}
              {cashToday.tips > 0 && <div><span>Propinas</span><b>${cashToday.tips.toFixed(2)}</b></div>}
            </div>
          </div>
        )}

        {todayOrders.length === 0 ? (
          <div className="cj-empty">
            <svg viewBox="0 0 48 48" fill="none" stroke="#CBD5E1" strokeWidth="1.5" width="44" height="44">
              <rect x="6" y="10" width="36" height="28" rx="3"/>
              <path strokeLinecap="round" d="M14 20h20M14 26h12"/>
            </svg>
            <p>Sin pedidos hoy</p>
          </div>
        ) : (
          <div className="cj-proof-list">
            {todayOrders.map((order, idx) => {
              const info   = getCurrencyInfo(order.payment_method)
              const amount = Number(order.total)
              const isVES  = info.currency === 'VES'
              const displayAmount = isVES
                ? bcvRate > 0 ? `Bs ${(amount * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'Bs ...'
                : `${info.symbol}${amount.toFixed(2)}`
              const hasProof = !!order.payment_proof_url
              const orderNum = todayOrders.length - idx
              return (
                <div
                  key={order.id}
                  className={`cj-card${hasProof ? ' cj-card--proof' : ''}`}
                  onClick={() => hasProof && setLightbox(order.payment_proof_url!)}
                >
                  <div className="cj-card-row">
                    <div className="cj-card-left">
                      <div className="cj-card-name">
                        <span className="cj-order-num">#{orderNum}</span>
                        {order.customer_name}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="cj-method-tag">{info.label}</span>
                        {order.customer_phone && (
                          <a
                            href={whatsappUrl(order.customer_phone)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cj-wa-btn"
                            onClick={e => e.stopPropagation()}
                          >
                            <svg viewBox="0 0 24 24" fill="currentColor" width="21" height="21">
                              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                            </svg>
                          </a>
                        )}
                      </div>
                      {order.payment_split && order.payment_split.length > 0 && (
                        <div className="cj-split">
                          {order.payment_split.map(l => (
                            <span key={l.method}>{l.method} · <strong>{lineAmount(l)}</strong></span>
                          ))}
                        </div>
                      )}
                      {order.cash_handling && (
                        <div className="cj-cash-note">{cashHandlingText(order.cash_handling)}</div>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      {hasProof && (
                        <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16" style={{ color: '#94A3B8', flexShrink: 0 }}>
                          <path fillRule="evenodd" d="M4 3a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V5a2 2 0 00-2-2H4zm12 12H4l4-8 3 6 2-4 3 6z" clipRule="evenodd"/>
                        </svg>
                      )}
                      <div className="cj-card-amount-main">{displayAmount}</div>
                    </div>
                  </div>
                  <div className="cj-card-footer">
                    {order.payment_note && (
                      <div className="cj-note">
                        <span className="cj-note-k">Nota</span> {order.payment_note}
                        {order.payment_note_by && <em> — {order.payment_note_by}</em>}
                      </div>
                    )}
                    {order.payment_modified_by && (
                      <div className="cj-modified-badge">
                        MODIFICADO POR {order.payment_modified_by}
                        {order.payment_modified_at && (
                          <span> · {new Date(order.payment_modified_at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</span>
                        )}
                      </div>
                    )}
                    {order.cxc_amount != null && (
                      <div className={`cj-cxc-badge${order.cxc_collected_at ? ' done' : ''}`}>
                        {order.cxc_collected_at
                          ? <>CXC cobrada por <b>{order.cxc_collected_by ?? 'Caja'}</b> · {order.cxc_collected_method} · {when(order.cxc_collected_at)}</>
                          : <>CXC <b>${Number(order.cxc_amount).toFixed(2)}</b> por cobrar · puesta por <b>{order.cxc_by ?? 'Caja'}</b>{order.cxc_at ? <> · {when(order.cxc_at)}</> : null}</>}
                      </div>
                    )}
                    {adjustments.filter(a => a.order_id === order.id).map(a => (
                      <div key={a.id} className={`cj-adj-badge${a.paid_at ? ' done' : ''}`}>
                        Ajuste de delivery <b>${a.amount.toFixed(2)}</b> &middot; {a.paid_at ? 'cobrado' : 'por cobrar'}{a.driver_name ? <> &middot; para {a.driver_name}</> : null}
                      </div>
                    ))}
                    {order.payment_verified_by ? (
                      <div className="cj-footer-row">
                        <div className="cj-verified-badge">
                          <svg viewBox="0 0 20 20" fill="currentColor" width="14" height="14">
                            <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd"/>
                          </svg>
                          Verificado por {order.payment_verified_by}
                        </div>
                        <button className="cj-edit-btn" onClick={e => openPayEditor(order, e)}>Editar pago</button>
                      </div>
                    ) : (
                      <div className="cj-footer-row">
                        <button
                          className="cj-verify-btn"
                          disabled={verifying.has(order.id)}
                          onClick={e => (isCashOrder(order) ? openPayEditor(order, e, true) : verifyPayment(order.id, e))}
                        >
                          {verifying.has(order.id) ? 'Verificando...' : isCashOrder(order) ? 'Registrar efectivo' : 'Verificar pago'}
                        </button>
                        <button className="cj-mixed-btn" onClick={e => openPayEditor(order, e)}>Pago mixto</button>
                      </div>
                    )}
                    {isOpenCxc(order) && (
                      <div className="cj-footer-row">
                        <button className="cj-cxc-btn cj-cxc-btn--wide" onClick={e => openCxcCollect(order, e)}>Cobrar CXC ${Number(order.cxc_amount).toFixed(2)}</button>
                      </div>
                    )}
                    <div className="cj-footer-links">
                      <button className="cj-note-btn" onClick={e => openOrder(order, e)}>Ver pedido</button>
                      {deliveryOf.get(order.id) && (
                        <button className="cj-note-btn" onClick={e => openAdjust(order, deliveryOf.get(order.id)!, e)}>Ajuste de delivery</button>
                      )}
                      <button className="cj-note-btn" onClick={e => openNoteEditor(order, e)}>
                        {order.payment_note ? 'Editar nota' : '+ Agregar nota'}
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* PAYMENT EDITOR: a mixed payment, or changing one already recorded */}
      {payEdit && (
        <div className="cj-modal" onClick={() => { if (!paySaving) setPayEdit(null) }}>
          <div className="cj-modal-card" onClick={e => e.stopPropagation()}>
            <div className="cj-modal-title">{payEdit.quick && !isRecorded(payEdit.order) ? 'Cobrar en efectivo' : isRecorded(payEdit.order) ? 'Editar pago' : 'Pago mixto'}</div>
            <div className="cj-modal-sub">
              {payEdit.order.customer_name} · Total <strong>${payTotal.toFixed(2)}</strong>
              {bcvRate > 0 && ` (Bs ${(payTotal * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`}
            </div>
            <div className="cj-modal-hint">Escribe un monto y el resto se calcula solo.</div>

            {payEdit.lines.map((l, i) => {
              const amt = num(l.amount)
              return (
                <div className="cj-pay-line" key={i}>
                  <select className="cj-pay-select" value={l.method} onChange={e => setPayLine(i, { method: e.target.value })}>
                    {PAY_METHODS.map(m => <option key={m} value={m}>{METHOD_LABEL(m)}</option>)}
                  </select>
                  <div className="cj-pay-amount-wrap">
                    <span>$</span>
                    <input
                      className="cj-pay-input"
                      inputMode="decimal"
                      value={l.amount}
                      onChange={e => setPayLine(i, { amount: e.target.value.replace(/[^\d.,]/g, '') })}
                      placeholder="0.00"
                      autoComplete="off"
                    />
                  </div>
                  {payEdit.lines.length > 1 && (
                    <button className="cj-pay-del" aria-label="Quitar" onClick={() => setPayEdit(p => p && withLines(p, balanceLines(p.lines.filter((_, j) => j !== i), Number(p.order.total), -1)))}>×</button>
                  )}
                  {amt > 0 && (
                    <div className="cj-pay-guide">
                      {l.method === CXC
                        ? <>Queda por cobrar <strong>${amt.toFixed(2)}</strong></>
                        : <>Cobrar <strong>{lineAmount({ method: l.method, amount: amt })}</strong></>}
                    </div>
                  )}
                </div>
              )
            })}

            {payEdit.lines.length < PAY_METHODS.length && (
              <button className="cj-pay-add" onClick={addPayLine}>+ Agregar forma de pago</button>
            )}

            <div className={`cj-pay-remaining ${Math.abs(payRemaining) < 0.01 ? 'ok' : 'off'}`}>
              {Math.abs(payRemaining) < 0.01
                ? 'La suma coincide con el total'
                : payRemaining > 0 ? `Faltan $${payRemaining.toFixed(2)}` : `Te pasas por $${Math.abs(payRemaining).toFixed(2)}`}
            </div>

            {payFig?.has && (
              <div className="cj-cash-box">
                <div className="cj-cash-title">Efectivo recibido</div>
                <div className="cj-cash-due">Cobrar en efectivo <strong>{fmtU(payFig.dueU)}</strong></div>
                <div className="cj-pay-amount-wrap">
                  <span>{payUnit}</span>
                  <input
                    className="cj-pay-input"
                    inputMode="decimal"
                    value={payEdit.cash.received}
                    onChange={e => setCashReceived(e.target.value.replace(/[^\d.,]/g, ''))}
                    placeholder={`El cliente entreg\u00f3 ${payFig.dueU.toFixed(2)}`}
                    autoComplete="off"
                  />
                </div>
                <div className="cj-cash-chips">
                  <button type="button" className={payEdit.cash.received === '' ? 'on' : ''} onClick={() => setCashReceived('')}>Exacto</button>
                  {!payFig.bs && [1, 2, 5, 10, 20, 50, 100].filter(b => b > payFig.dueU + 0.004).slice(0, 3).map(b => (
                    <button key={b} type="button" className={num(payEdit.cash.received) === b ? 'on' : ''} onClick={() => setCashReceived(String(b))}>${b}</button>
                  ))}
                </div>

                {payFig.excessU < -0.004 ? (
                  <div className="cj-pay-remaining off">Faltan {fmtU(Math.abs(payFig.excessU))} en efectivo</div>
                ) : payFig.excessU > 0.004 ? (
                  <>
                    <div className="cj-cash-excess">Sobran <strong>{fmtU(payFig.excessU)}</strong> · ¿qu&eacute; haces con el resto?</div>
                    {payEdit.cash.change.map((r, i) => {
                      const amt = num(r.amount)
                      return (
                        <div className="cj-pay-line" key={i}>
                          <select className="cj-pay-select" value={r.kind} onChange={e => setChangeRow(i, { kind: e.target.value as ChangeKind })}>
                            {CHANGE_KINDS.map(k => <option key={k.kind} value={k.kind}>{k.label}</option>)}
                          </select>
                          <div className="cj-pay-amount-wrap">
                            <span>{payUnit}</span>
                            <input
                              className="cj-pay-input"
                              inputMode="decimal"
                              value={r.amount}
                              onChange={e => setChangeRow(i, { amount: e.target.value.replace(/[^\d.,]/g, '') })}
                              placeholder="0.00"
                              autoComplete="off"
                            />
                          </div>
                          {payEdit.cash.change.length > 1 ? (
                            <button className="cj-pay-del" aria-label="Quitar" onClick={() => removeChangeRow(i)}>&times;</button>
                          ) : <span />}
                          {r.kind === 'pago_movil' && amt > 0 && !payFig.bs && bcvRate > 0 && (
                            <div className="cj-pay-guide">Env&iacute;a <strong>Bs {(amt * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> por Pago M&oacute;vil</div>
                          )}
                          {r.kind === 'tip' && amt > 0 && <div className="cj-pay-guide">Queda como propina en caja</div>}
                        </div>
                      )
                    })}
                    {payEdit.cash.change.length < CHANGE_KINDS.length && (
                      <button className="cj-pay-add" onClick={addChangeRow}>+ Dividir el resto</button>
                    )}
                  </>
                ) : (
                  <div className="cj-pay-remaining ok">Pago exacto, sin vuelto</div>
                )}
              </div>
            )}
            {payEdit.lines.some(l => l.method === CXC) && (
              <div className="cj-modal-note">La parte en CXC queda en Cuentas por cobrar, puesta por {cajeraName || 'Caja'}, hasta que se cobre.</div>
            )}
            {isRecorded(payEdit.order) && (
              <div className="cj-modal-note">Quedará marcado como MODIFICADO POR {cajeraName || 'Caja'}.</div>
            )}
            {payError && <div className="cj-pin-error">{payError}</div>}

            <div className="cj-modal-actions">
              <button className="cj-modal-cancel" disabled={paySaving} onClick={() => setPayEdit(null)}>Cancelar</button>
              <button className="cj-modal-save" disabled={paySaving || Math.abs(payRemaining) >= 0.01} onClick={savePayment}>
                {paySaving ? 'Guardando...' : 'Guardar pago'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELIVERY ADJUSTMENT EDITOR: the real zone, the difference to charge and the message to the customer */}
      {adjEdit && (
        <div className="cj-modal" onClick={() => { if (!adjSaving) setAdjEdit(null) }}>
          <div className="cj-modal-card" onClick={e => e.stopPropagation()}>
            <div className="cj-modal-title">Ajuste de delivery</div>
            <div className="cj-modal-sub">
              {adjEdit.order.customer_name}{adjEdit.order.order_number != null ? ` · #${adjEdit.order.order_number}` : ''}
              {' · '}Delivery pagado <strong>${adjEdit.delivery.fee.toFixed(2)}</strong>{adjEdit.delivery.zone ? ` (${adjEdit.delivery.zone})` : ''}
            </div>

            {!adjEdit.made ? (
              <>
                <div className="cj-adj-note">
                  Si el cliente marc&oacute; mal su ubicaci&oacute;n y pag&oacute; de menos, cobra la diferencia. Se le env&iacute;a al cliente y se suma completa a {adjEdit.delivery.driver ?? 'su despachador'}.
                </div>
                {!adjEdit.delivery.driver_id && (
                  <div className="cj-pin-error">Este delivery no tiene despachador. As&iacute;gnalo primero: el ajuste se le suma a &eacute;l.</div>
                )}
                <label className="cj-adj-label">Zona real de la entrega</label>
                <select className="cj-pay-select cj-adj-field" value={adjEdit.zoneId} onChange={e => pickAdjustZone(e.target.value)}>
                  <option value="">Elegir zona&hellip;</option>
                  {zones.map(z => <option key={z.id} value={z.id}>{z.name} &middot; ${z.fee.toFixed(2)}</option>)}
                </select>
                <label className="cj-adj-label">Diferencia a cobrar</label>
                <div className="cj-pay-amount-wrap">
                  <span>$</span>
                  <input
                    className="cj-pay-input"
                    inputMode="decimal"
                    value={adjEdit.amount}
                    onChange={e => setAdjEdit(a => a && { ...a, amount: e.target.value.replace(/[^\d.,]/g, '') })}
                    placeholder="0.00"
                    autoComplete="off"
                  />
                </div>
                {num(adjEdit.amount) > 0 && bcvRate > 0 && (
                  <div className="cj-pay-guide" style={{ marginTop: 6 }}>Son <strong>Bs {(num(adjEdit.amount) * bcvRate).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> al cambio de hoy</div>
                )}
                <label className="cj-adj-label">Motivo (opcional)</label>
                <input
                  className="cj-pay-select cj-adj-field"
                  value={adjEdit.reason}
                  maxLength={200}
                  onChange={e => setAdjEdit(a => a && { ...a, reason: e.target.value })}
                  placeholder="Ubicación marcada en otra zona"
                  autoComplete="off"
                />
                {adjError && <div className="cj-pin-error">{adjError}</div>}
                <div className="cj-modal-actions">
                  <button className="cj-modal-cancel" disabled={adjSaving} onClick={() => setAdjEdit(null)}>Cancelar</button>
                  <button className="cj-modal-save" disabled={adjSaving || !adjEdit.delivery.driver_id || !(num(adjEdit.amount) > 0)} onClick={saveAdjust}>
                    {adjSaving ? 'Guardando...' : 'Crear ajuste'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="cj-adj-done">
                  Ajuste de <strong>${adjEdit.made.amount.toFixed(2)}</strong> creado. Ya se le sum&oacute; a <strong>{adjEdit.made.driver_name ?? 'el despachador'}</strong>.
                </div>
                {adjEdit.order.customer_phone ? (
                  <a className="cj-modal-save cj-adj-send" href={whatsappUrl(adjEdit.order.customer_phone, adjustMessage(adjEdit.made))} target="_blank" rel="noopener noreferrer" onClick={() => adjustSent(adjEdit.made!)}>
                    {adjEdit.made.sent_at ? 'Reenviar al cliente por WhatsApp' : 'Enviar al cliente por WhatsApp'}
                  </a>
                ) : <div className="cj-modal-note">El cliente no dej&oacute; tel&eacute;fono: av&iacute;sale por otro medio.</div>}
                <div className="cj-modal-actions">
                  <button className="cj-modal-cancel" onClick={() => adjustCancel(adjEdit.made!)}>Quitar ajuste</button>
                  <button className="cj-modal-cancel" onClick={() => setAdjEdit(null)}>Cerrar</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* DELIVERY ADJUSTMENT PAID: how the customer paid the difference */}
      {adjPay && (
        <div className="cj-modal" onClick={() => { if (!adjSaving) setAdjPay(null) }}>
          <div className="cj-modal-card" onClick={e => e.stopPropagation()}>
            <div className="cj-modal-title">Ajuste cobrado</div>
            <div className="cj-modal-sub">{adjCustomer(adjPay.adj)?.customer_name ?? 'Cliente'} &middot; <strong>${adjPay.adj.amount.toFixed(2)}</strong></div>
            <label className="cj-adj-label">&iquest;C&oacute;mo pag&oacute;?</label>
            <select className="cj-pay-select cj-adj-field" value={adjPay.method} onChange={e => setAdjPay(p => p && { ...p, method: e.target.value })}>
              {COLLECT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            {adjError && <div className="cj-pin-error">{adjError}</div>}
            <div className="cj-modal-actions">
              <button className="cj-modal-cancel" disabled={adjSaving} onClick={() => setAdjPay(null)}>Cancelar</button>
              <button className="cj-modal-save" disabled={adjSaving} onClick={adjustPaid}>{adjSaving ? 'Guardando...' : 'Marcar cobrado'}</button>
            </div>
          </div>
        </div>
      )}

      {/* CLOSE / OPEN THE STORE: needs the code of the cashier doing it */}
      {storeCode && (
        <div className="cj-modal" onClick={() => { if (!storeBusy) setStoreCode(null) }}>
          <div className="cj-modal-card" onClick={e => e.stopPropagation()}>
            <div className="cj-modal-title">{storeCode.floatOnly ? 'Fondo de caja' : storeCode.closing ? 'Cerrar tienda' : 'Abrir tienda'}</div>
            <div className="cj-modal-sub">{storeCode.floatOnly ? 'El efectivo con el que empieza la caja hoy.' : storeCode.closing ? 'No entrarán más pedidos hasta que se abra de nuevo.' : 'La tienda volverá a recibir pedidos.'}</div>
            <div className="cj-modal-note" style={{ marginBottom: 6 }}>
              {storeCode.closing ? 'Efectivo total en caja, con el fondo ($)' : 'Fondo de caja de hoy ($)'}
            </div>
            <div className="cj-pay-amount-wrap" style={{ marginBottom: 10 }}>
              <input
                className="cj-pay-input"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                autoFocus
                placeholder="0.00"
                value={storeCode.cash}
                onChange={e => setStoreCode(c => c && { ...c, cash: e.target.value })}
              />
            </div>
            {storeCode.closing && <div className="cj-modal-note" style={{ marginBottom: 10 }}>Cuenta todo el efectivo de la caja (dólares y bolívares, estos en su valor en $) y escríbelo aquí.</div>}
            <div className="cj-pay-amount-wrap" style={{ marginBottom: 10 }}>
              <input
                className="cj-pay-input"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                placeholder="Código del cajero"
                value={storeCode.value}
                onChange={e => setStoreCode(c => c && { ...c, value: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter' && storeCode.value.trim() && storeCode.cash.trim() && !storeBusy) setStoreClosed(storeCode.closing, storeCode.value, storeCode.cash, storeCode.floatOnly) }}
              />
            </div>
            <div className="cj-modal-note">Queda registrado con el nombre de quien pone su código.</div>
            {storeError && <div className="cj-pin-error">{storeError}</div>}
            <div className="cj-modal-actions">
              <button className="cj-modal-cancel" disabled={storeBusy} onClick={() => setStoreCode(null)}>Cancelar</button>
              <button
                className="cj-modal-save"
                style={storeCode.closing ? { background: '#DC2626' } : { background: '#16A34A' }}
                disabled={storeBusy || !storeCode.value.trim() || !storeCode.cash.trim()}
                onClick={() => setStoreClosed(storeCode.closing, storeCode.value, storeCode.cash, storeCode.floatOnly)}
              >
                {storeBusy ? 'Guardando...' : storeCode.floatOnly ? 'Guardar fondo' : storeCode.closing ? 'Cerrar tienda' : 'Abrir tienda'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* COLLECT AN ACCOUNT RECEIVABLE (CXC): what it is paid with becomes the payment method */}
      {cxcCollect && (
        <div className="cj-modal" onClick={() => { if (!cxcSaving) setCxcCollect(null) }}>
          <div className="cj-modal-card" onClick={e => e.stopPropagation()}>
            <div className="cj-modal-title">Cobrar cuenta por cobrar</div>
            <div className="cj-modal-sub">
              {cxcCollect.order.customer_name}{cxcCollect.order.order_number != null ? ` · #${cxcCollect.order.order_number}` : ''} · Debe <strong>${Number(cxcCollect.order.cxc_amount).toFixed(2)}</strong>
            </div>
            {cxcCollect.order.cxc_by && (
              <div className="cj-modal-hint">Puesta en CXC por {cxcCollect.order.cxc_by}{cxcCollect.order.cxc_at ? ` · ${when(cxcCollect.order.cxc_at)}` : ''}</div>
            )}
            <div className="cj-pay-line cj-pay-line--one">
              <select className="cj-pay-select" value={cxcCollect.method} onChange={e => setCxcCollect(c => c && { ...c, method: e.target.value })}>
                {COLLECT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
              <div className="cj-pay-guide">Cobrar <strong>{lineAmount({ method: cxcCollect.method, amount: Number(cxcCollect.order.cxc_amount) })}</strong></div>
            </div>
            <div className="cj-modal-note">Queda registrado como cobrado por {cajeraName || 'Caja'}.</div>
            {cxcError && <div className="cj-pin-error">{cxcError}</div>}
            <div className="cj-modal-actions">
              <button className="cj-modal-cancel" disabled={cxcSaving} onClick={() => setCxcCollect(null)}>Cancelar</button>
              <button className="cj-modal-save" disabled={cxcSaving} onClick={saveCxcCollect}>{cxcSaving ? 'Guardando...' : 'Registrar cobro'}</button>
            </div>
          </div>
        </div>
      )}

      {/* THE CUSTOMER'S ORDER: products and what they chose */}
      {orderView && (
        <div className="cj-modal" onClick={() => setOrderView(null)}>
          <div className="cj-modal-card" onClick={e => e.stopPropagation()}>
            <div className="cj-modal-title">
              Pedido{orderView.order.order_number != null ? ` #${orderView.order.order_number}` : ''}
            </div>
            <div className="cj-modal-sub">
              {orderView.order.customer_name}
              {orderView.deliveryType === 'delivery' ? ' · Delivery' : orderView.deliveryType === 'pickup' ? ' · Retiro' : ''}
              {' · '}<strong>${Number(orderView.order.total).toFixed(2)}</strong>
            </div>

            {orderView.error ? (
              <div className="cj-pin-error">{orderView.error}</div>
            ) : orderView.items === null ? (
              <div className="cj-order-loading">Cargando pedido...</div>
            ) : orderView.items.length === 0 ? (
              <div className="cj-order-loading">Este pedido no tiene productos registrados.</div>
            ) : (
              <div className="cj-order-items">
                {orderView.items.map((it, i) => (
                  <div key={i} className="cj-order-item">
                    <div className="cj-order-qty">{it.quantity}</div>
                    <div className="cj-order-body">
                      <div className="cj-order-name">{it.product_name}</div>
                      <ItemOptions opts={it.selected_options} />
                    </div>
                    <div className="cj-order-price">${Number(it.subtotal).toFixed(2)}</div>
                  </div>
                ))}
              </div>
            )}

            {orderView.notes && (
              <div className="cj-note" style={{ marginTop: 12 }}><span className="cj-note-k">Nota del cliente</span> {orderView.notes}</div>
            )}
            <div className="cj-modal-actions">
              <button className="cj-modal-cancel" onClick={() => setOrderView(null)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}

      {/* NOTE ON A PAYMENT */}
      {noteEdit && (
        <div className="cj-modal" onClick={() => { if (!noteSaving) setNoteEdit(null) }}>
          <div className="cj-modal-card" onClick={e => e.stopPropagation()}>
            <div className="cj-modal-title">Nota del cobro</div>
            <div className="cj-modal-sub">{noteEdit.order.customer_name} · ${Number(noteEdit.order.total).toFixed(2)}</div>
            <textarea
              className="cj-note-input"
              rows={4}
              maxLength={300}
              value={noteEdit.text}
              onChange={e => setNoteEdit(n => n && { ...n, text: e.target.value })}
              placeholder="Ej: dejó $2 de propina, falta vuelto, pagó un amigo..."
              autoFocus
            />
            <div className="cj-note-count">{noteEdit.text.length}/300 · la nota queda con tu nombre</div>
            {noteError && <div className="cj-pin-error">{noteError}</div>}
            <div className="cj-modal-actions">
              <button className="cj-modal-cancel" disabled={noteSaving} onClick={() => setNoteEdit(null)}>Cancelar</button>
              <button className="cj-modal-save" disabled={noteSaving} onClick={saveNote}>{noteSaving ? 'Guardando...' : 'Guardar nota'}</button>
            </div>
          </div>
        </div>
      )}

      {/* LIGHTBOX */}
      {lightbox && (
        <div className="cj-lightbox" onClick={() => setLightbox(null)}>
          <img
            src={lightbox}
            className="cj-lightbox-img"
            onClick={e => e.stopPropagation()}
            alt="Comprobante"
          />
          <button className="cj-lightbox-close" onClick={() => setLightbox(null)}>
            <svg viewBox="0 0 20 20" fill="currentColor" width="18" height="18">
              <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd"/>
            </svg>
          </button>
        </div>
      )}
    </div>
  )
}
