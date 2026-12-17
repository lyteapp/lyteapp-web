'use client'

import { useState, useEffect, useRef } from 'react'
import { supabase } from '../../../lib/supabase'
import { useDashboardStore } from '../../../lib/DashboardStoreProvider'
import Link from 'next/link'
import UnsavedNotice, { stableJson } from '../UnsavedNotice'
import BankCredentials from './BankCredentials'
import '../canal.css'

// The checkout's sections, in page order (their data-sec index), for the
// phone layout's icon bar
const CO_SECTIONS: { label: string; icon: React.ReactNode }[] = [
  { label: 'Metodos de pago', icon: <><rect x="2.5" y="5.5" width="19" height="13" rx="2" /><path d="M2.5 10h19M6 15h4" /></> },
  { label: 'Campos del formulario', icon: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></> },
  { label: 'Tipo de entrega', icon: <><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="17.5" r="1.6" /><circle cx="17" cy="17.5" r="1.6" /></> },
  { label: 'Reglas del pedido', icon: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" /></> },
  { label: 'Numeracion de pedidos', icon: <path d="M9 3L7 21M17 3l-2 18M4 8h17M3 16h17" /> },
  { label: 'Color de acentos', icon: <><path d="M12 3a9 9 0 100 18c1.1 0 1.6-.8 1.6-1.6 0-1.2-1-1.6-1-2.6 0-1 .8-1.8 1.8-1.8H17a4 4 0 004-4C21 6.5 17 3 12 3z" /><circle cx="7.5" cy="11" r="1" /><circle cx="10" cy="7" r="1" /><circle cx="15" cy="7.5" r="1" /></> },
  { label: 'Boton de WhatsApp', icon: <path d="M4 20l1.3-3.9A8 8 0 1112 20a8 8 0 01-3.9-1z" /> },
  { label: 'Sugerencias', icon: <><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 00-3.6 10.8c.4.3.6.8.6 1.3V16h6v-.9c0-.5.2-1 .6-1.3A6 6 0 0012 3z" /></> },
]

const ACCENT_PRESETS = ['#7C3AED', '#2563EB', '#DC2626', '#D97706', '#059669', '#DB2777', '#0F172A', '#64748B']

// ── PAYMENT METHODS ────────────────────────────────────────────
interface PaymentMethod {
  id: string; name: string; icon: string; enabled: boolean
  fields: { key: string; label: string; placeholder: string }[]
  values: Record<string, string>
  /** offered only when the customer picks up in the store (or orders at the kiosk) */
  pickupOnly?: boolean
}
const METHODS: Omit<PaymentMethod, 'enabled' | 'values'>[] = [
  { id: 'pago_movil', name: 'Pago Movil', icon: 'PM', fields: [
    { key: 'banco', label: 'Banco', placeholder: 'Ej: Banesco' },
    { key: 'cedula', label: 'Cedula / RIF', placeholder: 'Ej: V-12345678' },
    { key: 'telefono', label: 'Telefono', placeholder: 'Ej: 0414-1234567' },
  ]},
  { id: 'zelle', name: 'Zelle', icon: 'ZL', fields: [
    { key: 'email', label: 'Email o telefono', placeholder: 'nombre@email.com' },
    { key: 'titular', label: 'Nombre del titular', placeholder: 'Juan Perez' },
  ]},
  { id: 'zinli', name: 'Zinli', icon: 'ZN', fields: [
    { key: 'email', label: 'Correo o usuario de Zinli', placeholder: 'nombre@email.com' },
    { key: 'titular', label: 'Nombre del titular', placeholder: 'Juan Perez' },
  ]},
  { id: 'paypal', name: 'PayPal', icon: 'PP', fields: [
    { key: 'email', label: 'Email o PayPal.me', placeholder: 'nombre@email.com o paypal.me/tuusuario' },
    { key: 'titular', label: 'Nombre del titular', placeholder: 'Juan Perez' },
  ]},
  { id: 'usdt', name: 'USDT / Cripto', icon: 'CR', fields: [
    { key: 'red', label: 'Red', placeholder: 'Ej: TRC20 (Tron)' },
    { key: 'wallet', label: 'Wallet / Direccion', placeholder: 'TXxx...' },
  ]},
  { id: 'efectivo', name: 'Efectivo', icon: 'EF', fields: [
    { key: 'instrucciones', label: 'Instrucciones', placeholder: 'Pago al momento de entrega' },
  ]},
  { id: 'transferencia', name: 'Transferencia bancaria', icon: 'TB', fields: [
    { key: 'banco', label: 'Banco', placeholder: 'Ej: Mercantil' },
    { key: 'cuenta', label: 'No de cuenta', placeholder: '0105-0000-00-0000000000' },
    { key: 'titular', label: 'Titular', placeholder: 'Juan Perez' },
    { key: 'rif', label: 'Cedula / RIF', placeholder: 'V-12345678' },
  ]},
  { id: 'binance', name: 'Binance Pay', icon: 'BN', fields: [
    { key: 'id', label: 'Binance ID / Pay ID', placeholder: 'Ej: 123456789' },
  ]},
  { id: 'punto_venta', name: 'Punto de venta', icon: 'PV', fields: [
    { key: 'instrucciones', label: 'Instrucciones', placeholder: 'Ej: Disponible en local' },
  ]},
  // charged through the store's own BNC account (credentials below): the
  // customer gets a code from their bank and the order is paid on the spot
  { id: 'debito_inmediato', name: 'Débito inmediato (BNC)', icon: 'DI', fields: [] },
]

interface CheckoutSettings {
  requireName: boolean; requirePhone: boolean
  // Whether the "Ubicacion de entrega" box (address/GPS/saved locations)
  // shows at all for domicilio — some stores coordinate the address
  // separately and don't want to ask for it in the checkout itself.
  showLocationBox: boolean
  allowNotes: boolean; minOrder: string; deliveryEnabled: boolean; deliveryFee: string
  deliveryTypes: { delivery: boolean; pickup: boolean; national: boolean }
  shippingAgencies: { id: string; name: string; logoUrl: string }[]
  pickupLocations: { id: string; name: string; address: string }[]
  requirePaymentMethod: boolean; requirePaymentProof: boolean
  whatsappFloating: boolean
  showBcvInSummary: boolean
  showBsOnProducts: boolean
  showLocationLink: boolean
  // Link of the payment proof in the WhatsApp order message
  showProofLink: boolean
  // Checkout one step at a time on a phone too (delivery and location come before the payment)
  stepCheckout: boolean
  // Title line of the WhatsApp order message, e.g. "*Comanda #12*".
  orderTitle: string
  // Empty = matches the store's general accent color automatically.
  accentColor: string
  // "¿Te provoca algo más?": products of these categories offered under the
  // cart in the checkout (drinks, desserts…)
  suggestions: { enabled: boolean; title: string; categoryIds: string[] }
}

const DEFAULTS: CheckoutSettings = {
  requireName: true, requirePhone: true, showLocationBox: true,
  allowNotes: true, minOrder: '', deliveryEnabled: false, deliveryFee: '',
  deliveryTypes: { delivery: true, pickup: false, national: false },
  shippingAgencies: [],
  pickupLocations: [],
  requirePaymentMethod: false, requirePaymentProof: false,
  whatsappFloating: false,
  accentColor: '',
  showBcvInSummary: true,
  showBsOnProducts: false,
  showLocationLink: false,
  showProofLink: true,
  stepCheckout: false,
  orderTitle: 'Comanda',
  suggestions: { enabled: false, title: '', categoryIds: [] },
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="cn-toggle">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="cn-toggle-track" />
    </label>
  )
}

// Shows the real storefront's checkout, not a redrawn mockup — the iframe
// opens straight into /{slug}?previewCheckout=1, which seeds a sample cart
// and jumps to the checkout view (see StoreShell's isCheckoutPreview). It
// only reflects the last *saved* settings, so it reloads (via previewKey)
// after a successful save rather than redrawing on every keystroke.
function CheckoutPreview({ storeSlug, previewKey, frameStyle }: { storeSlug: string | null; previewKey: number; frameStyle?: React.CSSProperties }) {
  const [loadId] = useState(() => Date.now())
  return (
    <div className="cn-checkout-preview-frame" style={{
      border: '10px solid #1E1E2E', borderRadius: 36,
      boxShadow: '0 20px 60px rgba(0,0,0,0.25)',
      overflow: 'hidden', background: '#F8F7F4',
      height: 844, maxHeight: 844, display: 'flex', flexDirection: 'column',
      ...frameStyle,
    }}>
      {storeSlug ? (
        <iframe
          key={previewKey}
          src={`/${storeSlug}?previewCheckout=1&_r=${loadId}-${previewKey}`}
          style={{ width: '100%', height: '100%', border: 'none', display: 'block', background: 'white' }}
          title="Vista previa del checkout"
        />
      ) : (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94A3B8', fontSize: 12, textAlign: 'center', padding: 20 }}>
          Cargando vista previa...
        </div>
      )}
    </div>
  )
}

export default function CheckoutPage() {
  const { storeId, store } = useDashboardStore()
  const storeSlug = store?.slug ?? null
  const [settings, setSettings] = useState<CheckoutSettings>(DEFAULTS)
  const [saving, setSaving] = useState(false)
  const [success, setSuccess] = useState(false)
  const [settingsError, setSettingsError] = useState('')
  // Lives on stores.order_number_next (not inside checkout_settings) so the
  // sequential-numbering RPC can claim/increment it atomically per order.
  const [orderNumberNext, setOrderNumberNext] = useState('1')

  // Agencias de envio nacional
  const [newAgencyName, setNewAgencyName] = useState('')
  const [newAgencyLogo, setNewAgencyLogo] = useState('')
  const [agencyUploading, setAgencyUploading] = useState(false)
  const agencyLogoRef = useRef<HTMLInputElement | null>(null)

  async function handleAgencyLogoUpload(e: { target: { files: FileList | null } }) {
    const file = e.target.files?.[0]
    if (!file || !storeId) return
    setAgencyUploading(true)
    const ext = file.name.split('.').pop()
    const path = `agencies/${storeId}-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('store-assets').upload(path, file, { upsert: true, contentType: file.type, cacheControl: '31536000' })
    if (!error) {
      const { data } = supabase.storage.from('store-assets').getPublicUrl(path)
      setNewAgencyLogo(data.publicUrl)
    }
    setAgencyUploading(false)
  }

  function addAgency() {
    if (!newAgencyName.trim()) return
    setSettings(s => ({
      ...s,
      shippingAgencies: [...s.shippingAgencies, { id: crypto.randomUUID(), name: newAgencyName.trim(), logoUrl: newAgencyLogo }],
    }))
    setNewAgencyName(''); setNewAgencyLogo('')
  }

  function removeAgency(id: string) {
    setSettings(s => ({ ...s, shippingAgencies: s.shippingAgencies.filter(a => a.id !== id) }))
  }

  // Ubicaciones de retiro en tienda
  const [newPickupName, setNewPickupName] = useState('')
  const [newPickupAddress, setNewPickupAddress] = useState('')

  function addPickupLocation() {
    if (!newPickupName.trim()) return
    setSettings(s => ({
      ...s,
      pickupLocations: [...s.pickupLocations, { id: crypto.randomUUID(), name: newPickupName.trim(), address: newPickupAddress.trim() }],
    }))
    setNewPickupName(''); setNewPickupAddress('')
  }

  function removePickupLocation(id: string) {
    setSettings(s => ({ ...s, pickupLocations: s.pickupLocations.filter(p => p.id !== id) }))
  }

  // Pagos
  const [methods, setMethods] = useState<PaymentMethod[]>(() =>
    METHODS.map(m => ({ ...m, enabled: false, values: {} }))
  )
  const [openMethod, setOpenMethod] = useState<string | null>(null)
  // whether THIS store has saved its own BNC credentials (Débito inmediato needs them)
  const [bankConnected, setBankConnected] = useState(false)
  const [savingPagos, setSavingPagos] = useState(false)
  const [successPagos, setSuccessPagos] = useState(false)
  const [pagosError, setPagosError] = useState('')
  const [storeWhatsapp, setStoreWhatsapp] = useState<string | null>(null)
  const [previewKey, setPreviewKey] = useState(0)

  // What's stored, for the "unsaved changes" notice (Cancelar puts it back)
  const [savedSnap, setSavedSnap] = useState<{ settings: CheckoutSettings; orderNumberNext: string; methods: PaymentMethod[] } | null>(null)
  const [justSaved, setJustSaved] = useState(false)

  // Phone held upright: laid out like the Vitrina editor — the preview as a
  // phone in miniature on top, a bar of section icons at the bottom, and the
  // picked section in a sheet above the bar (‹ › to go through them).
  const [vp, setVp] = useState({ w: 0, h: 0 })
  const [mSec, setMSec] = useState<number | null>(null)
  useEffect(() => {
    const read = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    read()
    window.addEventListener('resize', read)
    return () => window.removeEventListener('resize', read)
  }, [])
  const phoneLayout = vp.w > 0 && vp.w <= 800 && vp.h > vp.w
  // the frame is 410×864 with its border; fit it in what's above the sheet
  const pvScale = phoneLayout
    ? Math.min((vp.w - 32) * 0.72 / 410, (vp.h - 72 - (mSec !== null ? vp.h * 0.42 : 0) - 40) / 864)
    : 1

  useEffect(() => {
    if (!storeId) return
    async function load() {
      try {
        const { data: store } = await supabase
          .from('stores')
          .select('checkout_settings,payment_methods,whatsapp,order_number_next')
          .eq('id', storeId!)
          .maybeSingle()
        if (!store) return
        setStoreWhatsapp((store as Record<string, unknown>).whatsapp as string | null ?? null)
        const loadedSettings: CheckoutSettings = store.checkout_settings ? { ...DEFAULTS, ...store.checkout_settings } : DEFAULTS
        loadedSettings.suggestions = { ...DEFAULTS.suggestions, ...(loadedSettings.suggestions ?? {}) }
        setSettings(loadedSettings)
        const nextNum = (store as Record<string, unknown>).order_number_next
        const loadedNum = typeof nextNum === 'number' ? String(nextNum) : '1'
        setOrderNumberNext(loadedNum)
        const pm = (store.payment_methods ?? {}) as Record<string, { enabled: boolean; values: Record<string, string>; pickupOnly?: boolean }>
        const loadedMethods = METHODS.map(m => {
          const s = pm[m.id]
          return s ? { ...m, enabled: s.enabled ?? false, values: s.values ?? {}, pickupOnly: !!s.pickupOnly } : { ...m, enabled: false, values: {} }
        })
        setMethods(loadedMethods)
        setSavedSnap({ settings: loadedSettings, orderNumberNext: loadedNum, methods: loadedMethods })
      } catch { /* silently handle */ }
    }
    load()
  }, [storeId])

  // the store's categories, for the suggestions picker
  const [suggestCats, setSuggestCats] = useState<{ id: string; name: string }[]>([])
  useEffect(() => {
    if (!storeId) return
    let alive = true
    supabase.from('categories').select('id, name').eq('store_id', storeId).order('position', { ascending: true })
      .then(({ data }) => { if (alive) setSuggestCats((data ?? []) as { id: string; name: string }[]) })
    return () => { alive = false }
  }, [storeId])

  function setSetting<K extends keyof CheckoutSettings>(key: K, value: CheckoutSettings[K]) {
    setSettings(s => ({ ...s, [key]: value }))
  }

  async function saveSettings(e: { preventDefault(): void }) {
    e.preventDefault()
    if (!storeId) return false
    setSettingsError(''); setSuccess(false); setSaving(true)
    const nextNum = parseInt(orderNumberNext, 10)
    const { error: err } = await supabase.from('stores').update({
      checkout_settings: settings,
      ...(Number.isFinite(nextNum) && nextNum > 0 ? { order_number_next: nextNum } : {}),
    }).eq('id', storeId)
    if (err) setSettingsError(err.message)
    else {
      setSuccess(true); setPreviewKey(k => k + 1)
      setSavedSnap(prev => prev && { ...prev, settings, orderNumberNext })
    }
    setSaving(false)
    return !err
  }

  // Pago Móvil: the store's own payment QR (the image its bank app makes),
  // shown to the customer at checkout — saved as that method's values.qr
  const [qrUploading, setQrUploading] = useState(false)
  async function onPagoMovilQr(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !storeId) return
    if (!file.type.startsWith('image/')) { setPagosError('Sube una imagen del QR (PNG o JPG)'); return }
    if (file.size > 5 * 1024 * 1024) { setPagosError('La imagen del QR es muy pesada (máximo 5 MB)'); return }
    setPagosError(''); setQrUploading(true)
    try {
      const ext = (file.name.split('.').pop() || 'png').toLowerCase()
      // (not recompressed: a blurred QR doesn't scan)
      const path = `payments/${storeId}-pago-movil-qr-${Date.now()}.${ext}`
      const { error: upErr } = await supabase.storage.from('store-assets')
        .upload(path, file, { upsert: true, contentType: file.type, cacheControl: '31536000' })
      if (upErr) throw upErr
      const url = supabase.storage.from('store-assets').getPublicUrl(path).data.publicUrl
      setMethods(prev => prev.map(x => x.id === 'pago_movil' ? { ...x, values: { ...x.values, qr: url } } : x))
    } catch (err) {
      setPagosError(err instanceof Error ? err.message : 'No se pudo subir el QR')
    }
    setQrUploading(false)
  }

  async function savePagos() {
    if (!storeId) return false
    setSavingPagos(true); setPagosError(''); setSuccessPagos(false)
    const pm: Record<string, { enabled: boolean; values: Record<string, string>; pickupOnly?: boolean }> = {}
    for (const m of methods) pm[m.id] = { enabled: m.enabled, values: m.values, ...(m.pickupOnly ? { pickupOnly: true } : {}) }
    const { error: err } = await supabase.from('stores').update({ payment_methods: pm }).eq('id', storeId)
    setSavingPagos(false)
    if (err) { setPagosError(err.message); return false }
    setSavedSnap(prev => prev && { ...prev, methods })
    setSuccessPagos(true)
    setPreviewKey(k => k + 1)
    setTimeout(() => setSuccessPagos(false), 3000)
    return true
  }

  const settingsDirty = !!savedSnap && (stableJson(settings) !== stableJson(savedSnap.settings) || orderNumberNext !== savedSnap.orderNumberNext)
  const pagosDirty = !!savedSnap && stableJson(methods.map(m => [m.id, m.enabled, m.values, !!m.pickupOnly])) !== stableJson(savedSnap.methods.map(m => [m.id, m.enabled, m.values, !!m.pickupOnly]))
  const hasUnsaved = settingsDirty || pagosDirty

  async function saveAll() {
    let ok = true
    if (settingsDirty) ok = (await saveSettings({ preventDefault() {} })) && ok
    if (pagosDirty) ok = (await savePagos()) && ok
    if (ok) { setJustSaved(true); setTimeout(() => setJustSaved(false), 2000) }
  }
  function discardChanges() {
    if (!savedSnap) return
    setSettings(savedSnap.settings)
    setOrderNumberNext(savedSnap.orderNumberNext)
    setMethods(savedSnap.methods)
    setSettingsError(''); setPagosError('')
  }

  return (
    <div className={`cn-page${phoneLayout ? ' cn-co-m cn-co-checkout' : ''}`} style={{ maxWidth: 'none' }} data-sec={mSec ?? 'none'}>
      <div className="cn-header">
        <div className="cn-title">Checkout</div>
        <div className="cn-desc">Configura el proceso de compra de tu tienda.</div>
      </div>

      <div className="cn-checkout-split">

        {/* ── Settings form ── */}
        <div style={{ flex: 1, minWidth: 0 }}>

          {/* ── Pagos ── */}
          <div className="cn-section" data-sec="0">
            <div className="cn-section-head">
              <div className="cn-section-icon">
                <svg viewBox="0 0 20 20" fill="currentColor">
                  <path d="M4 4a2 2 0 00-2 2v1h16V6a2 2 0 00-2-2H4zM2 9v5a2 2 0 002 2h12a2 2 0 002-2V9H2zm4 3a1 1 0 011-1h6a1 1 0 110 2H7a1 1 0 01-1-1z"/>
                </svg>
              </div>
              <div>
                <div className="cn-section-title">Metodos de pago</div>
                <div className="cn-section-sub">Activa los metodos que aceptas y agrega tus datos</div>
              </div>
            </div>
            <div className="cn-section-body" style={{ padding: '12px 20px 20px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {methods.map(m => (
                  <div key={m.id} style={{ border: '1px solid rgba(15,23,42,0.08)', borderRadius: 12, overflow: 'hidden', background: 'white' }}>
                    <div
                      style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}
                      onClick={() => setOpenMethod(prev => prev === m.id ? null : m.id)}
                    >
                      <div style={{ width: 32, height: 32, borderRadius: 8, background: '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700, color: '#64748B', flexShrink: 0 }}>
                        {m.icon}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#0F172A' }}>{m.name}</div>
                        <div style={{ fontSize: 11, color: m.enabled ? 'var(--lyte-navy)' : '#94A3B8' }}>
                          {m.enabled ? 'Activo' : m.id === 'debito_inmediato' && !bankConnected ? 'Requiere tus credenciales de BNC (abajo)' : 'Inactivo'}
                        </div>
                      </div>
                      <label className="cn-toggle" onClick={e => e.stopPropagation()}>
                        <input type="checkbox" checked={m.enabled}
                          // this store's own BNC credentials come first (see below)
                          disabled={m.id === 'debito_inmediato' && !bankConnected && !m.enabled}
                          onChange={e => setMethods(prev => prev.map(x => x.id === m.id ? { ...x, enabled: e.target.checked } : x))} />
                        <span className="cn-toggle-track" />
                      </label>
                    </div>
                    {openMethod === m.id && (
                      <div style={{ padding: '0 16px 16px', borderTop: '1px solid rgba(15,23,42,0.06)' }}>
                        {m.id === 'debito_inmediato' && (
                          <div className="cn-toggle-hint" style={{ paddingTop: 14 }}>
                            El cliente elige su banco, pone su cédula y teléfono, le llega un código por SMS y paga ahí mismo, sin comprobante. El dinero llega a la cuenta BNC de esta tienda: cada comercio debe solicitar su propia API a BNC y guardar sus credenciales abajo (&quot;Débito inmediato · BNC&quot;). Sin ellas, el método no aparece en la tienda.
                          </div>
                        )}
                        <div style={{ paddingTop: m.fields.length ? 14 : 0, display: 'grid', gridTemplateColumns: m.fields.length > 2 ? '1fr 1fr' : '1fr', gap: 12 }}>
                          {m.fields.map(f => (
                            <div key={f.key} className="cn-field" style={{ marginBottom: 0 }}>
                              <div className="cn-label">{f.label}</div>
                              <input
                                className="cn-input"
                                placeholder={f.placeholder}
                                value={m.values[f.key] ?? ''}
                                onChange={e => setMethods(prev => prev.map(x => x.id === m.id ? { ...x, values: { ...x.values, [f.key]: e.target.value } } : x))}
                              />
                            </div>
                          ))}
                        </div>
                        {m.id === 'punto_venta' && (
                          <div className="cn-toggle-row" style={{ marginTop: 14, paddingBottom: 0 }}>
                            <div className="cn-toggle-info">
                              <div className="cn-toggle-label">Solo para retiro en tienda</div>
                              <div className="cn-toggle-hint">El punto de venta solo le aparece al cliente que elige retirar en tienda (o que pide en el kiosko). En domicilio y envío nacional no se ofrece.</div>
                              {m.pickupOnly && !settings.deliveryTypes.pickup && (
                                <div style={{ fontSize: 12, color: '#92400E', background: '#FEF3C7', borderRadius: 8, padding: '6px 10px', marginTop: 8 }}>
                                  Tu tienda no tiene activado el retiro en tienda (Tipo de entrega), así que el punto de venta no aparecería en la tienda en línea.
                                </div>
                              )}
                            </div>
                            <Toggle checked={!!m.pickupOnly} onChange={v => setMethods(prev => prev.map(x => x.id === m.id ? { ...x, pickupOnly: v } : x))} />
                          </div>
                        )}
                        {m.id === 'pago_movil' && (
                          <div className="cn-field" style={{ marginTop: 14, marginBottom: 0 }}>
                            <div className="cn-label">QR de Pago Móvil <span style={{ fontWeight: 400, color: '#94A3B8' }}>(opcional)</span></div>
                            <div className="cn-toggle-hint" style={{ marginBottom: 8 }}>
                              La imagen del QR que te da la app de tu banco para cobrar. El cliente lo ve al elegir Pago Móvil: en el kiosko lo escanea con su teléfono, y en el teléfono lo guarda y lo abre en su banco.
                            </div>
                            {m.values.qr ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                <img src={m.values.qr} alt="QR de Pago Móvil" style={{ width: 96, height: 96, objectFit: 'contain', borderRadius: 10, border: '1px solid rgba(15,23,42,0.1)', background: 'white' }} />
                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                  <label className="cn-pill-btn" style={{ cursor: 'pointer' }}>
                                    {qrUploading ? 'Subiendo…' : 'Cambiar'}
                                    <input type="file" accept="image/*" style={{ display: 'none' }} onChange={onPagoMovilQr} disabled={qrUploading} />
                                  </label>
                                  <button type="button" className="cn-pill-btn" onClick={() => setMethods(prev => prev.map(x => x.id === 'pago_movil' ? { ...x, values: Object.fromEntries(Object.entries(x.values).filter(([k]) => k !== 'qr')) } : x))}>Quitar</button>
                                </div>
                              </div>
                            ) : (
                              <label className="cn-pill-btn" style={{ cursor: 'pointer', display: 'inline-flex' }}>
                                {qrUploading ? 'Subiendo…' : 'Subir imagen del QR'}
                                <input type="file" accept="image/*" style={{ display: 'none' }} onChange={onPagoMovilQr} disabled={qrUploading} />
                              </label>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {pagosError && <div className="cn-error" style={{ marginTop: 12 }}>{pagosError}</div>}
              {successPagos && <div className="cn-success" style={{ marginTop: 12 }}>Metodos de pago guardados.</div>}
              <div className="cn-actions">
                <button type="button" className="cn-save-btn" onClick={savePagos} disabled={savingPagos}>
                  {savingPagos ? 'Guardando...' : 'Guardar metodos de pago'}
                </button>
              </div>
              <BankCredentials storeId={storeId} onConnected={setBankConnected} />
            </div>
          </div>

          {/* ── Checkout settings ── */}
          <form onSubmit={saveSettings}>
            <div className="cn-section" data-sec="1">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M3 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 10a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 15a1 1 0 011-1h6a1 1 0 110 2H4a1 1 0 01-1-1z" clipRule="evenodd" />
                  </svg>
                </div>
                <div>
                  <div className="cn-section-title">Campos del formulario</div>
                  <div className="cn-section-sub">Que datos solicitar al comprador</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Nombre del cliente</div>
                    <div className="cn-toggle-hint">Pedir el nombre completo al hacer el pedido</div>
                  </div>
                  <Toggle checked={settings.requireName} onChange={v => setSetting('requireName', v)} />
                </div>
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Telefono del cliente</div>
                    <div className="cn-toggle-hint">Util para contactar y coordinar la entrega</div>
                  </div>
                  <Toggle checked={settings.requirePhone} onChange={v => setSetting('requirePhone', v)} />
                </div>
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Cuadro de ubicacion de entrega</div>
                    <div className="cn-toggle-hint">Pide direccion o GPS para domicilios. Desactivalo si prefieres coordinarla aparte</div>
                  </div>
                  <Toggle checked={settings.showLocationBox} onChange={v => setSetting('showLocationBox', v)} />
                </div>
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Notas del pedido</div>
                    <div className="cn-toggle-hint">Permite que el cliente agregue instrucciones especiales</div>
                  </div>
                  <Toggle checked={settings.allowNotes} onChange={v => setSetting('allowNotes', v)} />
                </div>
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Metodo de pago obligatorio</div>
                    <div className="cn-toggle-hint">El cliente debe seleccionar o escribir su forma de pago para confirmar</div>
                  </div>
                  <Toggle checked={settings.requirePaymentMethod} onChange={v => setSetting('requirePaymentMethod', v)} />
                </div>
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Comprobante de pago obligatorio</div>
                    <div className="cn-toggle-hint">El cliente debe subir una foto del comprobante antes de confirmar</div>
                  </div>
                  <Toggle checked={settings.requirePaymentProof} onChange={v => setSetting('requirePaymentProof', v)} />
                </div>
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Link del comprobante en WhatsApp</div>
                    <div className="cn-toggle-hint">Incluye el link de la foto del comprobante en el mensaje del pedido. Si lo apagas, el comprobante igual se guarda y lo ves en Caja y Pedidos</div>
                  </div>
                  <Toggle checked={settings.showProofLink} onChange={v => setSetting('showProofLink', v)} />
                </div>
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Checkout por pasos en el teléfono</div>
                    <div className="cn-toggle-hint">El cliente avanza paso a paso: pedido, entrega y ubicación, sus datos y por último el pago. Así paga ya con el envío sumado. En prueba: apaga esto para volver al checkout de una sola página</div>
                  </div>
                  <Toggle checked={settings.stepCheckout} onChange={v => setSetting('stepCheckout', v)} />
                </div>
              </div>
            </div>

            <div className="cn-section" data-sec="2">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" clipRule="evenodd" d="M5 10.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zm0 1a1.5 1.5 0 110 3 1.5 1.5 0 010-3zm10-1a2.5 2.5 0 100 5 2.5 2.5 0 000-5zm0 1a1.5 1.5 0 110 3 1.5 1.5 0 010-3z"/>
                    <path d="M5.5 10.5L8 7h1.5L10 5.5h2.5L13 7.5l1.5-1.5h2v2L14.5 10.5H5.5z"/>
                  </svg>
                </div>
                <div>
                  <div className="cn-section-title">Tipo de entrega</div>
                  <div className="cn-section-sub">Metodos de entrega que ofreces</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Domicilio</div>
                    <div className="cn-toggle-hint">El pedido se entrega en la direccion del cliente</div>
                  </div>
                  <Toggle
                    checked={settings.deliveryTypes.delivery}
                    onChange={v => setSettings(s => ({ ...s, deliveryTypes: { ...s.deliveryTypes, delivery: v } }))}
                  />
                </div>
                {settings.deliveryTypes.delivery && (
                  <div className="cn-toggle-row" style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #F1F5F9' }}>
                    <div className="cn-toggle-info">
                      <div className="cn-toggle-label">Link de ubicacion en WhatsApp</div>
                      <div className="cn-toggle-hint">Si el cliente comparte su GPS, incluye un link a Google Maps con su ubicacion en el mensaje del pedido</div>
                    </div>
                    <Toggle checked={settings.showLocationLink} onChange={v => setSetting('showLocationLink', v)} />
                  </div>
                )}
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Retiro en tienda</div>
                    <div className="cn-toggle-hint">El cliente viene a buscar su pedido</div>
                  </div>
                  <Toggle
                    checked={settings.deliveryTypes.pickup}
                    onChange={v => setSettings(s => ({ ...s, deliveryTypes: { ...s.deliveryTypes, pickup: v } }))}
                  />
                </div>
                {settings.deliveryTypes.pickup && (
                  <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #F1F5F9' }}>
                    <div className="cn-label" style={{ marginBottom: 10 }}>Ubicaciones de retiro</div>
                    <div className="cn-toggle-hint" style={{ marginBottom: 10 }}>Si agregas mas de una, el cliente elige en cual va a retirar su pedido</div>
                    {settings.pickupLocations.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                        {settings.pickupLocations.map(p => (
                          <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', background: '#F8FAFC', borderRadius: 10 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 13, fontWeight: 600, color: '#0F172A' }}>{p.name}</div>
                              {p.address && <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>{p.address}</div>}
                            </div>
                            <button
                              type="button"
                              onClick={() => removePickupLocation(p.id)}
                              style={{ width: 26, height: 26, borderRadius: '50%', border: 'none', background: '#FEE2E2', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                            >
                              <svg viewBox="0 0 20 20" fill="#EF4444" width="11" height="11">
                                <path fillRule="evenodd" d="M8.75 1A2.75 2.75 0 006 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 10.23 1.482l.149-.022.841 10.518A2.75 2.75 0 007.596 19h4.807a2.75 2.75 0 002.742-2.53l.841-10.519.149.023a.75.75 0 00.23-1.482A41.03 41.03 0 0014 4.193V3.75A2.75 2.75 0 0011.25 1h-2.5zM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4zM8.58 7.72a.75.75 0 00-1.5.06l.3 7.5a.75.75 0 101.5-.06l-.3-7.5zm4.34.06a.75.75 0 10-1.5-.06l-.3 7.5a.75.75 0 101.5.06l.3-7.5z" clipRule="evenodd" />
                              </svg>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        type="text"
                        placeholder="Nombre (ej: Sede Centro)"
                        value={newPickupName}
                        onChange={e => setNewPickupName(e.target.value)}
                        style={{ flex: 1, border: '1.5px solid #E2E8F0', borderRadius: 10, padding: '10px 12px', fontSize: 13 }}
                      />
                      <input
                        type="text"
                        placeholder="Direccion (opcional)"
                        value={newPickupAddress}
                        onChange={e => setNewPickupAddress(e.target.value)}
                        style={{ flex: 1, border: '1.5px solid #E2E8F0', borderRadius: 10, padding: '10px 12px', fontSize: 13 }}
                      />
                      <button
                        type="button"
                        onClick={addPickupLocation}
                        disabled={!newPickupName.trim()}
                        style={{
                          padding: '10px 16px', borderRadius: 10, border: 'none', cursor: newPickupName.trim() ? 'pointer' : 'not-allowed',
                          background: newPickupName.trim() ? '#0F172A' : '#E2E8F0', color: newPickupName.trim() ? 'white' : '#94A3B8',
                          fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap',
                        }}
                      >
                        Agregar
                      </button>
                    </div>
                  </div>
                )}
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Envio nacional</div>
                    <div className="cn-toggle-hint">El pedido se envia a otra ciudad o estado por encomienda</div>
                  </div>
                  <Toggle
                    checked={settings.deliveryTypes.national}
                    onChange={v => setSettings(s => ({ ...s, deliveryTypes: { ...s.deliveryTypes, national: v } }))}
                  />
                </div>
                {settings.deliveryTypes.national && (
                  <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #F1F5F9' }}>
                    <div className="cn-label" style={{ marginBottom: 10 }}>Agencias de envio</div>
                    {settings.shippingAgencies.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                        {settings.shippingAgencies.map(a => (
                          <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', background: '#F8FAFC', borderRadius: 10 }}>
                            {a.logoUrl
                              ? <div style={{ width: 32, height: 32, borderRadius: 8, background: 'white', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 3 }}>
                                  <img src={a.logoUrl} alt={a.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                                </div>
                              : <div style={{ width: 32, height: 32, borderRadius: 8, background: '#E2E8F0', flexShrink: 0 }} />}
                            <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: '#0F172A' }}>{a.name}</span>
                            <button
                              type="button"
                              onClick={() => removeAgency(a.id)}
                              style={{ width: 26, height: 26, borderRadius: '50%', border: 'none', background: '#FEE2E2', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                            >
                              <svg viewBox="0 0 20 20" fill="#EF4444" width="11" height="11">
                                <path fillRule="evenodd" d="M8.75 1A2.75 2.75 0 006 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 10.23 1.482l.149-.022.841 10.518A2.75 2.75 0 007.596 19h4.807a2.75 2.75 0 002.742-2.53l.841-10.519.149.023a.75.75 0 00.23-1.482A41.03 41.03 0 0014 4.193V3.75A2.75 2.75 0 0011.25 1h-2.5zM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4zM8.58 7.72a.75.75 0 00-1.5.06l.3 7.5a.75.75 0 101.5-.06l-.3-7.5zm4.34.06a.75.75 0 10-1.5-.06l-.3 7.5a.75.75 0 101.5.06l.3-7.5z" clipRule="evenodd" />
                              </svg>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div
                        onClick={() => agencyLogoRef.current?.click()}
                        style={{
                          width: 44, height: 44, borderRadius: 10, flexShrink: 0, cursor: 'pointer',
                          background: newAgencyLogo ? `white url(${newAgencyLogo}) center/contain no-repeat` : '#F1F5F9',
                          border: '1.5px dashed #CBD5E1',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontSize: 18, color: '#94A3B8', position: 'relative',
                        }}
                      >
                        {agencyUploading ? '...' : (!newAgencyLogo ? '+' : null)}
                      </div>
                      <input ref={agencyLogoRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleAgencyLogoUpload} />
                      <input
                        type="text"
                        placeholder="Nombre de la agencia (ej: Zoom, MRW)"
                        value={newAgencyName}
                        onChange={e => setNewAgencyName(e.target.value)}
                        className="cn-prefix-input"
                        style={{ flex: 1, border: '1.5px solid #E2E8F0', borderRadius: 10, padding: '10px 12px' }}
                      />
                      <button
                        type="button"
                        onClick={addAgency}
                        disabled={!newAgencyName.trim()}
                        style={{
                          padding: '10px 16px', borderRadius: 10, border: 'none', cursor: newAgencyName.trim() ? 'pointer' : 'not-allowed',
                          background: newAgencyName.trim() ? '#0F172A' : '#E2E8F0', color: newAgencyName.trim() ? 'white' : '#94A3B8',
                          fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap',
                        }}
                      >
                        Agregar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="cn-section" data-sec="3">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor">
                    <path d="M8.433 7.418c.155-.103.346-.196.567-.267v1.698a2.305 2.305 0 01-.567-.267C8.07 8.34 8 8.114 8 8c0-.114.07-.34.433-.582zM11 12.849v-1.698c.22.071.412.164.567.267.364.243.433.468.433.582 0 .114-.07.34-.433.582a2.305 2.305 0 01-.567.267z" />
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-13a1 1 0 10-2 0v.092a4.535 4.535 0 00-1.676.662C6.602 6.234 6 7.009 6 8c0 .99.602 1.765 1.324 2.246.48.32 1.054.545 1.676.662v1.941c-.391-.127-.68-.317-.843-.504a1 1 0 10-1.51 1.31c.562.649 1.413 1.076 2.353 1.253V15a1 1 0 102 0v-.092a4.535 4.535 0 001.676-.662C13.398 13.766 14 12.991 14 12c0-.99-.602-1.765-1.324-2.246A4.535 4.535 0 0011 9.092V7.151c.391.127.68.317.843.504a1 1 0 101.511-1.31c-.563-.649-1.413-1.076-2.354-1.253V5z" clipRule="evenodd" />
                  </svg>
                </div>
                <div>
                  <div className="cn-section-title">Reglas del pedido</div>
                  <div className="cn-section-sub">Minimo de compra y envio</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-field">
                  <div className="cn-label">Monto minimo de pedido (USD)</div>
                  <div className="cn-prefix-wrap">
                    <span className="cn-prefix">$</span>
                    <input className="cn-prefix-input" type="number" min="0" step="0.01"
                      value={settings.minOrder} onChange={e => setSetting('minOrder', e.target.value)}
                      placeholder="0.00 — sin minimo" />
                  </div>
                </div>
                <div className="cn-toggle-row" style={{ marginTop: 16 }}>
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Cobrar envio</div>
                    <div className="cn-toggle-hint">Agrega un costo fijo de delivery al pedido</div>
                  </div>
                  <Toggle checked={settings.deliveryEnabled} onChange={v => setSetting('deliveryEnabled', v)} />
                </div>
                {settings.deliveryEnabled && (
                  <div className="cn-field" style={{ marginTop: 12 }}>
                    <div className="cn-label">Costo de envio (USD)</div>
                    <div className="cn-prefix-wrap">
                      <span className="cn-prefix">$</span>
                      <input className="cn-prefix-input" type="number" min="0" step="0.01"
                        value={settings.deliveryFee} onChange={e => setSetting('deliveryFee', e.target.value)}
                        placeholder="2.00" />
                    </div>
                  </div>
                )}
                <div className="cn-toggle-row" style={{ marginTop: 16 }}>
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Mostrar conversion a Bs</div>
                    <div className="cn-toggle-hint">Agrega una linea con el total en bolivares (tasa BCV) debajo del total en el resumen del pedido</div>
                  </div>
                  <Toggle checked={settings.showBcvInSummary} onChange={v => setSetting('showBcvInSummary', v)} />
                </div>
                <div className="cn-toggle-row" style={{ marginTop: 16 }}>
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Mostrar el precio en Bs en cada producto</div>
                    <div className="cn-toggle-hint">Agrega una linea con el precio en bolivares debajo del precio de cada producto de la tienda, con la tasa de tu tienda (BCV o la tasa propia que pusiste en Configuracion)</div>
                  </div>
                  <Toggle checked={settings.showBsOnProducts} onChange={v => setSetting('showBsOnProducts', v)} />
                </div>
              </div>
            </div>

            <div className="cn-section" data-sec="4">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M2 4.75A.75.75 0 012.75 4h14.5a.75.75 0 010 1.5H2.75A.75.75 0 012 4.75zm0 5.25a.75.75 0 01.75-.75h14.5a.75.75 0 010 1.5H2.75A.75.75 0 012 10zm0 5.25a.75.75 0 01.75-.75h14.5a.75.75 0 010 1.5H2.75a.75.75 0 01-.75-.75z" clipRule="evenodd"/>
                  </svg>
                </div>
                <div>
                  <div className="cn-section-title">Numeracion de pedidos</div>
                  <div className="cn-section-sub">Titulo y numero del pedido en el mensaje de WhatsApp</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-field">
                  <div className="cn-label">Titulo del mensaje</div>
                  <input
                    type="text"
                    value={settings.orderTitle}
                    onChange={e => setSetting('orderTitle', e.target.value)}
                    placeholder="Comanda"
                    style={{ border: '1.5px solid #E2E8F0', borderRadius: 10, padding: '10px 12px', width: '100%' }}
                  />
                </div>
                <div className="cn-field" style={{ marginTop: 12 }}>
                  <div className="cn-label">Proximo numero de pedido</div>
                  <input
                    type="number" min="1"
                    value={orderNumberNext}
                    onChange={e => setOrderNumberNext(e.target.value)}
                    style={{ border: '1.5px solid #E2E8F0', borderRadius: 10, padding: '10px 12px', width: '100%' }}
                  />
                  <div className="cn-toggle-hint" style={{ marginTop: 6 }}>El siguiente pedido usara este numero, y va subiendo de uno en uno desde ahi</div>
                </div>
              </div>
            </div>

            <div className="cn-section" data-sec="5">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M10 2a8 8 0 105.29 14.006c.19-.17.281-.42.244-.669a.75.75 0 00-.652-.652 2.5 2.5 0 01-2.13-2.607 2.5 2.5 0 012.5-2.328h1.038a2.25 2.25 0 002.209-1.836A8.008 8.008 0 0010 2zM4.5 10a1.5 1.5 0 113 0 1.5 1.5 0 01-3 0zm2-4.5a1 1 0 102 0 1 1 0 00-2 0zm5 0a1 1 0 102 0 1 1 0 00-2 0zM13 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd"/>
                  </svg>
                </div>
                <div>
                  <div className="cn-section-title">Color de acentos</div>
                  <div className="cn-section-sub">Botones, metodo de pago seleccionado y demas, solo dentro del checkout</div>
                </div>
              </div>
              <div className="cn-section-body">
                <button
                  type="button"
                  className={`cn-pill-btn${!settings.accentColor ? ' selected' : ''}`}
                  onClick={() => setSetting('accentColor', '')}
                  style={{ marginBottom: 12 }}
                >
                  Igual que la tienda
                </button>
                <div className="cn-colors">
                  {ACCENT_PRESETS.map(c => (
                    <div
                      key={c}
                      className={`cn-color-swatch${settings.accentColor === c ? ' selected' : ''}`}
                      style={{ background: c }}
                      onClick={() => setSetting('accentColor', c)}
                    />
                  ))}
                  <label
                    className="cn-color-custom"
                    style={{ background: settings.accentColor && !ACCENT_PRESETS.includes(settings.accentColor) ? settings.accentColor : undefined }}
                  >
                    {!settings.accentColor || ACCENT_PRESETS.includes(settings.accentColor) ? '+' : null}
                    <input
                      type="color"
                      value={settings.accentColor || '#7C3AED'}
                      onChange={e => setSetting('accentColor', e.target.value)}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="cn-section" data-sec="6">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                  </svg>
                </div>
                <div>
                  <div className="cn-section-title">Boton de WhatsApp</div>
                  <div className="cn-section-sub">Boton flotante en tu tienda para que los clientes te contacten</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Mostrar boton flotante</div>
                    <div className="cn-toggle-hint">Aparece en la esquina inferior derecha con el mensaje &quot;Tienes alguna duda?&quot;</div>
                  </div>
                  <Toggle checked={settings.whatsappFloating} onChange={v => setSetting('whatsappFloating', v)} />
                </div>
                {settings.whatsappFloating && !storeWhatsapp && (
                  <div style={{ marginTop: 12, padding: '10px 14px', background: '#FEF9C3', border: '1px solid #FDE047', borderRadius: 10, fontSize: 13, color: '#713F12' }}>
                    Debes configurar tu numero de WhatsApp en la seccion de perfil de la tienda para que el boton funcione.
                  </div>
                )}
                {settings.whatsappFloating && storeWhatsapp && (
                  <div style={{ marginTop: 12, padding: '10px 14px', background: '#F0FDF4', border: '1px solid #86EFAC', borderRadius: 10, fontSize: 13, color: '#166534' }}>
                    El boton enlazara a: wa.me/{storeWhatsapp.replace(/\D/g, '')}
                  </div>
                )}
              </div>
            </div>

            <div className="cn-section" data-sec="7">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 00-3.6 10.8c.4.3.6.8.6 1.3V16h6v-.9c0-.5.2-1 .6-1.3A6 6 0 0012 3z" />
                  </svg>
                </div>
                <div>
                  <div className="cn-section-title">Sugerencias</div>
                  <div className="cn-section-sub">Ofrece algo más al pagar, por ejemplo bebidas o postres</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Mostrar sugerencias en el checkout</div>
                    <div className="cn-toggle-hint">Debajo del pedido salen productos de las categorías que elijas, con un botón para agregarlos. En la tienda, el kiosko y la vista previa.</div>
                  </div>
                  <Toggle checked={settings.suggestions.enabled} onChange={v => setSetting('suggestions', { ...settings.suggestions, enabled: v })} />
                </div>
                {settings.suggestions.enabled && (
                  <>
                    <div className="cn-field" style={{ marginTop: 14 }}>
                      <div className="cn-label">Título</div>
                      <input className="cn-input" value={settings.suggestions.title} maxLength={40}
                        onChange={e => setSetting('suggestions', { ...settings.suggestions, title: e.target.value })}
                        placeholder="¿Te provoca algo más?" />
                    </div>
                    <div className="cn-label">Categorías que se sugieren</div>
                    {suggestCats.length === 0 ? (
                      <div className="cn-toggle-hint">Aún no tienes categorías. Créalas en Productos → Categorías.</div>
                    ) : (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {suggestCats.map(c => {
                          const on = settings.suggestions.categoryIds.includes(c.id)
                          return (
                            <button key={c.id} type="button" className={`cn-pill-btn${on ? ' selected' : ''}`}
                              onClick={() => setSetting('suggestions', {
                                ...settings.suggestions,
                                categoryIds: on ? settings.suggestions.categoryIds.filter(x => x !== c.id) : [...settings.suggestions.categoryIds, c.id],
                              })}>
                              {c.name}
                            </button>
                          )
                        })}
                      </div>
                    )}
                    {settings.suggestions.categoryIds.length === 0 && suggestCats.length > 0 && (
                      <div className="cn-toggle-hint" style={{ marginTop: 8, color: '#B45309' }}>Elige al menos una categoría para que salgan sugerencias.</div>
                    )}
                  </>
                )}
              </div>
            </div>

            {settingsError && <div className="cn-error">{settingsError}</div>}
            {success && <div className="cn-success">Configuracion de checkout guardada.</div>}
            <div className="cn-actions">
              <button type="submit" className="cn-save-btn" disabled={saving}>
                {saving ? 'Guardando...' : 'Guardar checkout'}
              </button>
            </div>
          </form>
        </div>

        {/* ── Live preview ── */}
        <div className="cn-checkout-preview-col" style={{ position: 'sticky', top: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.07em' }}>Vista previa</div>
            <button
              type="button"
              onClick={() => setPreviewKey(k => k + 1)}
              title="Actualizar vista previa"
              style={{ border: 'none', background: 'transparent', color: '#94A3B8', cursor: 'pointer', padding: 2, display: 'flex' }}
            >
              <svg viewBox="0 0 20 20" fill="currentColor" width="13" height="13">
                <path fillRule="evenodd" d="M15.312 11.424a5.5 5.5 0 01-9.201 2.466l-.312-.311h2.433a.75.75 0 000-1.5H3.989a.75.75 0 00-.75.75v4.242a.75.75 0 001.5 0v-2.43l.31.31a7 7 0 0011.712-3.138.75.75 0 00-1.449-.39zm1.23-3.723a.75.75 0 00.219-.53V2.929a.75.75 0 00-1.5 0V5.36l-.31-.31A7 7 0 002.239 8.188a.75.75 0 101.448.389A5.5 5.5 0 0112.89 6.11l.311.31h-2.432a.75.75 0 000 1.5h4.243a.75.75 0 00.53-.219z" clipRule="evenodd" />
              </svg>
            </button>
          </div>
          {phoneLayout ? (
            <div className="cn-co-stage" style={{ width: 410 * pvScale, height: 864 * pvScale }}>
              <CheckoutPreview storeSlug={storeSlug} previewKey={previewKey}
                frameStyle={{ position: 'absolute', top: 0, left: 0, width: 390, transform: `scale(${pvScale})`, transformOrigin: '0 0', maxWidth: 'none' }} />
            </div>
          ) : (
            <CheckoutPreview storeSlug={storeSlug} previewKey={previewKey} />
          )}
        </div>

        <UnsavedNotice dirty={hasUnsaved} justSaved={justSaved} saving={saving || savingPagos} onSave={saveAll} onDiscard={discardChanges} />

        {/* Phone: the picked section's header (‹ › between sections) and the icon bar */}
        {phoneLayout && mSec !== null && (
          <div className="cn-co-sheet-head">
            <button type="button" onClick={() => setMSec(Math.max(0, mSec - 1))} disabled={mSec === 0} aria-label="Anterior">‹</button>
            <span>{CO_SECTIONS[mSec].label}<small>{mSec + 1}/{CO_SECTIONS.length}</small></span>
            <button type="button" onClick={() => setMSec(Math.min(CO_SECTIONS.length - 1, mSec + 1))} disabled={mSec === CO_SECTIONS.length - 1} aria-label="Siguiente">›</button>
            <button type="button" className="cn-co-close" onClick={() => setMSec(null)} aria-label="Cerrar">✕</button>
          </div>
        )}
        {phoneLayout && (
          <nav className="cn-co-bar">
            {CO_SECTIONS.map((sec, i) => (
              <button key={sec.label} type="button" title={sec.label}
                className={`cn-co-bar-btn${mSec === i ? ' on' : ''}`}
                onClick={() => setMSec(mSec === i ? null : i)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{sec.icon}</svg>
              </button>
            ))}
            <button type="button" title="Actualizar vista previa" className="cn-co-bar-btn" onClick={() => setPreviewKey(k => k + 1)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11a8 8 0 10-2.3 5.7M20 5v6h-6" /></svg>
            </button>
            <Link href="/dashboard" title="Salir" className="cn-co-bar-btn cn-co-exit">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
            </Link>
          </nav>
        )}

      </div>
    </div>
  )
}
