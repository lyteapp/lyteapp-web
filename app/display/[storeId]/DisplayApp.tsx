'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import './display.css'

type SelectedOptions = {
  variables?: Record<string, string[] | string>
  color?: string
  additionals?: { name: string; price: number }[]
  notes?: string
  promo?: string
}
type Item = { product_name: string; quantity: number; selected_options?: SelectedOptions | null }
type Order = {
  id: string; order_number: number | null; status: string; created_at: string; ready_at: string | null
  delivery_type: string | null; service_type: string | null; customer_name: string; customer_notes: string | null
  locker_number: number | null; locker_notified_at: string | null
  /** the payment hasn't been collected yet: it can't move on */
  waiting: 'caja' | 'debito' | null
  items: Item[]
}
type StoreInfo = { name: string; logoUrl: string | null; accentColor: string; lockerCount: number }

const TOKEN_KEY = (id: string) => `display-token-${id}`
const POLL_MS = 5000
const ANNOUNCE_WINDOW_MS = 10000
const NEXT: Record<string, { to: string; label: string }> = {
  pending: { to: 'confirmed', label: 'Marcar recibido' },
  confirmed: { to: 'processing', label: 'En proceso' },
  processing: { to: 'ready', label: 'Marcar listo' },
}
const first = (name: string) => name.trim().split(/\s+/)[0] || name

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

function elapsed(createdAt: string, nowMs: number, warn: number, alert: number) {
  const mins = Math.max(0, Math.floor((nowMs - new Date(createdAt).getTime()) / 60_000))
  const label = mins < 1 ? '< 1 min' : mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`
  return { label, level: mins >= alert ? 'alert' : mins >= warn ? 'warn' : 'ok' }
}

function Options({ opts }: { opts?: SelectedOptions | null }) {
  if (!opts) return null
  const groups = Object.entries(opts.variables ?? {})
    .map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).filter(Boolean)] as const)
    .filter(([, vals]) => vals.length > 0)
  if (!groups.length && !opts.color && !opts.additionals?.length && !opts.notes) return null
  return (
    <div className="dp-opts">
      {groups.map(([k, vals]) => <div key={k} className="dp-opt"><span className="dp-opt-k">{k}</span>{vals.join(' · ')}</div>)}
      {opts.color && <div className="dp-opt"><span className="dp-opt-k">Color</span>{opts.color}</div>}
      {!!opts.additionals?.length && <div className="dp-opt"><span className="dp-opt-k">Extras</span>{opts.additionals.map(a => `+ ${a.name}`).join(' · ')}</div>}
      {opts.notes && <div className="dp-opt dp-opt-note">{opts.notes}</div>}
    </div>
  )
}

export default function DisplayApp() {
  const storeId = useParams().storeId as string

  const [token, setToken] = useState<string | null>(() => { try { return localStorage.getItem(TOKEN_KEY(storeId)) } catch { return null } })
  const tokenRef = useRef(token)
  const [store, setStore] = useState<StoreInfo | null>(null)
  const [orders, setOrders] = useState<Order[]>([])
  const [loaded, setLoaded] = useState(false)
  const [offline, setOffline] = useState(false)
  const [tab, setTab] = useState<'comandas' | 'casilleros'>('comandas')
  const [notice, setNotice] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  // sign-in
  const [keyInput, setKeyInput] = useState('')
  const [loginError, setLoginError] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)

  // lockers
  const [pickId, setPickId] = useState<string | null>(null)
  const [openLocker, setOpenLocker] = useState<string | null>(null)
  const [sentAt, setSentAt] = useState<Record<string, number>>({})
  const [clock, setClock] = useState(() => Date.now())
  // how far this phone's clock is from the server's (card timers use the server's)
  const [offset, setOffset] = useState(0)

  // sound: browsers only allow it after a touch
  const audioRef = useRef<AudioContext | null>(null)
  const [soundOn, setSoundOn] = useState(false)
  const seen = useRef<Set<string> | null>(null)

  const warnMins = 10, alertMins = 20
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
      const res = await fetch(`/api/display?storeId=${storeId}`, { headers: { 'x-display-token': tok }, cache: 'no-store' })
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
  async function act(body: Record<string, unknown>, key: string): Promise<boolean> {
    if (busy) return false
    setBusy(key)
    try {
      const res = await fetch('/api/display', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-display-token': tokenRef.current ?? '' },
        body: JSON.stringify({ ...body, storeId }), cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) { signOut('La sesión venció o cambiaron la clave. Entra de nuevo.'); return false }
      if (!res.ok) { showToast(data.error ?? 'No se pudo hacer el cambio'); refresh(); return false }
      await refresh()
      return true
    } catch {
      showToast('Sin conexión. Inténtalo de nuevo.')
      return false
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

  // ── the board ──
  const prep = orders.filter(o => o.status !== 'ready')
  const ready = orders.filter(o => o.status === 'ready')
  const hasLockers = store.lockerCount > 0
  const unplaced = ready.filter(o => o.locker_number == null)
  const byLocker = new Map(ready.filter(o => o.locker_number != null).map(o => [o.locker_number, o]))
  const picked = unplaced.find(o => o.id === pickId) ?? null
  const lockerOrder = openLocker ? (orders.find(o => o.id === openLocker) ?? null) : null
  const announcedAt = lockerOrder
    ? Math.max(sentAt[lockerOrder.id] ?? 0, lockerOrder.locker_notified_at ? new Date(lockerOrder.locker_notified_at).getTime() : 0)
    : 0
  const announcingLeft = Math.max(0, announcedAt + ANNOUNCE_WINDOW_MS - nowMs)

  const card = (o: Order) => {
    const next = NEXT[o.status]
    const t = elapsed(o.created_at, nowMs, warnMins, alertMins)
    return (
      <div key={o.id} className={`dp-card dp-s-${o.status}${o.waiting ? ' dp-waiting' : ''}`}>
        <div className="dp-card-head">
          <span className="dp-num">#{o.order_number ?? o.id.slice(0, 4).toUpperCase()}</span>
          <span className={`dp-time dp-t-${o.status === 'ready' ? 'ok' : t.level}`}>{t.label}</span>
          <span className="dp-status">{o.status === 'pending' ? 'Nuevo' : o.status === 'confirmed' ? 'Recibido' : o.status === 'processing' ? 'En proceso' : 'Listo'}</span>
        </div>
        <div className="dp-who">
          <strong>{o.customer_name}</strong>
          {o.service_type === 'dine_in' && <span className="dp-tag dp-tag-dine">Comer aquí</span>}
          {o.service_type === 'takeout' && <span className="dp-tag dp-tag-take">Para llevar</span>}
          {o.delivery_type === 'delivery' && <span className="dp-tag dp-tag-del">Delivery</span>}
        </div>
        <div className="dp-items">
          {o.items.map((it, i) => (
            <div key={i} className="dp-item">
              <span className="dp-qty">{it.quantity}x</span>
              <div className="dp-item-body"><div className="dp-pname">{it.product_name}{it.selected_options?.promo && <span className="dp-tag dp-tag-del" style={{ marginLeft: 8 }}>2x1 gratis</span>}</div><Options opts={it.selected_options} /></div>
            </div>
          ))}
          {o.items.length === 0 && <div className="dp-none">Sin productos registrados</div>}
        </div>
        {o.customer_notes && <div className="dp-notes">{o.customer_notes}</div>}
        {o.waiting && (
          <div className="dp-wait">{o.waiting === 'debito' ? 'Esperando el pago por Débito inmediato' : 'Esperando que Caja cobre este pedido'}</div>
        )}
        {o.status === 'ready' && (
          <div className="dp-ready-line">
            {o.locker_number != null ? `En el casillero ${o.locker_number}` : hasLockers ? 'Sin casillero todavía' : o.delivery_type === 'delivery' ? 'Esperando al repartidor' : 'Listo para entregar'}
          </div>
        )}
        {next && !o.waiting && (
          <button className={`dp-action dp-a-${o.status}`} disabled={!!busy} onClick={() => act({ action: 'status', orderId: o.id, status: next.to }, o.id)}>
            {busy === o.id ? '...' : next.label}
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="dp-root" style={{ ['--dp-accent' as string]: store.accentColor }}>
      <header className="dp-header">
        <div className="dp-brand">
          {store.logoUrl ? <img src={store.logoUrl} alt="" className="dp-logo" /> : <div className="dp-logo dp-logo-fb">{store.name.slice(0, 2).toUpperCase()}</div>}
          <div className="dp-brand-name">{store.name}</div>
        </div>
        <button className="dp-out" onClick={() => signOut('')} aria-label="Salir">Salir</button>
      </header>

      {hasLockers && (
        <nav className="dp-tabs">
          <button className={tab === 'comandas' ? 'on' : ''} onClick={() => setTab('comandas')}>Comandas{prep.length > 0 && <b>{prep.length}</b>}</button>
          <button className={tab === 'casilleros' ? 'on' : ''} onClick={() => setTab('casilleros')}>Casilleros{unplaced.length > 0 && <b className="dp-b-alert">{unplaced.length}</b>}</button>
        </nav>
      )}

      {offline && <div className="dp-banner dp-banner-off">Sin conexión · mostrando lo último que llegó</div>}
      {!soundOn && <div className="dp-banner dp-banner-sound">Toca la pantalla para activar el sonido de pedidos nuevos</div>}

      <main className="dp-main">
        {(tab === 'comandas' || !hasLockers) ? (
          <>
            {prep.length === 0 && ready.length === 0 && <div className="dp-empty">Sin comandas activas</div>}
            {prep.length > 0 && <><div className="dp-section">En preparación · {prep.length}</div>{prep.map(card)}</>}
            {ready.length > 0 && <><div className="dp-section dp-section-ready">Listos · {ready.length}</div>{ready.map(card)}</>}
          </>
        ) : (
          <div className="dp-lockers">
            <div className="dp-lockers-hint">
              {picked ? `Elige el casillero para ${first(picked.customer_name)}` : unplaced.length ? 'Toca un pedido listo y luego su casillero' : 'No hay pedidos listos sin casillero'}
            </div>
            {unplaced.length > 0 && (
              <div className="dp-chips">
                {unplaced.map(o => (
                  <button key={o.id} className={`dp-chip${pickId === o.id ? ' on' : ''}`} onClick={() => setPickId(p => (p === o.id ? null : o.id))}>
                    {first(o.customer_name)}{o.order_number != null && <span>#{o.order_number}</span>}
                  </button>
                ))}
              </div>
            )}
            <div className="dp-grid">
              {Array.from({ length: store.lockerCount }, (_, i) => i + 1).map(n => {
                const occ = byLocker.get(n)
                const free = !occ && !!picked
                return (
                  <button key={n} className={`dp-locker${occ ? ' occ' : ''}${free ? ' free' : ''}`} disabled={!occ && !free}
                    onClick={async () => {
                      if (occ) { setOpenLocker(occ.id); return }
                      if (picked && await act({ action: 'assign', orderId: picked.id, lockerNumber: n }, `locker-${n}`)) setPickId(null)
                    }}>
                    <span className="dp-locker-n">{n}</span>
                    <span className="dp-locker-who">{occ ? first(occ.customer_name) : free ? 'Tocar' : 'Libre'}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </main>

      {lockerOrder && (
        <div className="dp-modal" onClick={() => !busy && setOpenLocker(null)}>
          <div className="dp-modal-card" onClick={e => e.stopPropagation()}>
            <div className="dp-modal-title">Casillero {lockerOrder.locker_number}</div>
            <div className="dp-modal-sub">Pedido de <strong>{lockerOrder.customer_name}</strong>{lockerOrder.order_number != null ? ` #${lockerOrder.order_number}` : ''}</div>
            <button className="dp-modal-btn dp-renotify" disabled={!!busy || announcingLeft > 0}
              onClick={async () => { const at = Date.now(); if (await act({ action: 'notify', orderId: lockerOrder.id }, 'notify')) { setSentAt(m => ({ ...m, [lockerOrder.id]: at })); setClock(at) } }}>
              {announcingLeft > 0 ? `Anunciando… ${Math.ceil(announcingLeft / 1000)} s` : 'Volver a anunciar'}
            </button>
            <div className="dp-modal-ask">¿Ya retiró su pedido?</div>
            <div className="dp-modal-row">
              <button className="dp-modal-btn dp-cancel" disabled={!!busy} onClick={() => setOpenLocker(null)}>Cancelar</button>
              <button className="dp-modal-btn dp-confirm" disabled={!!busy}
                onClick={async () => { if (await act({ action: 'release', orderId: lockerOrder.id }, 'release')) setOpenLocker(null) }}>
                {busy === 'release' ? '...' : 'Confirmar retiro'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="dp-toast" role="status">{toast}</div>}
    </div>
  )
}
