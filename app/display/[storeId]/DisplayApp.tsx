'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import '../../dashboard/pedidos/pedidos.css'
import './display.css'

// The kitchen's own display (/display/<store>): the same screen as Pedidos → Display, without any
// money, opened with a number key instead of an administrator account.

type SelectedOptions = {
  variables?: Record<string, string[] | string>
  color?: string
  additionals?: { name: string }[]
  notes?: string
  promo?: string
}
type Item = { product_name: string; quantity: number; selected_options?: SelectedOptions | null }
type Order = {
  id: string; order_number: number | null; status: string; created_at: string; ready_at: string | null
  delivery_type: string | null; service_type: string | null; customer_name: string; customer_phone: string | null
  customer_notes: string | null; locker_number: number | null; items_modified_at: string | null
  /** the payment hasn't been collected yet: it can't move on */
  waiting: 'caja' | 'debito' | null
  items: Item[]
}
type StoreInfo = { name: string }

const TOKEN_KEY = (id: string) => `display-token-${id}`
const POLL_MS = 5000
const DISPLAY_STATUS: Record<string, string> = {
  pending: 'Pendiente', confirmed: 'Confirmado', processing: 'En proceso', ready: 'Listo',
}
const NEXT: Record<string, { to: string; label: string; cls: string }> = {
  pending: { to: 'confirmed', label: 'Marcar recibido', cls: 'confirm' },
  confirmed: { to: 'processing', label: 'En proceso', cls: 'process' },
  processing: { to: 'ready', label: 'Marcar listo', cls: 'ready' },
}
const readNumber = (key: string, fallback: number) => { try { return Number(localStorage.getItem(key) ?? fallback) || fallback } catch { return fallback } }

// A short two-note chime made on the spot (no sound file)
function chime(ctx: AudioContext) {
  const now = ctx.currentTime
  ;[[880, 0], [660, 0.22]].forEach(([f, at]) => {
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.type = 'sine'; o.frequency.value = f
    g.gain.setValueAtTime(0.0001, now + at)
    g.gain.exponentialRampToValueAtTime(0.35, now + at + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.2)
    o.connect(g).connect(ctx.destination)
    o.start(now + at); o.stop(now + at + 0.22)
  })
}

function elapsedLabel(createdAt: string, nowMs: number, warnMins: number, alertMins: number): { label: string; level: 'ok' | 'warn' | 'alert' } {
  const mins = Math.max(0, Math.floor((nowMs - new Date(createdAt).getTime()) / 60_000))
  const label = mins < 1 ? '< 1 min' : mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`
  return { label, level: mins >= alertMins ? 'alert' : mins >= warnMins ? 'warn' : 'ok' }
}

function ServiceTag({ type, big }: { type?: string | null; big?: boolean }) {
  if (type !== 'dine_in' && type !== 'takeout') return null
  return <div className={`pd-service ${type}${big ? ' big' : ''}`}>{type === 'dine_in' ? 'Comer aquí' : 'Para llevar'}</div>
}

const ARROW = <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16"><path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" /></svg>
const CHECK = <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" /></svg>

export default function DisplayApp() {
  const storeId = useParams().storeId as string

  const [token, setToken] = useState<string | null>(() => { try { return localStorage.getItem(TOKEN_KEY(storeId)) } catch { return null } })
  const tokenRef = useRef(token)
  const [store, setStore] = useState<StoreInfo | null>(null)
  const [orders, setOrders] = useState<Order[]>([])
  const [loaded, setLoaded] = useState(false)
  const [offline, setOffline] = useState(false)
  const [notice, setNotice] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  // sign-in
  const [keyInput, setKeyInput] = useState('')
  const [loginError, setLoginError] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)

  const [clock, setClock] = useState(() => Date.now())
  // how far this screen's clock is from the server's (card timers use the server's)
  const [offset, setOffset] = useState(0)

  // the same text size and timer colors as the Pedidos display, remembered on this screen
  const [kScale, setKScale] = useState(() => { const v = readNumber('lyte-kitchen-scale', 1); return v >= 0.8 && v <= 1.8 ? v : 1 })
  const bumpKScale = (d: number) => setKScale(prev => {
    const next = Math.round(Math.min(1.8, Math.max(0.8, prev + d)) * 10) / 10
    try { localStorage.setItem('lyte-kitchen-scale', String(next)) } catch { /* private mode */ }
    return next
  })
  const warnMins = readNumber('pd-warn-mins', 10)
  const alertMins = readNumber('pd-alert-mins', 20)

  // sound: browsers only allow it after a touch
  const audioRef = useRef<AudioContext | null>(null)
  const [soundOn, setSoundOn] = useState(false)
  const seen = useRef<Set<string> | null>(null)
  const nowMs = clock + offset

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(t => (t === msg ? '' : t)), 3500)
  }, [])

  const signOut = useCallback((why: string) => {
    try { localStorage.removeItem(TOKEN_KEY(storeId)) } catch { /* private mode */ }
    tokenRef.current = null
    setToken(null); setOrders([]); setLoaded(false); setNotice(why)
    seen.current = null
  }, [storeId])

  const refresh = useCallback(async () => {
    const tok = tokenRef.current
    if (!tok) return
    try {
      const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0)
      const res = await fetch(`/api/display?storeId=${storeId}&since=${encodeURIComponent(dayStart.toISOString())}`, { headers: { 'x-display-token': tok }, cache: 'no-store' })
      if (res.status === 401) { signOut('La sesión venció o cambiaron la clave. Entra de nuevo.'); return }
      if (!res.ok) throw new Error('bad')
      const data = await res.json()
      setOffset(new Date(data.now).getTime() - Date.now())
      setStore(data.store); setOrders(data.orders); setOffline(false); setLoaded(true)
    } catch {
      setOffline(true)
    }
  }, [storeId, signOut])

  // keep it fresh while the screen is on; refresh right away when it comes back
  useEffect(() => {
    if (!token) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh()
    const poll = setInterval(() => { if (document.visibilityState === 'visible') refresh() }, POLL_MS)
    const back = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('online', back)
    return () => { clearInterval(poll); document.removeEventListener('visibilitychange', back); window.removeEventListener('online', back) }
  }, [token, refresh])

  // timers on the cards
  useEffect(() => {
    if (!token) return
    const t = setInterval(() => setClock(Date.now()), 15000)
    return () => clearInterval(t)
  }, [token])

  // the sound is allowed after the first touch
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

  // a new order to receive: chime and vibrate (not for what was already there on opening)
  useEffect(() => {
    const ids = orders.filter(o => o.status === 'pending' && !o.waiting).map(o => o.id)
    const before = seen.current
    seen.current = new Set(ids)
    if (!before || !ids.some(id => !before.has(id))) return
    const ctx = audioRef.current
    if (ctx && ctx.state === 'running') chime(ctx)
    try { navigator.vibrate?.([200, 100, 200]) } catch { /* not supported */ }
  }, [orders])

  // the comanda being looked at stays where it is while others arrive, change or leave
  const bodyRef = useRef<HTMLDivElement>(null)
  const anchor = useRef<{ id: string; top: number } | null>(null)
  const rememberAnchor = useCallback(() => {
    const body = bodyRef.current
    if (!body || body.scrollTop <= 0) { anchor.current = null; return }
    const boxTop = body.getBoundingClientRect().top
    for (const el of body.querySelectorAll<HTMLElement>('[data-oid]')) {
      const r = el.getBoundingClientRect()
      if (r.bottom > boxTop + 8) { anchor.current = { id: el.dataset.oid!, top: r.top - boxTop }; return }
    }
    anchor.current = null
  }, [])
  useLayoutEffect(() => {
    const body = bodyRef.current
    const a = anchor.current
    if (!body || !a) return
    const el = body.querySelector<HTMLElement>(`[data-oid="${a.id}"]`)
    if (!el) { anchor.current = null; return }
    const drift = el.getBoundingClientRect().top - body.getBoundingClientRect().top - a.top
    if (Math.abs(drift) > 1) body.scrollTop += drift
  })

  // the key is a number code, typed on the on-screen pad (a keyboard's digits work too)
  const pressKey = useCallback((d: string) => { setKeyInput(k => (k + d).slice(0, 10)); setLoginError('') }, [])
  const backKey = useCallback(() => { setKeyInput(k => k.slice(0, -1)); setLoginError('') }, [])
  useEffect(() => {
    if (token) return
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) pressKey(e.key)
      else if (e.key === 'Backspace') backKey()
      else if (e.key === 'Enter') document.querySelector<HTMLButtonElement>('.dp-key-go')?.click()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [token, pressKey, backKey])

  async function login(e?: React.FormEvent) {
    e?.preventDefault()
    if (keyInput.length < 6 || loggingIn) return
    setLoggingIn(true); setLoginError('')
    try {
      const res = await fetch('/api/display', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', storeId, key: keyInput.trim() }), cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.token) { setLoginError(data.error ?? 'No se pudo entrar'); setKeyInput(''); return }
      try { localStorage.setItem(TOKEN_KEY(storeId), data.token) } catch { /* private mode: works until closed */ }
      tokenRef.current = data.token
      setKeyInput(''); setNotice(''); setStore(data.store); setToken(data.token)
    } catch {
      setLoginError('No hay conexión. Inténtalo de nuevo.')
    } finally {
      setLoggingIn(false)
    }
  }

  // one action on the server; on a conflict (someone else moved it) just refresh
  async function move(orderId: string, to: string) {
    if (busy) return
    setBusy(orderId)
    try {
      const res = await fetch('/api/display', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-display-token': tokenRef.current ?? '' },
        body: JSON.stringify({ action: 'status', orderId, status: to, storeId }), cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) { signOut('La sesión venció o cambiaron la clave. Entra de nuevo.'); return }
      if (!res.ok) showToast(data.error ?? 'No se pudo hacer el cambio')
      await refresh()
    } catch {
      showToast('Sin conexión. Inténtalo de nuevo.')
    } finally {
      setBusy(null)
    }
  }

  // ── sign-in screen ──
  if (!token) {
    return (
      <div className="dp-login">
        <form className="dp-login-card" onSubmit={login}>
          <div className="dp-login-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" width="30" height="30"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>
          </div>
          <h1>Display de pedidos</h1>
          <p>Toca la clave que te dio el encargado</p>
          <div className="dp-pin" aria-label={`${keyInput.length} números escritos`}>
            {Array.from({ length: Math.max(6, keyInput.length) }, (_, i) => <span key={i} className={i < keyInput.length ? 'on' : ''} />)}
          </div>
          {notice && <div className="dp-login-notice">{notice}</div>}
          {loginError && <div className="dp-login-error">{loginError}</div>}
          <div className="dp-keypad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
              <button key={d} type="button" onClick={() => pressKey(d)}>{d}</button>
            ))}
            <button type="button" className="dp-key-back" aria-label="Borrar" onClick={backKey} disabled={!keyInput}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="24" height="24"><path d="M21 4H8l-7 8 7 8h13a2 2 0 002-2V6a2 2 0 00-2-2z" /><path d="M15 9l-4 6M11 9l4 6" /></svg>
            </button>
            <button type="button" onClick={() => pressKey('0')}>0</button>
            <button type="submit" className="dp-key-go" disabled={loggingIn || keyInput.length < 6}>{loggingIn ? '...' : 'Entrar'}</button>
          </div>
        </form>
      </div>
    )
  }

  if (!loaded || !store) {
    return <div className="dp-login"><div className="dp-spinner" />{offline && <div className="dp-offline-note">Sin conexión. Reintentando…</div>}</div>
  }

  // ── the board: the Pedidos display, without the money ──
  // oldest first, always: a new comanda goes to the end and the others keep their place
  const byAge = (a: Order, b: Order) =>
    new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || (a.order_number ?? 0) - (b.order_number ?? 0)
  const inProgress = orders.filter(o => o.status !== 'ready').sort(byAge)
  const ready = orders.filter(o => o.status === 'ready').sort(byAge)

  const renderCard = (order: Order) => {
    const timeStr = new Date(order.created_at).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })
    const { label: elapsed, level: rawLevel } = elapsedLabel(order.created_at, nowMs, warnMins, alertMins)
    const level = order.status === 'ready' ? 'ok' : rawLevel
    const kitchenMins = order.status === 'ready' && order.ready_at
      ? Math.round((new Date(order.ready_at).getTime() - new Date(order.created_at).getTime()) / 60_000)
      : null
    const next = NEXT[order.status]
    return (
      <div key={order.id} data-oid={order.id} className={`pd-comanda pd-cs-${order.status} pd-comanda-${level}`}>
        <div className="pd-comanda-head">
          <div className="pd-comanda-id">#{order.order_number ?? order.id.slice(0, 8).toUpperCase()}</div>
          <div className="pd-comanda-time">{timeStr}</div>
          {kitchenMins !== null
            ? <span className="pd-comanda-elapsed pd-elapsed-ok pd-kitchen-time">Cocina: {kitchenMins} min</span>
            : <span className={`pd-comanda-elapsed pd-elapsed-${level}`}>{elapsed}</span>}
          <span className="pd-comanda-badge">
            {DISPLAY_STATUS[order.status] ?? order.status}{order.locker_number != null ? ` · Casillero ${order.locker_number}` : ''}
          </span>
          {order.items_modified_at && <span className="pd-comanda-mod">MODIFICADO</span>}
        </div>
        <div className="pd-comanda-customer">
          <ServiceTag type={order.service_type} big />
          <div className="pd-comanda-name">{order.customer_name}</div>
          {order.customer_phone && <div className="pd-comanda-phone">{order.customer_phone}</div>}
        </div>
        <div className="pd-comanda-items">
          {order.items.map((item, i) => {
            const opts = item.selected_options
            return (
              <div key={i} className="pd-comanda-item">
                <span className="pd-comanda-qty">{item.quantity}x</span>
                <div className="pd-comanda-item-body">
                  <div className="pd-comanda-item-row">
                    <span className="pd-comanda-pname">{item.product_name}{opts?.promo && <span className="pd-promo-tag">2x1 gratis</span>}</span>
                  </div>
                  {opts && (
                    <div className="pd-k-opts">
                      {opts.variables && Object.entries(opts.variables).map(([k, v], idx) => {
                        const values = (Array.isArray(v) ? v : [v]).filter(Boolean)
                        if (!values.length) return null
                        return (
                          <div key={k} className={`pd-k-opt pd-k-c${idx % 6}`}>
                            <span className="pd-k-label">{k}</span>
                            <span className="pd-k-vals">{values.map((x, j) => <span key={j} className="pd-k-val">{x}</span>)}</span>
                          </div>
                        )
                      })}
                      {opts.color && (
                        <div className={`pd-k-opt pd-k-c${Object.keys(opts.variables ?? {}).length % 6}`}>
                          <span className="pd-k-label">Color</span>
                          <span className="pd-k-vals"><span className="pd-k-val">{opts.color}</span></span>
                        </div>
                      )}
                      {!!opts.additionals?.length && (
                        <div className="pd-k-opt pd-k-add">
                          <span className="pd-k-label">Extras</span>
                          <span className="pd-k-vals">{opts.additionals.map((a, j) => <span key={j} className="pd-k-val">+ {a.name}</span>)}</span>
                        </div>
                      )}
                      {opts.notes && <div className="pd-k-note">{opts.notes}</div>}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
          {order.items.length === 0 && <div className="pd-comanda-notes">Sin productos registrados</div>}
        </div>
        {order.customer_notes && <div className="pd-comanda-notes">{order.customer_notes}</div>}
        <div className="pd-comanda-actions">
          {order.waiting && (
            <div className="pd-wait-pay">{order.waiting === 'debito' ? 'Esperando Débito inmediato · se confirma cuando el banco apruebe' : 'Esperando pago en caja · se confirma al cobrar'}</div>
          )}
          {next && !order.waiting && (
            <button className={`pd-comanda-btn ${next.cls}`} disabled={busy === order.id} onClick={() => move(order.id, next.to)}>
              {busy === order.id ? '...' : (<>{next.label} {next.cls === 'ready' ? CHECK : ARROW}</>)}
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="pd-display" style={{ '--k': kScale } as React.CSSProperties}>
      <div className="pd-display-header">
        <div className="pd-display-title">
          Comandas
          {orders.length > 0 && <span className="pd-display-count">{orders.length}</span>}
        </div>
        <div className="pd-display-tools">
          <div className="pd-k-size" aria-label="Tamaño del texto">
            <button type="button" onClick={() => bumpKScale(-0.1)} disabled={kScale <= 0.8} aria-label="Letra más pequeña">A−</button>
            <button type="button" onClick={() => bumpKScale(0.1)} disabled={kScale >= 1.8} aria-label="Letra más grande">A+</button>
          </div>
          <button className="pd-display-close" onClick={() => signOut('')}>Salir</button>
        </div>
      </div>
      {offline && <div style={{ background: '#7F1D1D', color: '#FECACA', textAlign: 'center', fontSize: 13, fontWeight: 600, padding: '6px 12px' }}>Sin conexión · mostrando lo último que llegó</div>}
      {/* fixed, so it going away on the first touch doesn't move the buttons under the finger */}
      {!soundOn && <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 250, pointerEvents: 'none', background: 'rgba(30,41,59,0.95)', color: '#CBD5E1', textAlign: 'center', fontSize: 13, fontWeight: 600, padding: '8px 12px' }}>Toca la pantalla para activar el sonido de pedidos nuevos</div>}
      {orders.length === 0 ? (
        <div className="pd-display-empty">Sin comandas activas</div>
      ) : (
        <div className="pd-display-body" ref={bodyRef} onScroll={rememberAnchor}>
          {inProgress.length > 0 && (
            <div className="pd-display-section">
              <div className="pd-display-section-title">En preparacion</div>
              <div className="pd-display-grid">{inProgress.map(renderCard)}</div>
            </div>
          )}
          {ready.length > 0 && (
            <div className="pd-display-section pd-display-section--ready">
              <div className="pd-display-section-title">Listos</div>
              <div className="pd-display-grid">{ready.map(renderCard)}</div>
            </div>
          )}
        </div>
      )}
      {toast && <div role="status" style={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', background: '#0F172A', color: '#fff', padding: '10px 18px', borderRadius: 12, fontSize: 14, fontWeight: 600, border: '1px solid rgba(255,255,255,0.15)', zIndex: 300 }}>{toast}</div>}
    </div>
  )
}
