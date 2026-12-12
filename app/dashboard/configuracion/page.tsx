'use client'

import { useEffect, useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import { useDashboardStore } from '../../lib/DashboardStoreProvider'
import PhoneInput from '../../components/PhoneInput'
import { DASHBOARD_THEMES, useDashboardTheme } from '../../lib/dashboardTheme'
import './configuracion.css'
import LyteLeafLoader from '../../components/LyteLeafLoader'
import StoreOpenControl from '../StoreOpenControl'
import { PasswordCard, KitchenDisplayCard } from './SecurityCards'

// ── SECTION HEADER ─────────────────────────────────────────────
function SectionHeader({ title, desc, open, onToggle, saved }: {
  title: string; desc: string
  open: boolean; onToggle: () => void; saved?: boolean
}) {
  return (
    <div className="cf-section-header" onClick={onToggle}>
      <div className="cf-section-left">
        <div>
          <div className="cf-section-title">{title}</div>
          <div className="cf-section-desc">{desc}</div>
        </div>
      </div>
      <div className="cf-section-right">
        {saved && <span className="cf-saved-badge">Guardado</span>}
        <svg className={`cf-chevron${open ? ' open' : ''}`} viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
          <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd"/>
        </svg>
      </div>
    </div>
  )
}

// ── SAVE BUTTON ────────────────────────────────────────────────
function SaveBtn({ saving, onClick }: { saving: boolean; onClick: () => void }) {
  return (
    <button className="cf-save-btn" onClick={onClick} disabled={saving}>
      {saving ? 'Guardando…' : 'Guardar cambios'}
    </button>
  )
}

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const arr = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i)
  return arr.buffer
}

// ── THEME (per user, not per store) ───────────────────────────
function ThemeCard({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { theme, setTheme } = useDashboardTheme()
  return (
    <div className="cf-card">
      <SectionHeader title="Tema del panel" desc="Elige los colores de tu panel. Solo cambia cómo lo ves tú, no tu tienda." open={open} onToggle={onToggle} />
      {open && (
        <div className="cf-card-body">
          <div className="cf-theme-grid">
            {DASHBOARD_THEMES.map(t => (
              <button
                key={t.id}
                type="button"
                className={`cf-theme-opt${theme === t.id ? ' active' : ''}`}
                onClick={() => setTheme(t.id)}
                style={{ '--t-main': t.palette.navy, '--t-accent': t.palette.blue, '--t-soft': t.palette.lavender } as React.CSSProperties}
                aria-pressed={theme === t.id}
              >
                <span className="cf-theme-preview">
                  <span className="cf-theme-bar" />
                  <span className="cf-theme-body">
                    <span className="cf-theme-line" />
                    <span className="cf-theme-pill" />
                  </span>
                </span>
                <span className="cf-theme-name">
                  {t.name}
                  {theme === t.id && <svg viewBox="0 0 20 20" fill="currentColor" width="14" height="14"><path fillRule="evenodd" d="M16.7 5.3a1 1 0 010 1.4l-8 8a1 1 0 01-1.4 0l-4-4a1 1 0 111.4-1.4L8 12.6l7.3-7.3a1 1 0 011.4 0z" clipRule="evenodd" /></svg>}
                </span>
              </button>
            ))}
          </div>
          <div className="cf-theme-note">Se guarda en tu cuenta y se aplica al instante en todos tus dispositivos.</div>
        </div>
      )}
    </div>
  )
}

// ── MAIN PAGE ──────────────────────────────────────────────────
function ConfiguracionInner() {
  const { storeId, store: activeStore } = useDashboardStore()
  const searchParams = useSearchParams()
  const [loading, setLoading] = useState(true)
  const [openSection, setOpenSection] = useState<string>(() => searchParams.get('section') ?? 'general')

  // General
  const [storeName, setStoreName] = useState('')
  const [slug, setSlug] = useState('')
  const [storeEmail, setStoreEmail] = useState('')
  const [storeLocation, setStoreLocation] = useState('')
  const [mapUrl, setMapUrl] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [whatsapp2, setWhatsapp2] = useState('')
  const [country, setCountry] = useState('')
  const [storeLanguage, setStoreLanguage] = useState('default')
  const [storeCurrency, setStoreCurrency] = useState('USD')
  // Bs exchange rate: the daily BCV rate, or one the merchant sets.
  const [rateMode, setRateMode] = useState<'bcv' | 'custom'>('bcv')
  const [customRate, setCustomRate] = useState('')
  const [bcvRates, setBcvRates] = useState<Record<string, number>>({})
  const [operatingHours, setOperatingHours] = useState<Record<string, { open: boolean; start: string; end: string }>>(() => {
    const days = ['mon','tue','wed','thu','fri','sat','sun']
    return Object.fromEntries(days.map(d => [d, { open: false, start: '09:00', end: '18:00' }]))
  })
  const [socialLinks, setSocialLinks] = useState<Record<string, string>>({
    whatsapp_community: '', telegram: '', instagram: '', facebook: '', x: ''
  })
  const [savingGeneral, setSavingGeneral] = useState(false)
  const [savedGeneral, setSavedGeneral] = useState(false)

  // Confirmation buttons
  const [checkoutSettings, setCheckoutSettings] = useState<Record<string, unknown>>({})
  const [showWhatsappBtn, setShowWhatsappBtn] = useState(true)
  const [showTrackBtn, setShowTrackBtn] = useState(true)
  const [showMapBtn, setShowMapBtn] = useState(false)

  // Push notifications — per-device, not part of checkout_settings, so
  // these don't go through the "Guardar cambios" flow below.
  const [pushSupported, setPushSupported] = useState(true)
  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushBusy, setPushBusy] = useState(false)
  const [pushError, setPushError] = useState('')
  const [pushTestBusy, setPushTestBusy] = useState(false)
  const [pushTestResult, setPushTestResult] = useState('')
  const [pushDebugEndpoint, setPushDebugEndpoint] = useState<string | null>(null)

  const [error, setError] = useState('')

  useEffect(() => {
    const section = searchParams.get('section')
    if (section) setOpenSection(section)
  }, [searchParams])

  useEffect(() => {
    fetch('/api/bcv-rate').then(r => r.json()).then(d => setBcvRates(d.rates ?? {})).catch(() => {})
  }, [])

  useEffect(() => {
    if (!storeId) return
    async function load() {
      const { data: store, error: storeErr } = await supabase
        .from('stores').select('id,name,slug,city,email,map_url,whatsapp,whatsapp2,country,store_language,store_currency,operating_hours,social_links,checkout_settings')
        .eq('id', storeId!).maybeSingle()

      if (storeErr) { setError(storeErr.message); setLoading(false); return }

      if (store) {
        setStoreName(store.name ?? '')
        setSlug(store.slug ?? '')
        setStoreEmail((store as any).email ?? '')
        setStoreLocation((store as any).city ?? '')
        setMapUrl((store as any).map_url ?? '')
        setWhatsapp(store.whatsapp ?? '')
        setWhatsapp2((store as any).whatsapp2 ?? '')
        setCountry((store as any).country ?? '')
        setStoreLanguage((store as any).store_language ?? 'default')
        setStoreCurrency((store as any).store_currency ?? 'USD')
        const oh = (store as any).operating_hours
        if (oh && typeof oh === 'object') setOperatingHours(oh)
        const sl = (store as any).social_links
        if (sl && typeof sl === 'object') setSocialLinks(prev => ({ ...prev, ...sl }))
        const cs = (store as any).checkout_settings ?? {}
        setCheckoutSettings(cs)
        setShowWhatsappBtn(cs.showWhatsappBtn !== false)
        setShowTrackBtn(cs.showTrackBtn !== false)
        setShowMapBtn(Boolean(cs.showMapBtn))
        setRateMode(cs.rateMode === 'custom' ? 'custom' : 'bcv')
        setCustomRate(Number(cs.customRate) > 0 ? String(cs.customRate) : '')
      }
      setLoading(false)
    }
    load()
  }, [storeId])

  // Reflects whether THIS device's subscription is actually registered for
  // the currently active store — an owner managing more than one store can
  // have a subscription from a different one still sitting in the browser,
  // which used to show as "Activado" here even with nothing saved for the
  // store actually being viewed.
  useEffect(() => {
    if (!storeId) return
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) {
      setPushSupported(false)
      return
    }
    navigator.serviceWorker.getRegistration('/sw.js').then(async reg => {
      const sub = await reg?.pushManager.getSubscription()
      setPushDebugEndpoint(sub?.endpoint ?? null)
      if (!sub) { setPushEnabled(false); return }
      const { data } = await supabase
        .from('store_owner_push_subscriptions')
        .select('id').eq('store_id', storeId).eq('endpoint', sub.endpoint).maybeSingle()
      setPushEnabled(!!data)
    }).catch(() => {})
  }, [storeId])

  async function togglePush() {
    if (!storeId || pushBusy) return
    setPushError(''); setPushBusy(true)
    try {
      if (pushEnabled) {
        const reg = await navigator.serviceWorker.getRegistration('/sw.js')
        const sub = await reg?.pushManager.getSubscription()
        if (sub) {
          await supabase.from('store_owner_push_subscriptions').delete().eq('store_id', storeId).eq('endpoint', sub.endpoint)
          await sub.unsubscribe()
        }
        setPushEnabled(false)
      } else {
        const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
        if (permission !== 'granted') { setPushError('Debes permitir las notificaciones en tu navegador'); return }
        const reg = await navigator.serviceWorker.register('/sw.js')
        await navigator.serviceWorker.ready
        const existing = await reg.pushManager.getSubscription()
        const sub = existing ?? await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!),
        })
        const { error: subErr } = await supabase.from('store_owner_push_subscriptions').upsert({
          store_id: storeId,
          endpoint: sub.endpoint,
          subscription: JSON.parse(JSON.stringify(sub)),
        }, { onConflict: 'store_id,endpoint' })
        if (subErr) { setPushError(subErr.message); return }
        setPushEnabled(true)
      }
    } catch {
      setPushError('No se pudo activar las notificaciones en este dispositivo')
    } finally {
      setPushBusy(false)
    }
  }

  async function sendTestPush() {
    if (!storeId || pushTestBusy) return
    setPushTestResult(''); setPushTestBusy(true)
    try {
      const res = await fetch('/api/push-owner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId, title: 'Notificacion de prueba',
          body: 'Si ves esto, las notificaciones estan funcionando',
          url: '/dashboard/pedidos',
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) setPushTestResult(`Error: ${data.error ?? res.status}`)
      else if (data.sent > 0) setPushTestResult(`Enviada a ${data.sent} dispositivo${data.sent > 1 ? 's' : ''} — revisa si llego`)
      else if (data.found > 0) setPushTestResult(`Encontre ${data.found} dispositivo${data.found > 1 ? 's' : ''} pero el envio fallo: ${data.lastError ?? 'error desconocido'}`)
      else setPushTestResult('No hay ningun dispositivo con notificaciones activadas para esta tienda')
    } catch {
      setPushTestResult('No se pudo contactar al servidor')
    } finally {
      setPushTestBusy(false)
    }
  }

  function flash(set: (v: boolean) => void) {
    set(true); setTimeout(() => set(false), 3000)
  }

  async function saveGeneral() {
    if (!storeId) return
    setSavingGeneral(true); setError('')
    // this page holds a copy of the settings from when it opened: take the ones other screens
    // change (open/closed, cashiers, CXC) as they are now, so saving here doesn't undo them
    const { data: fresh } = await supabase.from('stores').select('checkout_settings').eq('id', storeId).maybeSingle()
    const latest = (fresh?.checkout_settings ?? {}) as Record<string, unknown>
    const others = Object.fromEntries(
      ['storeClosed', 'storeClosedBy', 'storeClosedAt', 'closedMessage', 'autoClose', 'cxcInSales', 'cajeros', 'cajeroPIN']
        .filter(k => k in latest).map(k => [k, latest[k]]),
    )
    const { error: err } = await supabase.from('stores').update({
      name: storeName.trim() || null,
      slug: slug.trim().toLowerCase().replace(/\s+/g, '-') || null,
      email: storeEmail.trim() || null,
      city: storeLocation.trim() || null,
      map_url: mapUrl.trim() || null,
      whatsapp: whatsapp || null,
      whatsapp2: whatsapp2 || null,
      country: country.trim() || null,
      store_language: storeLanguage,
      store_currency: storeCurrency,
      operating_hours: operatingHours,
      social_links: socialLinks,
      checkout_settings: {
        ...checkoutSettings,
        ...others,
        showWhatsappBtn,
        showTrackBtn,
        showMapBtn,
        rateMode: rateMode === 'custom' && Number(customRate.replace(',', '.')) > 0 ? 'custom' : 'bcv',
        customRate: Number(customRate.replace(',', '.')) > 0 ? Number(customRate.replace(',', '.')) : null,
      },
    }).eq('id', storeId)
    setSavingGeneral(false)
    if (err) { setError(err.message); return }
    flash(setSavedGeneral)
  }

  function toggleSection(s: string) { setOpenSection(prev => prev === s ? '' : s) }

  if (loading) return <div className="cf-spinner-wrap"><LyteLeafLoader size={48} /></div>
  if (!storeId) return (
    <div className="cf-spinner-wrap" style={{ flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 32, color: '#94A3B8' }}>—</div>
      <div style={{ fontWeight: 700, color: '#0F172A' }}>Configura tu tienda primero</div>
      <div style={{ fontSize: 13, color: '#94A3B8' }}>Ve a Mi tienda para empezar</div>
    </div>
  )

  return (
    <div className="cf-wrap">
      {error && <div className="cf-error">{error}</div>}

      {/* ── GENERAL ── */}
      <div className="cf-card">
        <SectionHeader title="General" desc="Información básica de tu negocio" open={openSection === 'general'} onToggle={() => toggleSection('general')} saved={savedGeneral} />
        {openSection === 'general' && (
          <div className="cf-card-body">

            {/* Business info */}
            <div className="cf-group-label">Información del negocio</div>

            <div className="cf-field">
              <label className="cf-label">Nombre del negocio</label>
              <input className="cf-input" value={storeName} onChange={e => setStoreName(e.target.value)} placeholder="Ej: Dulcería Mafer" />
            </div>

            <div className="cf-field">
              <label className="cf-label">Link del negocio</label>
              <div className="cf-slug-wrap">
                <span className="cf-slug-prefix">lyte-app.com/</span>
                <input
                  className="cf-input cf-slug-input"
                  value={slug}
                  onChange={e => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
                  placeholder="mi-tienda"
                />
              </div>
            </div>

            <div className="cf-field">
              <label className="cf-label">Correo del negocio</label>
              <input className="cf-input" type="email" value={storeEmail} onChange={e => setStoreEmail(e.target.value)} placeholder="contacto@minegocio.com" />
            </div>

            <div className="cf-field">
              <label className="cf-label">Ubicación del negocio</label>
              <input className="cf-input" value={storeLocation} onChange={e => setStoreLocation(e.target.value)} placeholder="Ej: Las Mercedes, Caracas" />
            </div>

            <div className="cf-field">
              <label className="cf-label">URL del mapa</label>
              <input className="cf-input" value={mapUrl} onChange={e => setMapUrl(e.target.value)} placeholder="https://maps.google.com/..." />
            </div>

            {/* WhatsApp */}
            <div className="cf-group-label" style={{ marginTop: 6 }}>WhatsApp</div>

            <div className="cf-field">
              <label className="cf-label">Número principal (recibe pedidos)</label>
              <PhoneInput value={whatsapp} onChange={setWhatsapp} />
            </div>

            <div className="cf-field">
              <label className="cf-label">Número adicional (opcional)</label>
              <PhoneInput value={whatsapp2} onChange={setWhatsapp2} />
            </div>

            {/* Region & language */}
            <div className="cf-group-label" style={{ marginTop: 6 }}>Región e idioma</div>

            <div className="cf-two-col">
              <div className="cf-field">
                <label className="cf-label">País / Región</label>
                <input className="cf-input" value={country} onChange={e => setCountry(e.target.value)} placeholder="Ej: Venezuela" />
              </div>
              <div className="cf-field">
                <label className="cf-label">Idioma de la tienda</label>
                <select className="cf-input cf-select" value={storeLanguage} onChange={e => setStoreLanguage(e.target.value)}>
                  <option value="default">Default del sistema</option>
                  <option value="es">Español</option>
                  <option value="en">English</option>
                </select>
              </div>
            </div>

            {/* Currency */}
            <div className="cf-group-label" style={{ marginTop: 6 }}>Moneda de venta</div>
            <div className="cf-two-col">
              <div className="cf-field">
                <label className="cf-label">Moneda</label>
                <select className="cf-input cf-select" value={storeCurrency} onChange={e => setStoreCurrency(e.target.value)}>
                  <option value="USD">Dólar americano (USD $)</option>
                  <option value="EUR">Euro (EUR €)</option>
                </select>
                <span style={{ fontSize: 11, color: '#94A3B8', marginTop: 4 }}>
                  Los precios de la tienda se muestran en esta moneda. En el checkout se muestra la equivalencia en Bs según la tasa elegida.
                </span>
              </div>
              <div className="cf-field">
                <label className="cf-label">Tasa de cambio a Bs</label>
                <select className="cf-input cf-select" value={rateMode} onChange={e => setRateMode(e.target.value as 'bcv' | 'custom')}>
                  <option value="bcv">Tasa BCV del día (automática)</option>
                  <option value="custom">Tasa personalizada</option>
                </select>
                {rateMode === 'custom' && (
                  <input
                    className="cf-input"
                    style={{ marginTop: 8 }}
                    inputMode="decimal"
                    value={customRate}
                    onChange={e => setCustomRate(e.target.value.replace(/[^0-9.,]/g, ''))}
                    placeholder={`Bs por 1 ${storeCurrency}`}
                  />
                )}
                <span style={{ fontSize: 11, color: '#94A3B8', marginTop: 4 }}>
                  {rateMode === 'custom'
                    ? `Bs por cada 1 ${storeCurrency}. Se usa en el checkout, la caja y el enlace del cajero.`
                    : 'Se actualiza sola cada día.'}
                  {bcvRates[storeCurrency] ? ` BCV hoy: Bs ${bcvRates[storeCurrency].toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}` : ''}
                </span>
              </div>
            </div>

            {/* Operating hours */}
            <div className="cf-group-label" style={{ marginTop: 6 }}>Tienda abierta o cerrada</div>
            <div style={{ marginBottom: 16 }}><StoreOpenControl storeId={storeId} /></div>

            <div className="cf-group-label" style={{ marginTop: 6 }}>Horas operativas</div>

            <div className="cf-hours-grid">
              {[
                { key: 'mon', label: 'Lunes' },
                { key: 'tue', label: 'Martes' },
                { key: 'wed', label: 'Miércoles' },
                { key: 'thu', label: 'Jueves' },
                { key: 'fri', label: 'Viernes' },
                { key: 'sat', label: 'Sábado' },
                { key: 'sun', label: 'Domingo' },
              ].map(({ key, label }) => {
                const day = operatingHours[key] ?? { open: false, start: '09:00', end: '18:00' }
                return (
                  <div key={key} className={`cf-hours-row${day.open ? ' cf-hours-open' : ''}`}>
                    <button
                      className={`cf-toggle${day.open ? ' on' : ''}`}
                      onClick={() => setOperatingHours(prev => ({ ...prev, [key]: { ...day, open: !day.open } }))}
                    >
                      <div className="cf-toggle-knob" />
                    </button>
                    <span className="cf-hours-day">{label}</span>
                    {day.open ? (
                      <div className="cf-hours-times">
                        <input
                          type="time"
                          className="cf-input cf-time-input"
                          value={day.start}
                          onChange={e => setOperatingHours(prev => ({ ...prev, [key]: { ...day, start: e.target.value } }))}
                        />
                        <span className="cf-hours-sep">—</span>
                        <input
                          type="time"
                          className="cf-input cf-time-input"
                          value={day.end}
                          onChange={e => setOperatingHours(prev => ({ ...prev, [key]: { ...day, end: e.target.value } }))}
                        />
                      </div>
                    ) : (
                      <span className="cf-hours-closed">Cerrado</span>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Communities / Social */}
            <div className="cf-group-label" style={{ marginTop: 6 }}>Comunidades y redes sociales</div>

            {[
              { key: 'whatsapp_community', label: 'WhatsApp Community', placeholder: 'https://chat.whatsapp.com/...' },
              { key: 'telegram', label: 'Telegram', placeholder: '@micanal o https://t.me/...' },
              { key: 'instagram', label: 'Instagram', placeholder: '@mitienda' },
              { key: 'facebook', label: 'Facebook', placeholder: 'https://facebook.com/...' },
              { key: 'x', label: 'X (Twitter)', placeholder: '@mitienda' },
            ].map(({ key, label, placeholder }) => (
              <div key={key} className="cf-field">
                <label className="cf-label">{label}</label>
                <input
                  className="cf-input"
                  value={socialLinks[key] ?? ''}
                  onChange={e => setSocialLinks(prev => ({ ...prev, [key]: e.target.value }))}
                  placeholder={placeholder}
                />
              </div>
            ))}

            {/* Confirmation buttons */}
            <div className="cf-group-label" style={{ marginTop: 6 }}>Botones de confirmacion de pedido</div>

            {[
              { key: 'whatsapp', label: 'Boton de WhatsApp', val: showWhatsappBtn, set: setShowWhatsappBtn },
              { key: 'track',    label: 'Link de rastreo del pedido', val: showTrackBtn, set: setShowTrackBtn },
              { key: 'map',      label: 'Link de ubicacion de la tienda', val: showMapBtn, set: setShowMapBtn },
            ].map(({ key, label, val, set }) => (
              <div key={key} className={`cf-hours-row${val ? ' cf-hours-open' : ''}`} style={{ cursor: 'pointer' }} onClick={() => set(v => !v)}>
                <button
                  className={`cf-toggle${val ? ' on' : ''}`}
                  onClick={e => { e.stopPropagation(); set(v => !v) }}
                >
                  <div className="cf-toggle-knob" />
                </button>
                <span className="cf-hours-day" style={{ flex: 1 }}>{label}</span>
                <span style={{ fontSize: 11, color: val ? 'var(--lyte-navy)' : '#94A3B8', fontWeight: 500 }}>
                  {val ? 'Visible' : 'Oculto'}
                </span>
              </div>
            ))}

            {/* Push notifications — per-device toggle, saved immediately on click */}
            <div className="cf-group-label" style={{ marginTop: 6 }}>Notificaciones</div>
            {activeStore && (
              <div style={{ fontSize: 12, color: '#94A3B8', marginBottom: 8 }}>
                Aplica a la tienda activa: <strong style={{ color: '#0F172A' }}>{activeStore.name}</strong>
              </div>
            )}
            {/* Temporary diagnostic — remove once push delivery is confirmed working */}
            <div style={{ fontSize: 10, color: '#CBD5E1', marginBottom: 8, wordBreak: 'break-all' as const, fontFamily: 'monospace' }}>
              storeId: {storeId ?? '(ninguno)'}<br />
              endpoint: {pushDebugEndpoint ? `...${pushDebugEndpoint.slice(-24)}` : '(sin suscripcion en este dispositivo)'}
            </div>
            {pushSupported ? (
              <div className={`cf-hours-row${pushEnabled ? ' cf-hours-open' : ''}`} style={{ cursor: pushBusy ? 'wait' : 'pointer' }} onClick={togglePush}>
                <button className={`cf-toggle${pushEnabled ? ' on' : ''}`} disabled={pushBusy} onClick={e => { e.stopPropagation(); togglePush() }}>
                  <div className="cf-toggle-knob" />
                </button>
                <div style={{ flex: 1 }}>
                  <span className="cf-hours-day">Avisarme cuando llegue un pedido</span>
                  <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 2 }}>Notificacion en este dispositivo, aunque no tengas el dashboard abierto</div>
                </div>
                <span style={{ fontSize: 11, color: pushEnabled ? 'var(--lyte-navy)' : '#94A3B8', fontWeight: 500 }}>
                  {pushBusy ? '...' : pushEnabled ? 'Activado' : 'Desactivado'}
                </span>
              </div>
            ) : (
              <div style={{ fontSize: 12, color: '#94A3B8' }}>Tu navegador no soporta notificaciones push. En iPhone, agrega el dashboard a tu pantalla de inicio primero.</div>
            )}
            {pushError && <div style={{ fontSize: 12, color: '#EF4444', marginTop: 6 }}>{pushError}</div>}
            {pushEnabled && (
              <div style={{ marginTop: 10 }}>
                <button
                  type="button"
                  onClick={sendTestPush}
                  disabled={pushTestBusy}
                  style={{
                    padding: '8px 14px', borderRadius: 8, border: '1.5px solid #E2E8F0', background: 'white',
                    color: '#0F172A', fontSize: 12, fontWeight: 600, cursor: pushTestBusy ? 'wait' : 'pointer',
                  }}
                >
                  {pushTestBusy ? 'Enviando...' : 'Enviar notificacion de prueba'}
                </button>
                {pushTestResult && <div style={{ fontSize: 12, color: '#64748B', marginTop: 6 }}>{pushTestResult}</div>}
              </div>
            )}

            <SaveBtn saving={savingGeneral} onClick={saveGeneral} />
          </div>
        )}
      </div>

      <ThemeCard open={openSection === 'tema'} onToggle={() => toggleSection('tema')} />

      <KitchenDisplayCard open={openSection === 'display'} onToggle={() => toggleSection('display')} storeId={storeId} />
      <PasswordCard open={openSection === 'seguridad'} onToggle={() => toggleSection('seguridad')} />

    </div>
  )
}

export default function ConfiguracionPage() {
  return (
    <Suspense>
      <ConfiguracionInner />
    </Suspense>
  )
}
