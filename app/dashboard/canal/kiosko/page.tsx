'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { designSupabase as supabase, useDraftPreviewParam } from '../../../lib/designDraft'
import DesignScheduleBar from '../DesignScheduleBar'
import { useDashboardStore } from '../../../lib/DashboardStoreProvider'
import UnsavedNotice, { stableJson } from '../UnsavedNotice'
import { shrinkImage, hasTransparency } from '../../../lib/shrinkImage'
import '../canal.css'

// Kiosk mode: tablets see the store as a full-screen ordering layout (big
// product tiles, every category as a big picture button along the bottom),
// after the welcome page. Saved in template_config.kiosk; the preview is the
// real store (?kiosko=1), fed the unsaved settings by postMessage.

// floatingImages: category ids whose own picture has a see-through background
// (a PNG cut-out) — shown floating, with no box behind it
// catSize: size of the category buttons' pictures, in % of the normal size
// slideCategories: category ids whose products slide sideways, photos whole
type CategoryTheme = { categoryId: string; pageBg?: string; cardBg?: string; accentColor?: string; textColor?: string; priceColor?: string }
type ThemeKey = Exclude<keyof CategoryTheme, 'categoryId'>
type KioskConfig = { enabled: boolean; categoryImages: Record<string, string>; floatingImages: Record<string, boolean>; catSize: number; slideCategories: Record<string, boolean>; categoryTheme: CategoryTheme | null; tintPng: boolean }
const CAT_SIZE: [number, number] = [60, 170]
type Category = { id: string; name: string }

const DEFAULTS: KioskConfig = { enabled: false, categoryImages: {}, floatingImages: {}, catSize: 100, slideCategories: {}, categoryTheme: null, tintPng: false }

// the colors a category shows when it has none of its own: the store's
const THEME_FIELDS: { key: ThemeKey; label: string; hint: string; baseKey: string; fallback: string }[] = [
  { key: 'pageBg', label: 'Fondo', hint: 'El fondo de la pantalla', baseKey: 'pageBg', fallback: '#F5F5F4' },
  { key: 'cardBg', label: 'Tarjetas y encabezado', hint: 'Las tarjetas de los productos, el encabezado y la barra de abajo', baseKey: 'cardBg', fallback: '#FFFFFF' },
  { key: 'accentColor', label: 'Acento', hint: 'Botones, cantidades y detalles', baseKey: 'accentColor', fallback: '#7C3AED' },
  { key: 'textColor', label: 'Letra', hint: 'Nombres, descripciones y título', baseKey: 'textColor', fallback: '#0F172A' },
  { key: 'priceColor', label: 'Precio', hint: 'El precio de cada producto', baseKey: 'priceColor', fallback: '' },
]
const HEX6 = /^#[0-9a-f]{6}$/i

// iPad Air, the most common kiosk tablet
const DEVICES = {
  portrait:  { w: 820,  h: 1180, label: 'Tablet vertical' },
  landscape: { w: 1180, h: 820,  label: 'Tablet horizontal' },
} as const
type Orientation = keyof typeof DEVICES

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="cn-toggle">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="cn-toggle-track" />
    </label>
  )
}

export default function KioskPage() {
  const { storeId } = useDashboardStore()
  const draftParam = useDraftPreviewParam(storeId)
  const [slug, setSlug] = useState('')
  const [baseConfig, setBaseConfig] = useState<Record<string, unknown>>({})
  const [config, setConfig] = useState<KioskConfig>(DEFAULTS)
  const [savedConfig, setSavedConfig] = useState<KioskConfig | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [productPhoto, setProductPhoto] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [error, setError] = useState('')
  const [uploadingId, setUploadingId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [orientation, setOrientation] = useState<Orientation>('portrait')
  const [reloadKey, setReloadKey] = useState(0)
  const hasUnsaved = !!savedConfig && stableJson(config) !== stableJson(savedConfig)

  const iframeRef = useRef<HTMLIFrameElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const pickingFor = useRef<string | null>(null)

  // Preview size: the tablet scaled down to fit the column (and the screen)
  const colRef = useRef<HTMLDivElement>(null)
  const [colW, setColW] = useState(0)
  const [vh, setVh] = useState(800)
  useEffect(() => {
    const el = colRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setColW(el.clientWidth))
    ro.observe(el)
    const onResize = () => setVh(window.innerHeight)
    onResize()
    window.addEventListener('resize', onResize)
    return () => { ro.disconnect(); window.removeEventListener('resize', onResize) }
  }, [])
  const dev = DEVICES[orientation]
  const fit = colW > 0 ? Math.min(1, (colW - 24) / (dev.w + 24), Math.max(320, vh - 230) / (dev.h + 24)) : 0.4

  useEffect(() => {
    if (!storeId) return
    supabase.from('stores').select('slug, template_config').eq('id', storeId).maybeSingle()
      .then(({ data }) => {
        if (!data) return
        setSlug(data.slug ?? '')
        const cfg = (data.template_config ?? {}) as Record<string, unknown>
        setBaseConfig(cfg)
        const k = (cfg.kiosk ?? {}) as Partial<KioskConfig>
        const loaded = {
          enabled: !!k.enabled, categoryImages: { ...(k.categoryImages ?? {}) }, floatingImages: { ...(k.floatingImages ?? {}) },
          slideCategories: { ...(k.slideCategories ?? {}) },
          categoryTheme: k.categoryTheme?.categoryId ? { ...k.categoryTheme } : null,
          tintPng: !!k.tintPng,
          catSize: typeof k.catSize === 'number' ? Math.min(CAT_SIZE[1], Math.max(CAT_SIZE[0], k.catSize)) : 100,
        }
        setConfig(loaded)
        setSavedConfig(loaded)
        const hidden = new Set((cfg.hiddenCategoryIds as string[] | undefined) ?? [])
        supabase.from('categories').select('id, name').eq('store_id', storeId).order('position', { ascending: true })
          .then(({ data: cats }) => setCategories((cats ?? []).filter(c => !hidden.has(c.id))))
      })
    supabase.from('products').select('category_id, image_url').eq('store_id', storeId)
      .then(({ data }) => {
        const first: Record<string, string> = {}
        for (const p of data ?? []) {
          const url = p.image_url as string | null
          if (p.category_id && url && !/\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url) && !first[p.category_id]) first[p.category_id] = url
        }
        setProductPhoto(first)
      })
  }, [storeId])

  // The preview always shows the kiosk (even before it's turned on), with
  // the settings as they are right now
  const sendDraft = useCallback(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'lyte-kiosk-draft', kiosk: { ...config, enabled: true } }, window.location.origin)
  }, [config])
  useEffect(() => { sendDraft() }, [sendDraft])
  // the preview opens the category whose colors are being edited
  const themeCatId = config.categoryTheme?.categoryId
  const sendCat = useCallback(() => {
    if (!themeCatId) return
    iframeRef.current?.contentWindow?.postMessage({ type: 'lyte-kiosk-cat', categoryId: themeCatId }, window.location.origin)
  }, [themeCatId])
  useEffect(() => { sendCat() }, [sendCat])
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.data?.type === 'lyte-kiosk-ready') { sendDraft(); sendCat() }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [sendDraft, sendCat])

  async function save() {
    if (!storeId) return
    setError(''); setSaving(true)
    const template_config = { ...baseConfig, kiosk: config }
    const { error: err } = await supabase.from('stores').update({ template_config }).eq('id', storeId)
    if (err) setError(err.message)
    else {
      setBaseConfig(template_config)
      setSavedConfig(config)
      setJustSaved(true); setTimeout(() => setJustSaved(false), 2000)
    }
    setSaving(false)
  }

  function pickImage(catId: string) {
    pickingFor.current = catId
    fileRef.current?.click()
  }
  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    const catId = pickingFor.current
    e.target.value = ''
    if (!file || !catId || !storeId) return
    setError(''); setUploadingId(catId)
    try {
      const floating = await hasTransparency(file)
      const small = await shrinkImage(file)
      const ext = (small.name.split('.').pop() || 'jpg').toLowerCase()
      const path = `kiosk/${storeId}-${catId.slice(0, 8)}-${Date.now()}.${ext}`
      const { error: upErr } = await supabase.storage.from('store-assets')
        .upload(path, small, { upsert: true, contentType: small.type || 'image/jpeg', cacheControl: '31536000' })
      if (upErr) throw upErr
      const url = supabase.storage.from('store-assets').getPublicUrl(path).data.publicUrl
      setConfig(c => ({ ...c, categoryImages: { ...c.categoryImages, [catId]: url }, floatingImages: { ...c.floatingImages, [catId]: floating } }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo subir la imagen')
    }
    setUploadingId(null)
  }
  function removeImage(catId: string) {
    setConfig(c => {
      const next = { ...c.categoryImages }
      delete next[catId]
      const float = { ...c.floatingImages }
      delete float[catId]
      return { ...c, categoryImages: next, floatingImages: float }
    })
  }

  const kioskLink = slug ? `lyte-app.com/${slug}?kiosko=1` : ''

  const theme = config.categoryTheme
  function setTheme(key: ThemeKey, value: string) {
    setConfig(c => c.categoryTheme ? { ...c, categoryTheme: { ...c.categoryTheme, [key]: value || undefined } } : c)
  }
  // what the picker shows: its own color, or the store's
  function themeColor(key: ThemeKey, baseKey: string, fallback: string): string {
    const own = theme?.[key]
    if (own && HEX6.test(own)) return own
    const base = baseConfig[baseKey]
    if (typeof base === 'string' && HEX6.test(base)) return base
    if (key === 'priceColor') return themeColor('accentColor', 'accentColor', '#7C3AED')
    return fallback
  }

  return (
    <div className="cn-page" style={{ maxWidth: 'none' }}>
      <div className="cn-header">
        <div className="cn-title">Modo kiosko</div>
        <div className="cn-desc">Un diseño de pantalla completa para tablets: las categorías en grande abajo y los productos en tarjetas grandes. Tu página de inicio sigue saliendo primero.</div>
      </div>

      <div className="cn-kiosk-split">
        <div className="cn-kiosk-preview-col" ref={colRef} data-tour="kiosk-preview">
          <div className="cn-kiosk-devices" role="group" aria-label="Orientación de la tablet">
            {(Object.keys(DEVICES) as Orientation[]).map(o => (
              <button key={o} type="button" className={`cn-pill-btn${orientation === o ? ' selected' : ''}`} onClick={() => setOrientation(o)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16" aria-hidden="true">
                  {o === 'portrait' ? <rect x="5" y="2" width="14" height="20" rx="2" /> : <rect x="2" y="5" width="20" height="14" rx="2" />}
                </svg>
                {DEVICES[o].label}
              </button>
            ))}
            <DesignScheduleBar storeId={storeId} variant="inline" />
          </div>
          <div className="cn-kiosk-stage" style={{ width: (dev.w + 24) * fit, height: (dev.h + 24) * fit }}>
            <div className="cn-kiosk-tablet" style={{ width: dev.w + 24, height: dev.h + 24, transform: `scale(${fit})` }}>
              {slug && (
                <iframe
                  key={reloadKey}
                  ref={iframeRef}
                  src={`/${slug}?preview=1&kiosko=1&_r=${reloadKey}${draftParam}`}
                  title="Vista previa del modo kiosko"
                  style={{ width: dev.w, height: dev.h }}
                  onLoad={() => { sendDraft(); sendCat() }}
                />
              )}
            </div>
          </div>
          <button type="button" className="cn-kiosk-reload" onClick={() => setReloadKey(k => k + 1)}>Recargar vista previa</button>
        </div>

        <div className="cn-kiosk-panel">
          <div className="cn-section" data-tour="kiosk-toggle">
            <div className="cn-section-body">
              <div className="cn-toggle-row">
                <div className="cn-toggle-info">
                  <div className="cn-toggle-label">Activar modo kiosko</div>
                  <div className="cn-toggle-hint">Las tablets verán tu tienda con este diseño. En teléfonos y computadoras se sigue viendo igual que siempre.</div>
                </div>
                <Toggle checked={config.enabled} onChange={v => setConfig(c => ({ ...c, enabled: v }))} />
              </div>
              {kioskLink && (
                <div style={{ marginTop: 16 }}>
                  <div className="cn-label">Enlace para cualquier pantalla táctil</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <div className="cn-kiosk-link">{kioskLink}</div>
                    <button type="button" className="cn-pill-btn" onClick={() => {
                      navigator.clipboard.writeText(`https://${kioskLink}`).catch(() => {})
                      setCopied(true); setTimeout(() => setCopied(false), 1500)
                    }}>{copied ? 'Copiado' : 'Copiar'}</button>
                  </div>
                  <div className="cn-toggle-hint" style={{ marginTop: 6 }}>Ábrelo en tu kiosko si no es una tablet, por ejemplo una pantalla táctil grande. Funciona con el modo kiosko activado.</div>
                </div>
              )}
            </div>
          </div>

          {categories.length > 0 && (
            <div className="cn-section" data-tour="kiosk-theme">
              <div className="cn-section-head">
                <div>
                  <div className="cn-section-title">Colores de una categoría</div>
                  <div className="cn-section-sub">Dale a una sola categoría su propio look: cuando el cliente la abre, la pantalla cambia de colores. Lo que no cambies se queda como en el resto de la tienda.</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-label">Categoría</div>
                <select
                  className="cn-select"
                  value={theme?.categoryId ?? ''}
                  onChange={e => {
                    const id = e.target.value
                    setConfig(c => ({ ...c, categoryTheme: id ? { ...(c.categoryTheme ?? {}), categoryId: id } : null }))
                  }}
                  aria-label="Categoría con colores propios"
                >
                  <option value="">Ninguna (todas iguales)</option>
                  {categories.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                </select>
                {theme && (
                  <div style={{ marginTop: 12 }}>
                    {THEME_FIELDS.map(f => {
                      const own = theme[f.key]
                      const shown = themeColor(f.key, f.baseKey, f.fallback)
                      return (
                        <div key={f.key} className="cn-kiosk-color-row">
                          <div className="cn-kiosk-color-name">
                            {f.label}
                            <div className="cn-toggle-hint">{own ? f.hint : `${f.hint} · como la tienda`}</div>
                          </div>
                          <label className="cn-color-custom" style={{ background: shown }} aria-label={`Color de ${f.label}`}>
                            <input type="color" value={shown} onChange={e => setTheme(f.key, e.target.value)} />
                          </label>
                          <button type="button" className="cn-pill-btn" disabled={!own} onClick={() => setTheme(f.key, '')}>Quitar</button>
                        </div>
                      )
                    })}
                    <div className="cn-toggle-row" style={{ marginTop: 10 }}>
                      <div className="cn-toggle-info">
                        <div className="cn-toggle-label">Pintar los símbolos PNG con el acento</div>
                        <div className="cn-toggle-hint">Mientras esta categoría está abierta, todas las imágenes PNG sin fondo de las categorías se pintan de un solo color, su acento{theme.accentColor ? '' : ' (por ahora el de la tienda)'}. En las otras categorías se ven como las subiste. Va bien con símbolos de un solo color; las fotos no se tocan.</div>
                      </div>
                      <Toggle checked={config.tintPng} onChange={v => setConfig(c => ({ ...c, tintPng: v }))} />
                    </div>
                    <div className="cn-toggle-hint" style={{ marginTop: 8 }}>
                      La vista previa abre esa categoría y se actualiza mientras cambias los colores. Si cambias el fondo, revisa también la letra y las tarjetas para que se lean.
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="cn-section" data-tour="kiosk-cats">
            <div className="cn-section-head">
              <div>
                <div className="cn-section-title">Imágenes de las categorías</div>
                <div className="cn-section-sub">Salen en los botones grandes de abajo. Si subes un PNG sin fondo, sale flotando, sin el cuadro detrás. Si no subes una, usamos la foto de un producto de esa categoría.</div>
              </div>
            </div>
            <div className="cn-section-body">
              <div className="cn-label">Tamaño de los símbolos</div>
              <div className="cn-size-row" style={{ marginBottom: 18 }}>
                <span>A</span>
                <input type="range" min={CAT_SIZE[0]} max={CAT_SIZE[1]} step={5}
                  value={config.catSize} onChange={e => setConfig(c => ({ ...c, catSize: Number(e.target.value) }))}
                  aria-label="Tamaño de los símbolos de las categorías" />
                <span style={{ fontSize: 18 }}>A</span>
                <button type="button" className="cn-pill-btn" disabled={config.catSize === 100}
                  onClick={() => setConfig(c => ({ ...c, catSize: 100 }))} style={{ marginLeft: 6, minWidth: 64 }}>
                  {config.catSize === 100 ? 'Normal' : `${config.catSize}%`}
                </button>
              </div>
              {categories.length === 0 ? (
                <div className="cn-toggle-hint">Aún no tienes categorías. Créalas en Productos → Categorías.</div>
              ) : (
                <div className="cn-kiosk-cats">
                  {categories.map(cat => {
                    const own = config.categoryImages[cat.id]
                    const shown = own || productPhoto[cat.id]
                    const floating = !!own && (config.floatingImages[cat.id] ?? /\.png(\?|#|$)/i.test(own))
                    return (
                      <div key={cat.id} className="cn-kiosk-cat">
                        <div className={`cn-kiosk-cat-thumb${floating ? ' float' : ''}`}>
                          {shown
                            ? <img src={shown} alt="" style={own ? undefined : { opacity: 0.55 }} />
                            : <span>{cat.name.trim().charAt(0).toUpperCase()}</span>}
                        </div>
                        <div className="cn-kiosk-cat-info">
                          <div className="cn-kiosk-cat-name">{cat.name}</div>
                          <div className="cn-toggle-hint">{own ? (floating ? 'Imagen sin fondo · flotando' : 'Imagen propia') : shown ? 'Foto de un producto' : 'Sin imagen'}</div>
                        </div>
                        <button type="button" className="cn-pill-btn" disabled={uploadingId === cat.id} onClick={() => pickImage(cat.id)}>
                          {uploadingId === cat.id ? 'Subiendo…' : own ? 'Cambiar' : 'Subir'}
                        </button>
                        {own && (
                          <button type="button" className="cn-kiosk-remove" onClick={() => removeImage(cat.id)} aria-label={`Quitar la imagen de ${cat.name}`}>
                            <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16"><path fillRule="evenodd" d="M4.3 4.3a1 1 0 011.4 0L10 8.6l4.3-4.3a1 1 0 111.4 1.4L11.4 10l4.3 4.3a1 1 0 01-1.4 1.4L10 11.4l-4.3 4.3a1 1 0 01-1.4-1.4L8.6 10 4.3 5.7a1 1 0 010-1.4z" clipRule="evenodd" /></svg>
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFile} />
            </div>
          </div>

          {categories.length > 0 && (
            <div className="cn-section" data-tour="kiosk-slide">
              <div className="cn-section-head">
                <div>
                  <div className="cn-section-title">Productos que se deslizan</div>
                  <div className="cn-section-sub">Actívalo en las categorías donde quieras ver las fotos completas, sin recortar. Los productos salen un poco más grandes y se deslizan de lado.</div>
                </div>
              </div>
              <div className="cn-section-body">
                {categories.map(cat => (
                  <div key={cat.id} className="cn-toggle-row">
                    <div className="cn-toggle-info">
                      <div className="cn-toggle-label">{cat.name}</div>
                    </div>
                    <Toggle
                      checked={!!config.slideCategories[cat.id]}
                      onChange={v => setConfig(c => {
                        const next = { ...c.slideCategories }
                        if (v) next[cat.id] = true
                        else delete next[cat.id]
                        return { ...c, slideCategories: next }
                      })}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && <div className="cn-kiosk-error">{error}</div>}
          <button type="button" className="cn-save-btn" disabled={saving || !hasUnsaved} style={{ width: '100%' }} onClick={save}>
            {saving ? 'Guardando…' : 'Guardar cambios'}
          </button>
        </div>
      </div>

      <UnsavedNotice className="cn-kiosk-unsaved" dirty={hasUnsaved} justSaved={justSaved} saving={saving}
        onSave={save} onDiscard={() => { if (savedConfig) setConfig(savedConfig); setError('') }} />
    </div>
  )
}
