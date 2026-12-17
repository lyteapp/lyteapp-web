'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

// The platform's subscriptions: plan, start, next due date, status and payment reference of every store,
// with how much each one is using the app. Behind the admin allowlist (see /api/admin/subscriptions).

type Status = 'active' | 'disabled' | 'suspended'
type Sub = {
  plan: string; status: Status; started_at: string; next_due_at: string | null; payment_ref: string | null
  last_paid_at: string | null; price_usd: number | null; notes: string | null
}
type Row = {
  id: string; name: string; slug: string; created_at: string
  owner_email: string | null; owner_last_sign_in: string | null; last_seen_at: string | null; active_days_14: number
  sub: Sub
  last_payment: { paid_at: string; amount_usd: number | null; method: string | null; reference: string | null } | null
  metrics: {
    orders_today: number; orders_7d: number; orders_30d: number; orders_total: number
    revenue_today: number; revenue_7d: number; revenue_30d: number; avg_daily_revenue: number; avg_daily_orders: number
    last_order_at: string | null
  }
}
type Payment = { id: string; paid_at: string; amount_usd: number | null; method: string | null; reference: string | null; months: number; period_from: string | null; period_to: string | null; note: string | null; created_by: string | null }

const PLANS: { id: string; name: string; price: number }[] = [
  { id: 'free', name: 'Free', price: 0 },
  { id: 'starter', name: 'Starter', price: 9 },
  { id: 'pro', name: 'Pro', price: 19 },
  { id: 'business', name: 'Business', price: 49 },
]
const STATUS_LABEL: Record<Status, string> = { active: 'Activa', suspended: 'Suspendida', disabled: 'Desactivada' }
const METHODS = ['Pago Móvil', 'Transferencia', 'Zelle', 'Zinli', 'Binance / USDT', 'Efectivo', 'Otro']
const planName = (id: string) => PLANS.find(p => p.id === id)?.name ?? id
const planPrice = (id: string) => PLANS.find(p => p.id === id)?.price ?? 0

const usd = (n: number) => `$${n.toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const dateOnly = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('es-VE', { day: 'numeric', month: 'short', year: 'numeric' })
const dateTime = (iso: string) => new Date(iso).toLocaleString('es-VE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function ago(iso: string | null) {
  if (!iso) return '—'
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000)
  if (m < 1) return 'ahora'
  if (m < 60) return `hace ${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.floor(h / 24)
  return d < 60 ? `hace ${d} d` : `hace ${Math.floor(d / 30)} meses`
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

const newest = (...dates: (string | null)[]) => dates.filter((d): d is string => !!d).sort().pop() ?? null

/** How much the store is using the app, by the last sign of life (dashboard open, a login or an order) */
function usageOf(r: Row): { level: 'active' | 'low' | 'inactive' | 'never'; label: string; last: string | null } {
  const last = newest(r.last_seen_at, r.owner_last_sign_in, r.metrics.last_order_at)
  if (!last) return { level: 'never', label: 'Sin uso', last }
  const hours = (Date.now() - new Date(last).getTime()) / 3_600_000
  if (hours <= 72) return { level: 'active', label: 'Activa', last }
  if (hours <= 14 * 24) return { level: 'low', label: 'Poco uso', last }
  return { level: 'inactive', label: 'Inactiva', last }
}

type Filter = 'all' | Status | 'overdue' | 'unused'
type SortKey = 'due' | 'seen' | 'sales' | 'name'

async function authHeaders(): Promise<Record<string, string>> {
  const { data: { session } } = await supabase.auth.getSession()
  return session ? { Authorization: `Bearer ${session.access_token}` } : {}
}

export default function Subscriptions() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [today, setToday] = useState('')
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<SortKey>('due')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Row | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/subscriptions', { headers: await authHeaders(), cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) { setError(json.error ?? 'No se pudo cargar'); return }
      setRows(json.stores); setToday(json.today); setError('')
    } catch {
      setError('Error de conexión')
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
  }, [load])

  const dueIn = useCallback((r: Row) => (r.sub.next_due_at && today ? daysBetween(today, r.sub.next_due_at) : null), [today])
  const isOverdue = useCallback((r: Row) => r.sub.status === 'active' && (dueIn(r) ?? 0) < 0, [dueIn])

  const summary = useMemo(() => {
    const list = rows ?? []
    const active = list.filter(r => r.sub.status === 'active')
    return {
      active: active.length,
      suspended: list.filter(r => r.sub.status === 'suspended').length,
      disabled: list.filter(r => r.sub.status === 'disabled').length,
      overdue: list.filter(isOverdue).length,
      soon: active.filter(r => { const d = dueIn(r); return d !== null && d >= 0 && d <= 7 }).length,
      usingNow: list.filter(r => usageOf(r).level === 'active').length,
      mrr: active.reduce((s, r) => s + (r.sub.price_usd ?? planPrice(r.sub.plan)), 0),
    }
  }, [rows, isOverdue, dueIn])

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const list = (rows ?? []).filter(r => {
      if (needle && !`${r.name} ${r.slug} ${r.owner_email ?? ''} ${r.sub.payment_ref ?? ''}`.toLowerCase().includes(needle)) return false
      if (filter === 'all') return true
      if (filter === 'overdue') return isOverdue(r)
      if (filter === 'unused') return ['inactive', 'never'].includes(usageOf(r).level)
      return r.sub.status === filter
    })
    const seen = (r: Row) => usageOf(r).last ?? ''
    return list.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name)
      if (sort === 'sales') return b.metrics.avg_daily_revenue - a.metrics.avg_daily_revenue
      if (sort === 'seen') return seen(b).localeCompare(seen(a))
      // the soonest due date first; no date last
      const da = dueIn(a), db = dueIn(b)
      return (da ?? 1e9) - (db ?? 1e9)
    })
  }, [rows, q, filter, sort, isOverdue, dueIn])

  if (error && !rows) return <div className="adm-section"><div className="adm-empty">{error}</div></div>
  if (!rows) return <div className="adm-section"><div className="adm-empty">Cargando suscripciones…</div></div>

  const FILTERS: { id: Filter; label: string; n?: number }[] = [
    { id: 'all', label: 'Todas', n: rows.length },
    { id: 'active', label: 'Activas', n: summary.active },
    { id: 'overdue', label: 'Vencidas', n: summary.overdue },
    { id: 'suspended', label: 'Suspendidas', n: summary.suspended },
    { id: 'disabled', label: 'Desactivadas', n: summary.disabled },
    { id: 'unused', label: 'Sin uso', n: rows.filter(r => ['inactive', 'never'].includes(usageOf(r).level)).length },
  ]

  return (
    <>
      <div className="adm-cards adm-cards--sub">
        <div className="adm-card"><div className="adm-card-label">Suscripciones activas</div><div className="adm-card-value">{summary.active}</div></div>
        <div className="adm-card adm-card--warn"><div className="adm-card-label">Vencidas</div><div className="adm-card-value">{summary.overdue}</div></div>
        <div className="adm-card"><div className="adm-card-label">Vencen en 7 días</div><div className="adm-card-value">{summary.soon}</div></div>
        <div className="adm-card"><div className="adm-card-label">Suspendidas / desactivadas</div><div className="adm-card-value">{summary.suspended + summary.disabled}</div></div>
        <div className="adm-card"><div className="adm-card-label">Usándola (últimos 3 días)</div><div className="adm-card-value">{summary.usingNow}</div></div>
        <div className="adm-card"><div className="adm-card-label">Ingreso mensual esperado</div><div className="adm-card-value">{usd(summary.mrr)}</div></div>
      </div>

      <div className="adm-section">
        <div className="adm-section-title">Suscripciones y uso ({shown.length})</div>
        <div className="adm-toolbar">
          <input className="adm-input adm-search" placeholder="Buscar tienda, correo o referencia…" value={q} onChange={e => setQ(e.target.value)} />
          <div className="adm-pills">
            {FILTERS.map(f => (
              <button key={f.id} type="button" className={`adm-pill${filter === f.id ? ' on' : ''}`} onClick={() => setFilter(f.id)}>
                {f.label}{f.n !== undefined ? <span>{f.n}</span> : null}
              </button>
            ))}
          </div>
          <select className="adm-input" value={sort} onChange={e => setSort(e.target.value as SortKey)} aria-label="Ordenar">
            <option value="due">Ordenar: vencimiento</option>
            <option value="seen">Ordenar: última conexión</option>
            <option value="sales">Ordenar: ventas por día</option>
            <option value="name">Ordenar: nombre</option>
          </select>
        </div>

        <div className="adm-table-wrap">
          <table className="adm-table adm-table--sub">
            <thead>
              <tr>
                <th>Tienda</th><th>Plan</th><th>Estado</th><th>Inicio</th><th>Próx. vencimiento</th><th>Ref. de pago</th>
                <th>Última conexión</th><th>Uso</th><th>Ventas hoy</th><th>Prom. diario (30d)</th><th>Pedidos 7d</th><th>Días activos (14d)</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(r => {
                const u = usageOf(r)
                const d = dueIn(r)
                const conn = newest(r.last_seen_at, r.owner_last_sign_in)
                return (
                  <tr key={r.id} className="adm-row-click" onClick={() => setEditing(r)}>
                    <td>
                      <div className="adm-store-name">{r.name}</div>
                      <div className="adm-store-sub">{r.owner_email ?? 'sin dueño'}</div>
                    </td>
                    <td>{planName(r.sub.plan)}{r.sub.price_usd !== null && r.sub.price_usd !== planPrice(r.sub.plan) ? <div className="adm-store-sub">{usd(r.sub.price_usd)}/mes</div> : null}</td>
                    <td>
                      <span className={`adm-badge adm-badge--${r.sub.status}`}>{STATUS_LABEL[r.sub.status]}</span>
                      {isOverdue(r) && <span className="adm-badge adm-badge--overdue">Vencida</span>}
                    </td>
                    <td>{dateOnly(r.sub.started_at)}</td>
                    <td>
                      {r.sub.next_due_at ? (
                        <>
                          {dateOnly(r.sub.next_due_at)}
                          <div className={`adm-store-sub${d !== null && d < 0 ? ' adm-late' : d !== null && d <= 7 ? ' adm-soon' : ''}`}>
                            {d === null ? '' : d < 0 ? `venció hace ${-d} d` : d === 0 ? 'vence hoy' : `en ${d} d`}
                          </div>
                        </>
                      ) : '—'}
                    </td>
                    <td>{r.sub.payment_ref ?? '—'}{r.sub.last_paid_at ? <div className="adm-store-sub">pagó {dateOnly(r.sub.last_paid_at)}</div> : null}</td>
                    <td title={conn ? dateTime(conn) : ''}>{ago(conn)}</td>
                    <td><span className={`adm-badge adm-use--${u.level}`}>{u.label}</span>{r.metrics.last_order_at ? <div className="adm-store-sub">último pedido {ago(r.metrics.last_order_at)}</div> : null}</td>
                    <td>{usd(r.metrics.revenue_today)}<div className="adm-store-sub">{r.metrics.orders_today} pedidos</div></td>
                    <td>{usd(r.metrics.avg_daily_revenue)}<div className="adm-store-sub">{r.metrics.avg_daily_orders} pedidos/día</div></td>
                    <td>{r.metrics.orders_7d}</td>
                    <td>{r.active_days_14}/14</td>
                  </tr>
                )
              })}
              {shown.length === 0 && <tr><td colSpan={12} className="adm-empty-row">No hay tiendas con ese filtro</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="adm-note">
          La última conexión es la última vez que el dueño tuvo el dashboard abierto o inició sesión (se empieza a medir desde que se publicó este panel). Las suscripciones por ahora solo se registran: no bloquean la tienda.
        </div>
      </div>

      {editing && <SubscriptionModal row={editing} today={today} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </>
  )
}

function SubscriptionModal({ row, today, onClose, onSaved }: { row: Row; today: string; onClose: () => void; onSaved: () => void }) {
  const [plan, setPlan] = useState(row.sub.plan)
  const [status, setStatus] = useState<Status>(row.sub.status)
  const [startedAt, setStartedAt] = useState(row.sub.started_at)
  const [nextDue, setNextDue] = useState(row.sub.next_due_at ?? '')
  const [ref, setRef] = useState(row.sub.payment_ref ?? '')
  const [price, setPrice] = useState(row.sub.price_usd === null ? '' : String(row.sub.price_usd))
  const [notes, setNotes] = useState(row.sub.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // register a payment
  const [pAmount, setPAmount] = useState(String(row.sub.price_usd ?? planPrice(row.sub.plan) ?? ''))
  const [pMethod, setPMethod] = useState(METHODS[0])
  const [pRef, setPRef] = useState('')
  const [pMonths, setPMonths] = useState('1')
  const [pDate, setPDate] = useState(today)
  const [pNote, setPNote] = useState('')
  const [pError, setPError] = useState('')
  const [pSaving, setPSaving] = useState(false)
  const [payments, setPayments] = useState<Payment[] | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      const res = await fetch(`/api/admin/subscriptions?payments=${row.id}`, { headers: await authHeaders(), cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (alive) setPayments(res.ok ? json.payments : [])
    })()
    return () => { alive = false }
  }, [row.id])

  async function save() {
    setSaving(true); setError('')
    try {
      const res = await fetch('/api/admin/subscriptions', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({ storeId: row.id, plan, status, started_at: startedAt, next_due_at: nextDue || null, payment_ref: ref, price_usd: price, notes }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? 'No se pudo guardar'); return }
      onSaved()
    } catch {
      setError('Error de conexión')
    } finally {
      setSaving(false)
    }
  }

  async function registerPayment() {
    setPSaving(true); setPError('')
    try {
      const res = await fetch('/api/admin/subscriptions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({ action: 'payment', storeId: row.id, amount: pAmount, method: pMethod, reference: pRef, months: Number(pMonths), paid_at: pDate, note: pNote }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setPError(json.error ?? 'No se pudo registrar el pago'); return }
      onSaved()
    } catch {
      setPError('Error de conexión')
    } finally {
      setPSaving(false)
    }
  }

  return (
    <div className="adm-modal" onClick={() => { if (!saving && !pSaving) onClose() }}>
      <div className="adm-modal-card" onClick={e => e.stopPropagation()}>
        <div className="adm-modal-head">
          <div>
            <div className="adm-modal-title">{row.name}</div>
            <div className="adm-store-sub">{row.owner_email ?? 'sin dueño'} · <a href={`/${row.slug}`} target="_blank" rel="noreferrer">/{row.slug}</a> · creada {dateOnly(row.created_at.slice(0, 10))}</div>
          </div>
          <button type="button" className="adm-x" onClick={onClose} aria-label="Cerrar">×</button>
        </div>

        <div className="adm-form">
          <label>Plan
            <select className="adm-input" value={plan} onChange={e => setPlan(e.target.value)}>
              {PLANS.map(p => <option key={p.id} value={p.id}>{p.name} · ${p.price}/mes</option>)}
            </select>
          </label>
          <label>Estado
            <select className="adm-input" value={status} onChange={e => setStatus(e.target.value as Status)}>
              <option value="active">Activa</option>
              <option value="suspended">Suspendida</option>
              <option value="disabled">Desactivada</option>
            </select>
          </label>
          <label>Fecha de inicio
            <input className="adm-input" type="date" value={startedAt} onChange={e => setStartedAt(e.target.value)} />
          </label>
          <label>Próximo vencimiento
            <input className="adm-input" type="date" value={nextDue} onChange={e => setNextDue(e.target.value)} />
          </label>
          <label>Referencia de pago
            <input className="adm-input" value={ref} maxLength={120} onChange={e => setRef(e.target.value)} placeholder="Ej: ref. Pago Móvil 00123456" />
          </label>
          <label>Precio al mes (USD, si no es el del plan)
            <input className="adm-input" inputMode="decimal" value={price} onChange={e => setPrice(e.target.value.replace(/[^\d.]/g, ''))} placeholder={`${planPrice(plan)}`} />
          </label>
          <label className="adm-form-wide">Notas
            <textarea className="adm-input" rows={2} value={notes} maxLength={500} onChange={e => setNotes(e.target.value)} placeholder="Acuerdos, descuentos, avisos al cliente…" />
          </label>
        </div>
        {error && <div className="adm-error">{error}</div>}
        <div className="adm-modal-actions">
          <button type="button" className="adm-btn adm-btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="button" className="adm-btn" onClick={save} disabled={saving}>{saving ? 'Guardando…' : 'Guardar cambios'}</button>
        </div>

        <div className="adm-modal-sep" />
        <div className="adm-modal-sub">Registrar un pago recibido</div>
        <div className="adm-modal-hint">Deja la suscripción activa y mueve el próximo vencimiento: desde el vencimiento actual si todavía no llegó, o desde la fecha del pago.</div>
        <div className="adm-form">
          <label>Monto (USD)
            <input className="adm-input" inputMode="decimal" value={pAmount} onChange={e => setPAmount(e.target.value.replace(/[^\d.]/g, ''))} />
          </label>
          <label>Método
            <select className="adm-input" value={pMethod} onChange={e => setPMethod(e.target.value)}>
              {METHODS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label>Referencia
            <input className="adm-input" value={pRef} maxLength={120} onChange={e => setPRef(e.target.value)} placeholder="Número de referencia" />
          </label>
          <label>Meses que cubre
            <select className="adm-input" value={pMonths} onChange={e => setPMonths(e.target.value)}>
              {[1, 2, 3, 6, 12].map(n => <option key={n} value={n}>{n} {n === 1 ? 'mes' : 'meses'}</option>)}
            </select>
          </label>
          <label>Fecha del pago
            <input className="adm-input" type="date" value={pDate} onChange={e => setPDate(e.target.value)} />
          </label>
          <label>Nota (opcional)
            <input className="adm-input" value={pNote} maxLength={300} onChange={e => setPNote(e.target.value)} />
          </label>
        </div>
        {pError && <div className="adm-error">{pError}</div>}
        <div className="adm-modal-actions">
          <button type="button" className="adm-btn" onClick={registerPayment} disabled={pSaving || !pRef.trim()}>{pSaving ? 'Registrando…' : 'Registrar pago'}</button>
        </div>

        <div className="adm-modal-sep" />
        <div className="adm-modal-sub">Pagos registrados</div>
        {payments === null ? <div className="adm-store-sub">Cargando…</div> : payments.length === 0 ? <div className="adm-store-sub">Todavía no hay pagos.</div> : (
          <div className="adm-pay-list">
            {payments.map(p => (
              <div key={p.id} className="adm-pay-row">
                <div>
                  <b>{p.amount_usd !== null ? usd(p.amount_usd) : '—'}</b> · {p.method ?? '—'} · ref. {p.reference ?? '—'}
                  <div className="adm-store-sub">{dateOnly(p.paid_at)}{p.period_to ? ` · cubre hasta ${dateOnly(p.period_to)}` : ''} · {p.months} {p.months === 1 ? 'mes' : 'meses'}{p.created_by ? ` · ${p.created_by}` : ''}{p.note ? ` · ${p.note}` : ''}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
