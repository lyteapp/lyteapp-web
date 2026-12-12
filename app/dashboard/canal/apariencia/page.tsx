'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { designSupabase as supabase } from '../../../lib/designDraft'
import DesignScheduleBar from '../DesignScheduleBar'
import { useDashboardStore } from '../../../lib/DashboardStoreProvider'
import UnsavedNotice, { stableJson } from '../UnsavedNotice'
import { queueStep, queueBackground, QUEUE_BG_DEFAULT } from '../../../lib/queueSteps'
import { shrinkImage } from '../../../lib/shrinkImage'
import { trackText, TRACK_STATUS_ORDER, TRACK_STATUS_NAMES, TRACK_TEXT_DEFAULTS, type TrackStatus, type TrackTextField, type TrackTexts } from '../../../lib/trackingTexts'
import '../canal.css'

type Category = { id: string; name: string }

const TR_ACCENT_PRESETS = ['#7C3AED', '#2563EB', '#DC2626', '#D97706', '#059669', '#DB2777', '#0F172A', '#64748B']

const MAP_STYLE_PRESETS = [
  { id: 'mapbox://styles/mapbox/standard',              label: 'Estandar', bg: '#E4EAF1', road1: '#ffffff', road2: '#FFEBC2', building: '#F1ECE0', terrain: '#D9E8C8', dark: false },
  { id: 'mapbox://styles/mapbox/dark-v11',              label: 'Oscuro',   bg: '#1A1A2E', road1: '#3D3D5C', road2: '#2A2A42', building: '#252540', terrain: '#1E2E1E', dark: true  },
  { id: 'mapbox://styles/mapbox/light-v11',             label: 'Minimal',  bg: '#F8F8F5', road1: '#FEFEFE', road2: '#F0F0E8', building: '#E8E8E2', terrain: '#E4EFD8', dark: false },
  { id: 'mapbox://styles/mapbox/satellite-streets-v12', label: 'Satelite', bg: '#2C4A30', road1: '#C8D8B8', road2: '#8A9880', building: '#3A5A3C', terrain: '#223A24', dark: true  },
  { id: 'mapbox://styles/mapbox/navigation-night-v1',   label: 'Nocturno', bg: '#0F1923', road1: '#1F3347', road2: '#172840', building: '#162136', terrain: '#0A1A0C', dark: true  },
]
const TR_BG_PRESETS = [
  { color: '#F1EFE9', label: 'Cálido'  },
  { color: '#FFFFFF', label: 'Blanco'  },
  { color: '#F8FAFC', label: 'Gris'    },
  { color: '#FFF7ED', label: 'Naranja' },
  { color: '#F0FDF4', label: 'Menta'   },
]
// Map mode's status half-sheet
const TR_SHEET_PRESETS = [
  { color: '#F5F3EF', label: 'Cálido' },
  { color: '#FFFFFF', label: 'Blanco' },
  { color: '#F8FAFC', label: 'Gris' },
  { color: '#FFF7ED', label: 'Naranja' },
  { color: '#F0FDF4', label: 'Menta' },
  { color: '#1E293B', label: 'Pizarra' },
  { color: '#0F172A', label: 'Noche' },
]
function isDarkHex(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return false
  const n = parseInt(m[1], 16)
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 < 0.55
}
const TR_FONTS = [
  { id: 'system',           name: 'Sistema'  },
  { id: 'Inter',            name: 'Inter'    },
  { id: 'Roboto',           name: 'Roboto'   },
  { id: 'Poppins',          name: 'Poppins'  },
  { id: 'Montserrat',       name: 'Monts.'   },
  { id: 'Lato',             name: 'Lato'     },
  { id: 'DM Sans',          name: 'DM Sans'  },
  { id: 'Nunito',           name: 'Nunito'   },
  { id: 'Raleway',          name: 'Raleway'  },
  { id: 'Oswald',           name: 'Oswald'   },
  { id: 'Playfair Display', name: 'Playfair' },
  { id: 'Ubuntu',           name: 'Ubuntu'   },
]
const TR_SIZES = [
  { id: 'sm', name: 'Pequeña' },
  { id: 'md', name: 'Normal'  },
  { id: 'lg', name: 'Grande'  },
]

interface QueueBoardConfig {
  enabled: boolean
  /** Screen background: a color, or a photo on top of it */
  bgColor: string
  bgImage: string | null
  title: string
  subtitle: string
  preparingLabel: string
  readyLabel: string
  customerDisplay: 'firstName' | 'fullName' | 'code'
  showLogo: boolean
  /** Say each locker announcement out loud */
  voice: boolean
}

const DEFAULT_QUEUE_BOARD: QueueBoardConfig = {
  enabled: false,
  bgColor: QUEUE_BG_DEFAULT,
  bgImage: null,
  title: 'Estado de pedidos',
  subtitle: 'Actualizado en tiempo real',
  preparingLabel: 'En preparación',
  readyLabel: 'Listo',
  customerDisplay: 'firstName',
  showLogo: true,
  voice: true,
}

interface TrackingConfig {
  mode: 'status' | 'location'
  /** "Cola pública" was the option left picked in the style switch. Only the
   *  editor reads it: customers' tracking page always follows `mode`. */
  editorTab?: 'queue'
  accentColor: string
  bgColor: string
  /** Map mode: background of the status half-sheet ('' = default) */
  sheetBg?: string
  /** The store's own wording per status (lib/trackingTexts) */
  texts?: TrackTexts
  fontFamily: string
  fontSize: string
  mapStyle: string
  statusConnectorSize:   'sm' | 'md' | 'lg'
  locationConnectorSize: 'sm' | 'md' | 'lg'
  dotColor:              string
  statusDotSize:         'sm' | 'md' | 'lg'
  locationDotSize:       'sm' | 'md' | 'lg'
  queueBoard: QueueBoardConfig
}

const DEFAULT_TR_CONFIG: TrackingConfig = {
  mode: 'status',
  accentColor: '#7C3AED',
  bgColor: '#F1EFE9',
  fontFamily: 'system',
  fontSize: 'md',
  mapStyle: 'mapbox://styles/mapbox/standard',
  statusConnectorSize:   'sm',
  locationConnectorSize: 'sm',
  dotColor:              '#10B981',
  statusDotSize:         'md',
  locationDotSize:       'md',
  queueBoard: DEFAULT_QUEUE_BOARD,
}

const CONN_OPTS = [
  { id: 'sm' as const, label: 'Fina',   px: 2 },
  { id: 'md' as const, label: 'Normal', px: 4 },
  { id: 'lg' as const, label: 'Gruesa', px: 7 },
]

const DOT_OPTS = [
  { id: 'sm' as const, label: 'Peq.',  statusPreviewPx: 14, locPreviewPx: 5  },
  { id: 'md' as const, label: 'Med.',  statusPreviewPx: 20, locPreviewPx: 7  },
  { id: 'lg' as const, label: 'Gran.', statusPreviewPx: 26, locPreviewPx: 10 },
]

const DOT_COLOR_PRESETS = ['#10B981', '#7C3AED', '#2563EB', '#F59E0B', '#EF4444', '#0F172A']


const FONT_STACKS: Record<string, string> = {
  system:           'system-ui, -apple-system, sans-serif',
  Inter:            "'Inter', system-ui, sans-serif",
  Roboto:           "'Roboto', system-ui, sans-serif",
  Poppins:          "'Poppins', system-ui, sans-serif",
  Montserrat:       "'Montserrat', system-ui, sans-serif",
  Lato:             "'Lato', system-ui, sans-serif",
  'DM Sans':        "'DM Sans', system-ui, sans-serif",
  Nunito:           "'Nunito', system-ui, sans-serif",
  Raleway:          "'Raleway', system-ui, sans-serif",
  Oswald:           "'Oswald', system-ui, sans-serif",
  'Playfair Display':"'Playfair Display', Georgia, serif",
  Ubuntu:           "'Ubuntu', system-ui, sans-serif",
}
const GOOGLE_FONT_URLS: Record<string, string> = {
  Inter:            'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap',
  Roboto:           'https://fonts.googleapis.com/css2?family=Roboto:wght@400;700&display=swap',
  Poppins:          'https://fonts.googleapis.com/css2?family=Poppins:wght@400;600;700;800&display=swap',
  Montserrat:       'https://fonts.googleapis.com/css2?family=Montserrat:wght@400;600;700;800&display=swap',
  Lato:             'https://fonts.googleapis.com/css2?family=Lato:wght@400;700&display=swap',
  'DM Sans':        'https://fonts.googleapis.com/css2?family=DM+Sans:ital,wght@0,300..900&display=swap',
  Nunito:           'https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800&display=swap',
  Raleway:          'https://fonts.googleapis.com/css2?family=Raleway:wght@400;600;700;800&display=swap',
  Oswald:           'https://fonts.googleapis.com/css2?family=Oswald:wght@400;600;700&display=swap',
  'Playfair Display':'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;700;800&display=swap',
  Ubuntu:           'https://fonts.googleapis.com/css2?family=Ubuntu:wght@400;700&display=swap',
}
const FONT_SCALE_NUM: Record<string, number> = { sm: 0.875, md: 1, lg: 1.125 }

const QUEUE_BG_PRESETS = ['#F1F5F9', '#FFFFFF', '#F1EFE9', '#0F172A', '#111111', '#1E3A8A', '#064E3B', '#7C2D12']

const QUEUE_DISPLAY_OPTS = [
  { id: 'fullName' as const,  label: 'Nombre completo' },
  { id: 'firstName' as const, label: 'Solo primer nombre' },
  { id: 'code'      as const, label: 'Solo código' },
]

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="cn-toggle">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="cn-toggle-track" />
    </label>
  )
}

export default function Apariencia() {
  const { storeId } = useDashboardStore()
  const [template, setTemplate]             = useState('clasico')
  const [color, setColor]                   = useState('#7C3AED')
  const [baseConfig, setBaseConfig]         = useState<Record<string, unknown>>({})
  const [categories, setCategories]         = useState<Category[]>([])
  const [categoryShapes, setCategoryShapes] = useState<Record<string, string>>({})
  const [variantShape, setVariantShape]     = useState<'pill' | 'rounded' | 'square' | 'block'>('pill')
  const [extraShape, setExtraShape]         = useState<'rounded' | 'pill' | 'square'>('rounded')
  const [trConfig, setTrConfig]             = useState<TrackingConfig>(DEFAULT_TR_CONFIG)
  const [activePanel, setActivePanel]       = useState<'status' | 'location' | 'queue'>('status')
  // Status whose texts are being edited — the preview shows that status
  const [textsStatus, setTextsStatus]       = useState<TrackStatus>('preparing')
  const [storeSlug, setStoreSlug]           = useState('')
  const [storeLogo, setStoreLogo]           = useState<string | null>(null)
  const [saving, setSaving]                 = useState(false)
  const [success, setSuccess]               = useState(false)
  const [error, setError]                   = useState('')
  const [isMobile, setIsMobile]             = useState(false)
  const [copiedUrl, setCopiedUrl]           = useState(false)
  // What's stored, for the "unsaved changes" notice (Cancelar puts it back)
  const [savedSnap, setSavedSnap] = useState<{ trConfig: TrackingConfig; variantShape: typeof variantShape; extraShape: typeof extraShape } | null>(null)
  const [justSaved, setJustSaved] = useState(false)
  // Phone: same layout as the other editors (miniature preview, icon bar,
  // the picked section in a sheet); the frame's height is measured to fit it
  const [mSec, setMSec] = useState<string | null>(null)
  const [vp, setVp] = useState({ w: 0, h: 0 })
  const [frameH, setFrameH] = useState(640)
  const frameRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const read = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    read()
    window.addEventListener('resize', read)
    return () => window.removeEventListener('resize', read)
  }, [])
  useEffect(() => {
    const el = frameRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setFrameH(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  })
  const hasUnsaved = !!savedSnap && stableJson({ trConfig, variantShape, extraShape }) !== stableJson(savedSnap)

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  useEffect(() => {
    if (!storeId) return
    supabase
      .from('stores')
      .select('id,slug,template,brand_color,template_config,logo_url')
      .eq('id', storeId)
      .maybeSingle()
      .then(async ({ data }) => {
        if (!data) return
        if (data.template)    setTemplate(data.template)
        if (data.brand_color) setColor(data.brand_color)
        if (data.logo_url)    setStoreLogo(data.logo_url as string)
        if (data.slug)        setStoreSlug(data.slug as string)
        const cfg = (data.template_config ?? {}) as Record<string, unknown>
        setBaseConfig(cfg)
        if (cfg.categoryPhotoShapes) setCategoryShapes(cfg.categoryPhotoShapes as Record<string, string>)
        const vs = (cfg.variantShape as 'pill' | 'rounded' | 'square' | 'block' | undefined) ?? 'pill'
        const es = (cfg.extraShape as 'rounded' | 'pill' | 'square' | undefined) ?? 'rounded'
        setVariantShape(vs)
        setExtraShape(es)
        let tr = DEFAULT_TR_CONFIG
        if (cfg.trackingConfig) {
          const raw = cfg.trackingConfig as Partial<TrackingConfig>
          tr = { ...DEFAULT_TR_CONFIG, ...raw, queueBoard: { ...DEFAULT_QUEUE_BOARD, ...(raw.queueBoard ?? {}) } }
          if (raw.editorTab === 'queue') setActivePanel('queue')
          else if (raw.mode) setActivePanel(raw.mode)
        }
        setTrConfig(tr)
        setSavedSnap({ trConfig: tr, variantShape: vs, extraShape: es })
        const { data: cats } = await supabase
          .from('categories').select('id,name')
          .eq('store_id', data.id).order('position', { ascending: true })
        if (cats) setCategories(cats)
      })
  }, [storeId])

  useEffect(() => {
    const fontName = trConfig.fontFamily
    if (!fontName || fontName === 'system' || !GOOGLE_FONT_URLS[fontName]) return
    const url = GOOGLE_FONT_URLS[fontName]
    if (document.querySelector(`link[href="${url}"]`)) return
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = url
    document.head.appendChild(link)
  }, [trConfig.fontFamily])

  const previewFont  = FONT_STACKS[trConfig.fontFamily] ?? FONT_STACKS.system
  const previewScale = FONT_SCALE_NUM[trConfig.fontSize] ?? 1
  const fs = (n: number) => Math.round(n * previewScale)
  const mapPreset   = MAP_STYLE_PRESETS.find(s => s.id === (trConfig.mapStyle ?? MAP_STYLE_PRESETS[0].id)) ?? MAP_STYLE_PRESETS[0]
  const statusConnW       = CONN_OPTS.find(o => o.id === trConfig.statusConnectorSize)?.px     ?? 2
  const locationConnH     = CONN_OPTS.find(o => o.id === trConfig.locationConnectorSize)?.px   ?? 2
  const statusDotPreviewPx   = DOT_OPTS.find(o => o.id === trConfig.statusDotSize)?.statusPreviewPx   ?? 20
  const locationDotPreviewPx = DOT_OPTS.find(o => o.id === trConfig.locationDotSize)?.locPreviewPx    ?? 7
  const dotColor = trConfig.dotColor
  const sheetBg = trConfig.sheetBg || '#F5F3EF'
  // preview's current step (cancelled: none reached)
  const previewIdx = TRACK_STATUS_ORDER.indexOf(textsStatus)
  function setText(field: TrackTextField, value: string) {
    setTrConfig(p => {
      const cur = { ...(p.texts?.[textsStatus] ?? {}) }
      if (value) cur[field] = value
      else delete cur[field]
      const texts = { ...(p.texts ?? {}) }
      if (Object.keys(cur).length) texts[textsStatus] = cur
      else delete texts[textsStatus]
      return { ...p, texts: Object.keys(texts).length ? texts : undefined }
    })
  }
  const sheetDark = isDarkHex(sheetBg)

  async function save(e: { preventDefault(): void }) {
    e.preventDefault()
    if (!storeId) return
    setError(''); setSuccess(false); setSaving(true)
    const template_config = {
      ...baseConfig,
      variantShape,
      extraShape,
      categoryPhotoShapes: Object.keys(categoryShapes).length > 0 ? categoryShapes : undefined,
      trackingConfig: trConfig,
    }
    const { error: err } = await supabase.from('stores').update({ template, brand_color: color, template_config }).eq('id', storeId)
    if (err) setError(err.message)
    else {
      setSuccess(true)
      setBaseConfig(template_config)
      setSavedSnap({ trConfig, variantShape, extraShape })
      setJustSaved(true); setTimeout(() => setJustSaved(false), 2000)
    }
    setSaving(false)
  }

  function discardChanges() {
    if (!savedSnap) return
    setTrConfig(savedSnap.trConfig)
    setVariantShape(savedSnap.variantShape)
    setExtraShape(savedSnap.extraShape)
    setActivePanel(savedSnap.trConfig.editorTab ?? savedSnap.trConfig.mode ?? 'status')
    setError('')
  }
  const unsavedNotice = (
    <UnsavedNotice dirty={hasUnsaved} justSaved={justSaved} saving={saving}
      onSave={() => save({ preventDefault() {} })} onDiscard={discardChanges}
      />
  )

  // Phone sections: each shows its tagged (data-tsec) controls
  const TR_SECTIONS: { key: string; label: string; icon: React.ReactNode }[] = [
    { key: 'mode', label: 'Estilo de rastreo', icon: <><path d="M4 6h16M4 12h16M4 18h10" /></> },
    { key: 'map', label: 'Mapa', icon: <><path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z" /><path d="M9 4v14M15 6v14" /></> },
    { key: 'colors', label: 'Colores', icon: <><path d="M12 3a9 9 0 100 18c1.1 0 1.6-.8 1.6-1.6 0-1.2-1-1.6-1-2.6 0-1 .8-1.8 1.8-1.8H17a4 4 0 004-4C21 6.5 17 3 12 3z" /><circle cx="7.5" cy="11" r="1" /><circle cx="10" cy="7" r="1" /><circle cx="15" cy="7.5" r="1" /></> },
    { key: 'dots', label: 'Puntos y barra', icon: <><circle cx="5" cy="12" r="2.5" /><circle cx="19" cy="12" r="2.5" /><path d="M7.5 12h9" /></> },
    { key: 'text', label: 'Letras', icon: <path d="M5 19L11 5h2l6 14M8 14h8" /> },
    { key: 'texts', label: 'Textos de los estatus', icon: <><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9h8M8 12h5" /></> },
    { key: 'pills', label: 'Variables y extras', icon: <><rect x="2.5" y="8" width="9" height="8" rx="4" /><rect x="13.5" y="8" width="8" height="8" rx="2" /></> },
    { key: 'queue', label: 'Pantalla de turnos', icon: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4M7 9h4M7 12h6" /></> },
  ]
  function openSection(key: string | null) {
    setMSec(key)
    // the turnos screen is its own preview; the rest preview the tracking page
    if (key === 'queue') setActivePanel('queue')
    else if (key && activePanel === 'queue') setActivePanel(trConfig.mode)
  }

  // Queue screen background photo
  const queueBgFileRef = useRef<HTMLInputElement>(null)
  const [queueBgUploading, setQueueBgUploading] = useState(false)
  async function onQueueBgFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !storeId) return
    setError(''); setQueueBgUploading(true)
    try {
      const small = await shrinkImage(file, 2000) // big enough for a TV
      const ext = (small.name.split('.').pop() || 'jpg').toLowerCase()
      const path = `queue/${storeId}-${Date.now()}.${ext}`
      const { error: upErr } = await supabase.storage.from('store-assets')
        .upload(path, small, { upsert: true, contentType: small.type || 'image/jpeg', cacheControl: '31536000' })
      if (upErr) throw upErr
      setQueueBoard('bgImage', supabase.storage.from('store-assets').getPublicUrl(path).data.publicUrl)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo subir la foto')
    }
    setQueueBgUploading(false)
  }
  const queueBg = queueBackground(trConfig.queueBoard)

  function setQueueBoard<K extends keyof QueueBoardConfig>(key: K, value: QueueBoardConfig[K]) {
    setTrConfig(p => ({ ...p, queueBoard: { ...p.queueBoard, [key]: value } }))
  }

  function copyQueueUrl() {
    const url = `${window.location.origin}/${storeSlug}/estado`
    navigator.clipboard.writeText(url)
    setCopiedUrl(true)
    setTimeout(() => setCopiedUrl(false), 1500)
  }

  void template; void color; void categories; void categoryShapes; void setTemplate; void setColor; void setCategoryShapes

  // ── Shared: phone screen contents ────────────────────────────────────
  const screenContents = (
    <div style={{
      borderRadius: 38,
      overflow: 'hidden',
      height: 580,
      position: 'relative',
      fontFamily: previewFont,
      background: activePanel === 'location' ? mapPreset.bg : activePanel === 'queue' ? queueBg.css : trConfig.bgColor,
    }}>

      {/* ── Location mode preview ── */}
      {activePanel === 'location' && (
        <div style={{ position: 'absolute', inset: 0 }}>
          {/* Map SVG */}
          <svg viewBox="0 0 480 540" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '56%' }}>
            <rect width="480" height="540" fill={mapPreset.bg}/>
            <polygon points="0,200 120,180 200,260 80,300" fill={mapPreset.terrain} opacity="0.5"/>
            <polygon points="320,80 480,60 480,200 360,180" fill={mapPreset.terrain} opacity="0.5"/>
            <path d="M -20 120 L 100 110 L 200 130 L 320 100 L 460 140" stroke={mapPreset.road1} strokeWidth="32" fill="none" strokeLinecap="round"/>
            <path d="M -20 290 L 90 280 L 220 310 L 360 290 L 480 320" stroke={mapPreset.road2} strokeWidth="28" fill="none" strokeLinecap="round"/>
            <path d="M 80 -20 L 95 130 L 110 290 L 125 440" stroke={mapPreset.road1} strokeWidth="22" fill="none" strokeLinecap="round"/>
            <path d="M 220 -20 L 230 130 L 240 310 L 250 460" stroke={mapPreset.road2} strokeWidth="26" fill="none" strokeLinecap="round"/>
            <path d="M 350 -20 L 360 100 L 370 290 L 380 440" stroke={mapPreset.road1} strokeWidth="22" fill="none" strokeLinecap="round"/>
            <rect x="40" y="160" width="50" height="40" rx="3" fill={mapPreset.building} opacity="0.7"/>
            <rect x="140" y="170" width="60" height="50" rx="3" fill={mapPreset.building} opacity="0.6"/>
            <rect x="270" y="160" width="50" height="40" rx="3" fill={mapPreset.building} opacity="0.7"/>
            <rect x="50" y="330" width="40" height="60" rx="3" fill={mapPreset.building} opacity="0.7"/>
            <rect x="150" y="340" width="55" height="55" rx="3" fill={mapPreset.building} opacity="0.6"/>
            <path d="M 110 295 Q 180 310 235 330 Q 280 350 320 360 L 360 380" stroke={trConfig.accentColor} strokeWidth="5" fill="none" strokeLinecap="round" strokeDasharray="10 6" opacity="0.85"/>
          </svg>

          {/* Header gradient — accent color, customer name + address */}
          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, padding: '14px 14px 32px', background: `linear-gradient(180deg, ${trConfig.accentColor}F2 0%, ${trConfig.accentColor}B3 60%, transparent 100%)`, zIndex: 5 }}>
            <div style={{ fontSize: 8, color: 'rgba(255,255,255,0.75)', fontWeight: 400, marginBottom: 2 }}>Tu pedido</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 1 }}>
              <span style={{ fontSize: 9, color: 'white', fontWeight: 700, background: 'rgba(255,255,255,0.18)', borderRadius: 5, padding: '1px 6px', letterSpacing: '0.04em', flexShrink: 0 }}>#A3F2</span>
              <span style={{ fontSize: 12, color: 'white', fontWeight: 700 }}>Maria Garcia</span>
            </div>
            <div style={{ fontSize: 9, color: 'rgba(255,255,255,0.85)' }}>Av. Libertador 1234, Caracas</div>
          </div>

          {/* Store marker — 3D building + logo (same as TrackingMap) */}
          <div style={{ position: 'absolute', top: '18%', left: '36%', transform: 'translate(-50%, 0)', zIndex: 6 }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', filter: 'drop-shadow(0 3px 8px rgba(0,0,0,0.22))' }}>
              <div style={{ width: 26, height: 26, borderRadius: '50%', border: '2px solid white', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {storeLogo
                  ? <img src={storeLogo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : <svg viewBox="0 0 20 20" fill={trConfig.accentColor} width="14" height="14">
                      <path fillRule="evenodd" d="M4 4a2 2 0 00-2 2v1h16V6a2 2 0 00-2-2H4zm14 4H2v7a2 2 0 002 2h12a2 2 0 002-2V8zm-8 3a1 1 0 011 1v2a1 1 0 01-2 0v-2a1 1 0 011-1z" clipRule="evenodd"/>
                    </svg>
                }
              </div>
              <svg viewBox="0 0 44 36" width="26" height="21" style={{ display: 'block', marginTop: -5 }}>
                <polygon points="2,14 30,14 42,6 14,6" fill={trConfig.accentColor} />
                <polygon points="2,14 30,14 42,6 14,6" fill="rgba(255,255,255,0.22)" />
                <polygon points="30,14 42,6 42,30 30,36" fill={trConfig.accentColor} />
                <polygon points="30,14 42,6 42,30 30,36" fill="rgba(0,0,0,0.28)" />
                <rect x="2" y="14" width="28" height="22" fill={trConfig.accentColor} />
                <rect x="5" y="18" width="9" height="7" rx="1.5" fill="rgba(255,255,255,0.65)" />
                <rect x="16" y="18" width="9" height="7" rx="1.5" fill="rgba(255,255,255,0.65)" />
                <rect x="10" y="28" width="9" height="8" rx="1" fill="rgba(0,0,0,0.25)" />
              </svg>
            </div>
          </div>

          {/* Customer marker — green circle with person icon */}
          <div style={{ position: 'absolute', top: '46%', left: '68%', transform: 'translate(-50%, -50%)', zIndex: 6 }}>
            <div style={{ width: 28, height: 28, borderRadius: '50%', background: '#10B981', border: '2.5px solid white', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 3px 10px rgba(16,185,129,0.45)' }}>
              <svg viewBox="0 0 20 20" fill="white" width="12" height="12">
                <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd"/>
              </svg>
            </div>
          </div>

          {/* Map bottom fade */}
          <div style={{ position: 'absolute', top: 'calc(56% - 40px)', left: 0, right: 0, height: 50, background: `linear-gradient(transparent, ${sheetBg})`, zIndex: 4 }} />

          {/* Bottom sheet */}
          <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: '47%', background: sheetBg, borderRadius: '20px 20px 0 0', zIndex: 10, overflowY: 'auto', scrollbarWidth: 'none' as const }}>
            {/* Handle */}
            <div style={{ width: 28, height: 3, background: sheetDark ? 'rgba(255,255,255,0.25)' : 'rgba(15,23,42,0.15)', borderRadius: 100, margin: '8px auto 0' }} />

            {/* Status section */}
            <div style={{ padding: '10px 14px 8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 3 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <div style={{ width: 6, height: 6, borderRadius: '50%', background: trConfig.accentColor, flexShrink: 0 }} />
                  <span style={{ fontSize: 8, color: trConfig.accentColor, fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '0.06em' }}>{trackText(trConfig.texts, textsStatus, 'chip')}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 3, background: '#ECFDF5', borderRadius: 100, padding: '2px 7px' }}>
                  <div style={{ width: 5, height: 5, borderRadius: '50%', background: '#10B981' }} />
                  <span style={{ fontSize: 7, color: '#10B981', fontWeight: 700 }}>Ubicacion en vivo</span>
                </div>
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, color: sheetDark ? '#F8FAFC' : '#0F172A', letterSpacing: '-0.5px', lineHeight: 1.2, marginBottom: 3 }}>{trackText(trConfig.texts, textsStatus, 'title')}</div>
              <div style={{ fontSize: 8, color: sheetDark ? 'rgba(241,245,249,0.72)' : '#475569', lineHeight: 1.5 }}>{trackText(trConfig.texts, textsStatus, 'sub')}</div>
            </div>

            {/* Horizontal timeline */}
            <div style={{ padding: '4px 14px 8px', display: 'flex', alignItems: 'flex-start' }}>
              {TRACK_STATUS_ORDER.map((st, i) => ({
                label: trackText(trConfig.texts, st, 'short'),
                done: i < previewIdx, active: i === previewIdx,
              })).map(({ label, done, active }, i, arr) => (
                <div key={label} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <div style={{ width: '100%', display: 'flex', alignItems: 'center' }}>
                    {i > 0 && <div style={{ flex: 1, height: locationConnH, background: done || active ? dotColor : 'rgba(148,163,184,0.3)', borderRadius: locationConnH }} />}
                    <div style={{ width: locationDotPreviewPx, height: locationDotPreviewPx, borderRadius: '50%', flexShrink: 0, background: (done || active) ? dotColor : '#CBD5E1', boxShadow: active ? `0 0 0 ${Math.round(locationDotPreviewPx * 0.43)}px ${dotColor}33` : 'none', zIndex: 1, transition: 'all 0.25s' }} />
                    {i < arr.length - 1 && <div style={{ flex: 1, height: locationConnH, background: (done && !active) ? dotColor : 'rgba(148,163,184,0.3)', borderRadius: locationConnH }} />}
                  </div>
                  <span style={{ fontSize: 7, marginTop: 3, textAlign: 'center' as const, lineHeight: 1.2, color: done ? (sheetDark ? 'rgba(241,245,249,0.8)' : '#475569') : active ? dotColor : (sheetDark ? 'rgba(241,245,249,0.45)' : '#94A3B8'), fontWeight: active ? 600 : 400 }}>{label}</span>
                </div>
              ))}
            </div>

            {/* Address card */}
            <div style={{ margin: '0 10px 7px', background: 'white', borderRadius: 12, padding: '9px 11px', display: 'flex', alignItems: 'flex-start', gap: 8, border: '0.5px solid rgba(15,23,42,0.08)' }}>
              <div style={{ width: 24, height: 24, borderRadius: 7, background: trConfig.accentColor + '18', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <svg viewBox="0 0 20 20" fill={trConfig.accentColor} width="11" height="11">
                  <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
                </svg>
              </div>
              <div>
                <div style={{ fontSize: 8, color: '#94A3B8', marginBottom: 1 }}>Direccion de entrega</div>
                <div style={{ fontSize: 9, fontWeight: 600, color: '#0F172A', lineHeight: 1.4 }}>Av. Libertador 1234, Caracas</div>
              </div>
            </div>

            {/* Footer */}
            <div style={{ textAlign: 'center', padding: '6px 0 16px', fontSize: 9, color: '#94A3B8' }}>
              Powered by <strong style={{ color: '#64748B' }}>LyteApp</strong>
            </div>
          </div>
        </div>
      )}

      {/* ── Status mode preview — mirrors tracking.css exactly at ~0.78x scale ── */}
      {activePanel === 'status' && (
        <div style={{
          height: '100%', overflowY: 'auto', scrollbarWidth: 'none' as const,
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          padding: '0 14px 32px',
        }}>
          {/* Brand bar — .tr-brand-bar: padding 20px 4px, flex space-between */}
          <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 0' }}>
            <span style={{ fontSize: fs(13), fontWeight: 800, color: '#0F172A', letterSpacing: '-0.04em' }}>
              Lyte<span style={{ color: trConfig.accentColor }}>app</span>
            </span>
            <span style={{ fontSize: fs(8), fontWeight: 600, color: '#94A3B8', textTransform: 'uppercase' as const, letterSpacing: '0.08em' }}>
              Rastreo de pedido
            </span>
          </div>

          {/* Hero card — .tr-hero: bg white, radius 24px, padding 32px 28px, center col, mb 12 */}
          <div style={{
            width: '100%', background: 'white', borderRadius: 18, padding: '22px 16px 18px',
            boxShadow: '0 4px 32px rgba(15,23,42,0.08)',
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            textAlign: 'center', marginBottom: 9,
          }}>
            {/* .tr-hero-icon.preparing: 72px → 54px, bg #FFF7ED, mb 18 */}
            <div style={{ width: 54, height: 54, borderRadius: '50%', background: '#FFF7ED', marginBottom: 13, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="#F59E0B" strokeWidth="2" width="26" height="26">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.362 5.214A8.252 8.252 0 0112 21 8.25 8.25 0 016.038 7.048 8.287 8.287 0 009 9.6a8.983 8.983 0 013.361-6.867 8.21 8.21 0 003 2.48z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 18a3.75 3.75 0 00.495-7.467 5.99 5.99 0 00-1.925 3.546 5.974 5.974 0 01-2.133-1A3.75 3.75 0 0012 18z" />
              </svg>
            </div>
            {/* .tr-hero-status: calc(20px*scale), weight 800, #0F172A, mb 8 */}
            <div style={{ fontSize: fs(15), fontWeight: 800, color: '#0F172A', letterSpacing: '-0.02em', marginBottom: 6, lineHeight: 1.2 }}>
              {trackText(trConfig.texts, textsStatus, 'title')}
            </div>
            {/* .tr-hero-sub: calc(14px*scale), #64748B, lh 1.5 */}
            <div style={{ fontSize: fs(11), color: '#64748B', lineHeight: 1.5 }}>
              {trackText(trConfig.texts, textsStatus, 'sub')}
            </div>
          </div>

          {/* Info card — .tr-info-card: radius 16px, padding 18px 22px, shadow, mb 12 */}
          <div style={{
            width: '100%', background: 'white', borderRadius: 12, padding: '13px 16px',
            boxShadow: '0 2px 12px rgba(15,23,42,0.06)', marginBottom: 9,
          }}>
            {/* .tr-info-name: calc(16px*scale), weight 700, #0F172A */}
            <div style={{ fontSize: fs(12), fontWeight: 700, color: '#0F172A', marginBottom: 3 }}>Maria Garcia</div>
            {/* .tr-info-row: calc(13px*scale), #64748B, flex, gap 6 */}
            <div style={{ fontSize: fs(10), color: '#64748B', display: 'flex', alignItems: 'flex-start', gap: 5, marginTop: 3, lineHeight: 1.5 }}>
              <svg viewBox="0 0 20 20" fill="currentColor" width="11" height="11" style={{ flexShrink: 0, marginTop: 2, color: '#94A3B8' }}>
                <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
              </svg>
              Av. Libertador 1234, Caracas
            </div>
          </div>

          {/* Map card — simulates tr-map-card showing store location while preparing */}
          <div style={{
            width: '100%', borderRadius: 15, overflow: 'hidden',
            boxShadow: '0 2px 12px rgba(15,23,42,0.06)', marginBottom: 9,
            height: 138, position: 'relative', flexShrink: 0,
          }}>
            {/* SVG fake map */}
            <svg viewBox="0 0 280 138" preserveAspectRatio="xMidYMid slice"
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
              <rect width="280" height="138" fill={mapPreset.bg}/>
              <polygon points="0,75 55,65 95,95 38,115" fill={mapPreset.terrain} opacity="0.45"/>
              <polygon points="155,15 265,5 280,58 195,55" fill={mapPreset.terrain} opacity="0.4"/>
              <path d="M -10 52 L 75 47 L 155 57 L 280 47" stroke={mapPreset.road1} strokeWidth="13" fill="none" strokeLinecap="round"/>
              <path d="M -10 90 L 85 85 L 195 96 L 280 88" stroke={mapPreset.road2} strokeWidth="10" fill="none" strokeLinecap="round"/>
              <path d="M 72 -5 L 76 52 L 80 138" stroke={mapPreset.road1} strokeWidth="10" fill="none" strokeLinecap="round"/>
              <path d="M 170 -5 L 173 48 L 175 138" stroke={mapPreset.road2} strokeWidth="9" fill="none" strokeLinecap="round"/>
              <rect x="8" y="8" width="28" height="20" rx="2" fill={mapPreset.building} opacity="0.7"/>
              <rect x="90" y="8" width="38" height="22" rx="2" fill={mapPreset.building} opacity="0.65"/>
              <rect x="188" y="6" width="32" height="19" rx="2" fill={mapPreset.building} opacity="0.7"/>
              <rect x="8" y="104" width="32" height="24" rx="2" fill={mapPreset.building} opacity="0.65"/>
              <rect x="93" y="106" width="38" height="20" rx="2" fill={mapPreset.building} opacity="0.6"/>
              <rect x="188" y="100" width="30" height="24" rx="2" fill={mapPreset.building} opacity="0.65"/>
            </svg>

            {/* Store marker: logo circle + 3D building */}
            <div style={{
              position: 'absolute', top: 14, left: '34%', transform: 'translateX(-50%)',
              display: 'flex', flexDirection: 'column', alignItems: 'center',
              filter: 'drop-shadow(0 3px 8px rgba(0,0,0,0.22))', zIndex: 2,
            }}>
              <div style={{
                width: 28, height: 28, borderRadius: '50%',
                border: '2px solid white', overflow: 'hidden',
                background: '#F1F5F9', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                {storeLogo
                  ? <img src={storeLogo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : <svg viewBox="0 0 20 20" fill={trConfig.accentColor} width="15" height="15">
                      <path fillRule="evenodd" d="M4 4a2 2 0 00-2 2v1h16V6a2 2 0 00-2-2H4zm14 4H2v7a2 2 0 002 2h12a2 2 0 002-2V8zm-8 3a1 1 0 011 1v2a1 1 0 01-2 0v-2a1 1 0 011-1z" clipRule="evenodd"/>
                    </svg>
                }
              </div>
              <svg viewBox="0 0 44 36" width="28" height="23" style={{ display: 'block', marginTop: -5 }}>
                <polygon points="2,14 30,14 42,6 14,6" fill={trConfig.accentColor} />
                <polygon points="2,14 30,14 42,6 14,6" fill="rgba(255,255,255,0.22)" />
                <polygon points="30,14 42,6 42,30 30,36" fill={trConfig.accentColor} />
                <polygon points="30,14 42,6 42,30 30,36" fill="rgba(0,0,0,0.28)" />
                <rect x="2" y="14" width="28" height="22" fill={trConfig.accentColor} />
                <rect x="5" y="18" width="9" height="7" rx="1.5" fill="rgba(255,255,255,0.65)" />
                <rect x="16" y="18" width="9" height="7" rx="1.5" fill="rgba(255,255,255,0.65)" />
                <rect x="10" y="28" width="9" height="8" rx="1" fill="rgba(0,0,0,0.25)" />
              </svg>
            </div>

            {/* Customer destination marker */}
            <div style={{
              position: 'absolute', top: 58, left: '82%', transform: 'translateX(-50%)',
              width: 20, height: 20, borderRadius: '50%',
              background: '#10B981', border: '2px solid white',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 2px 8px rgba(16,185,129,0.4)', zIndex: 2,
            }}>
              <svg viewBox="0 0 20 20" fill="white" width="10" height="10">
                <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd"/>
              </svg>
            </div>

            {/* Zoom controls (decorative) */}
            <div style={{ position: 'absolute', top: 7, right: 7, display: 'flex', flexDirection: 'column', gap: 2, zIndex: 3 }}>
              {['+', '−'].map(sign => (
                <div key={sign} style={{ width: 16, height: 16, background: 'white', borderRadius: 3, boxShadow: '0 1px 4px rgba(0,0,0,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: '#64748B', fontWeight: 700 }}>
                  {sign}
                </div>
              ))}
            </div>
          </div>

          {/* Steps card — .tr-steps-card: radius 20px, padding 24px 22px, shadow, mb 12 */}
          <div style={{
            width: '100%', background: 'white', borderRadius: 15, padding: '17px 15px 13px',
            boxShadow: '0 2px 12px rgba(15,23,42,0.06)', marginBottom: 9,
          }}>
            {/* .tr-steps-title: 10px, weight 700, #94A3B8, uppercase, mb 20 */}
            <div style={{ fontSize: fs(8), fontWeight: 700, color: '#94A3B8', textTransform: 'uppercase' as const, letterSpacing: '0.1em', marginBottom: 14 }}>
              Progreso de tu pedido
            </div>

            {TRACK_STATUS_ORDER.map((st, i) => ({
              key: st, label: trackText(trConfig.texts, st, 'step'),
              state: i < previewIdx ? 'done' : i === previewIdx ? 'current' : 'future',
            })).map(({ key, label, state }, i, arr) => (
              <div key={label} style={{ display: 'flex', gap: 10 }}>
                {/* .tr-step-left: flex col, center, width 28px → 20px */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0, width: 20 }}>
                    <div style={{
                    width: statusDotPreviewPx, height: statusDotPreviewPx, borderRadius: '50%', flexShrink: 0, zIndex: 1,
                    background: state === 'done' ? dotColor : state === 'current' ? dotColor : '#F8FAFC',
                    border: `2px solid ${state === 'done' ? dotColor : state === 'current' ? dotColor : '#E2E8F0'}`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    transition: 'all 0.25s',
                  }}>
                    {state === 'done' && (
                      <svg viewBox="0 0 16 16" fill="white" width={Math.round(statusDotPreviewPx * 0.45)} height={Math.round(statusDotPreviewPx * 0.45)}>
                        <path fillRule="evenodd" d="M12.416 3.376a.75.75 0 01.208 1.04l-5 7.5a.75.75 0 01-1.154.114l-3-3a.75.75 0 011.06-1.06l2.353 2.353 4.493-6.74a.75.75 0 011.04-.207z" clipRule="evenodd" />
                      </svg>
                    )}
                    {state === 'current' && <div style={{ width: Math.round(statusDotPreviewPx * 0.35), height: Math.round(statusDotPreviewPx * 0.35), borderRadius: '50%', background: 'white' }} />}
                    {state === 'future' && <span style={{ fontSize: 8, fontWeight: 700, color: '#CBD5E1' }}>{i + 1}</span>}
                  </div>
                  {i < arr.length - 1 && (
                    <div style={{ width: statusConnW, flex: 1, minHeight: 20, background: state === 'done' ? dotColor : '#E2E8F0', margin: '2px 0', borderRadius: statusConnW }} />
                  )}
                </div>
                {/* .tr-step-body: padding 2px 0 28px → 2px 0 20px; last child 4px */}
                <div style={{ flex: 1, padding: `2px 0 ${i < arr.length - 1 ? 20 : 4}px` }}>
                  {/* .tr-step-label: calc(14px*scale), weight 700, line-height=dot height */}
                  <div style={{
                    fontSize: fs(11), fontWeight: 700, lineHeight: `${statusDotPreviewPx}px`,
                    color: state === 'done' ? '#0F172A' : state === 'current' ? trConfig.accentColor : '#CBD5E1',
                  }}>
                    {label}
                  </div>
                  {/* .tr-step-desc: calc(12px*scale), #64748B */}
                  {state === 'current' && (
                    <div style={{ fontSize: fs(9), color: '#64748B', marginTop: 2, lineHeight: 1.5 }}>
                      {trackText(trConfig.texts, key, 'desc')}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Footer — .tr-footer: mt 24, 12px, #94A3B8 */}
          <div style={{ textAlign: 'center', fontSize: fs(9), color: '#94A3B8', marginTop: 4 }}>
            Powered by <strong style={{ color: '#64748B' }}>LyteApp</strong> · Crea tu tienda gratis
          </div>
        </div>
      )}

      {/* ── Queue board preview — public "all orders" screen ── */}
      {activePanel === 'queue' && (
        <div style={{
          height: '100%', overflowY: 'auto', scrollbarWidth: 'none' as const,
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          padding: '18px 14px 32px',
        }}>
          {trConfig.queueBoard.showLogo && (
            <div style={{ width: 40, height: 40, borderRadius: '50%', border: '2px solid white', overflow: 'hidden', background: '#F1F5F9', marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 8px rgba(15,23,42,0.08)' }}>
              {storeLogo
                ? <img src={storeLogo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <svg viewBox="0 0 20 20" fill={trConfig.accentColor} width="18" height="18">
                    <path fillRule="evenodd" d="M4 4a2 2 0 00-2 2v1h16V6a2 2 0 00-2-2H4zm14 4H2v7a2 2 0 002 2h12a2 2 0 002-2V8zm-8 3a1 1 0 011 1v2a1 1 0 01-2 0v-2a1 1 0 011-1z" clipRule="evenodd"/>
                  </svg>
              }
            </div>
          )}
          <div style={{ fontSize: fs(15), fontWeight: 800, color: queueBg.dark ? '#FFFFFF' : '#0F172A', letterSpacing: '-0.02em', textAlign: 'center', marginBottom: 3 }}>
            {trConfig.queueBoard.title || 'Estado de pedidos'}
          </div>
          <div style={{ fontSize: fs(10), color: queueBg.dark ? 'rgba(255,255,255,0.75)' : '#94A3B8', textAlign: 'center', marginBottom: 16 }}>
            {trConfig.queueBoard.subtitle || 'Actualizado en tiempo real'}
          </div>

          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 14 }}>
            {[
              { label: trConfig.queueBoard.preparingLabel || 'En preparación', items: [{ code: '#A3F2', status: 'processing' }, { code: '#B190', status: 'confirmed' }], color: '#F59E0B' },
              { label: trConfig.queueBoard.readyLabel || 'Listo',              items: [{ code: '#C204', status: 'ready' }],                                             color: '#10B981' },
            ].map(col => (
              <div key={col.label} style={{ width: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                  <div style={{ width: 6, height: 6, borderRadius: '50%', background: col.color, flexShrink: 0 }} />
                  <span style={{ fontSize: fs(9), fontWeight: 700, color: queueBg.dark ? 'rgba(255,255,255,0.85)' : '#64748B', textTransform: 'uppercase' as const, letterSpacing: '0.06em' }}>
                    {col.label}
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {col.items.map(({ code, status }) => {
                    const step = queueStep(status)
                    return (
                    <div key={code} style={{
                      width: '100%', background: 'white', borderRadius: 12, padding: '10px 12px',
                      boxShadow: '0 2px 10px rgba(15,23,42,0.06)',
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <span style={{ fontSize: fs(9), fontWeight: 700, color: trConfig.accentColor, background: trConfig.accentColor + '14', borderRadius: 5, padding: '2px 6px' }}>{code}</span>
                        <span style={{ fontSize: fs(10), fontWeight: 600, color: '#0F172A' }}>
                          {trConfig.queueBoard.customerDisplay === 'code' ? '' : trConfig.queueBoard.customerDisplay === 'fullName' ? 'Maria Garcia' : 'Maria'}
                        </span>
                      </div>
                      <div style={{ marginTop: 8, height: 5, borderRadius: 100, overflow: 'hidden', background: `color-mix(in srgb, ${trConfig.accentColor} 14%, #F1F5F9)` }}>
                        <div className={status === 'ready' ? undefined : 'cn-oq-stripes'} style={{ width: `${step.pct}%`, height: '100%', borderRadius: 100, backgroundColor: trConfig.accentColor }} />
                      </div>
                      <div style={{ marginTop: 4, fontSize: fs(8), fontWeight: 700, color: trConfig.accentColor }}>{step.label}</div>
                    </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>

          <div style={{ textAlign: 'center', fontSize: fs(9), color: queueBg.dark ? 'rgba(255,255,255,0.7)' : '#94A3B8', marginTop: 18 }}>
            Powered by <strong style={{ color: queueBg.dark ? '#FFFFFF' : '#64748B' }}>LyteApp</strong>
          </div>
        </div>
      )}
    </div>
  )

  // ── Shared: phone frame ───────────────────────────────────────────────
  const phoneFrame = (
    <div style={{
      background: '#1C1C1E',
      borderRadius: 50,
      padding: '16px 10px',
      boxShadow: '0 0 0 1px rgba(255,255,255,0.07), 0 48px 120px rgba(0,0,0,0.7)',
      width: 310,
      flexShrink: 0,
    }}>
      <div style={{ width: 90, height: 8, background: '#000', borderRadius: 20, margin: '0 auto 14px' }} />
      {screenContents}
      <div style={{ width: 80, height: 4, background: '#3A3A3C', borderRadius: 2, margin: '14px auto 0' }} />
    </div>
  )

  // ── Shared: all tool controls ─────────────────────────────────────────
  const toolsBody = (
    <>
      {/* mode switch */}
      <div data-tsec="mode" style={{ padding: '14px 20px', borderBottom: '1px solid rgba(15,23,42,0.07)', flexShrink: 0 }}>
        <div className="cn-label" style={{ marginBottom: 8 }}>Estilo de rastreo</div>
        <div style={{ display: 'flex', background: '#F1F5F9', borderRadius: 10, padding: 3, gap: 2 }}>
          {([
            { id: 'status',   label: 'Estatus', icon: (
              <svg viewBox="0 0 20 20" fill="currentColor" width="13" height="13">
                <path fillRule="evenodd" d="M3 4a1 1 0 011-1h12a1 1 0 011 1v2a1 1 0 01-1 1H4a1 1 0 01-1-1V4zm0 6a1 1 0 011-1h12a1 1 0 011 1v2a1 1 0 01-1 1H4a1 1 0 01-1-1v-2zm0 6a1 1 0 011-1h6a1 1 0 010 2H4a1 1 0 01-1-1z" clipRule="evenodd" />
              </svg>
            )},
            { id: 'location', label: 'Ubicacion', icon: (
              <svg viewBox="0 0 20 20" fill="currentColor" width="13" height="13">
                <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
              </svg>
            )},
            { id: 'queue', label: 'Cola pública', icon: (
              <svg viewBox="0 0 20 20" fill="currentColor" width="13" height="13">
                <path d="M9 2a1 1 0 00-1 1v1H5a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2V6a2 2 0 00-2-2h-3V3a1 1 0 10-2 0v1H9V3a1 1 0 00-1-1H9zm-2 8h2v2H7v-2zm4 0h2v2h-2v-2zm-4 4h2v2H7v-2zm4 0h2v2h-2v-2z" />
              </svg>
            )},
          ] as const).map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setActivePanel(opt.id)
                setTrConfig(p => opt.id === 'queue'
                  ? { ...p, editorTab: 'queue' }
                  : { ...p, mode: opt.id, editorTab: undefined })
              }}
              style={{
                flex: 1, padding: '8px 0', borderRadius: 8, border: 'none', cursor: 'pointer',
                background: activePanel === opt.id ? 'white' : 'transparent',
                boxShadow: activePanel === opt.id ? '0 1px 4px rgba(15,23,42,0.1)' : 'none',
                fontSize: 12, fontWeight: 600,
                color: activePanel === opt.id ? '#0F172A' : '#94A3B8',
                fontFamily: 'var(--font-geist-sans), sans-serif',
                transition: 'all 0.15s',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
              }}
            >
              {opt.icon}
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* scrollable controls */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '20px 20px 0' }}>

        {activePanel !== 'queue' && (
        <>
        {/* Map style */}
        <div className="cn-field" data-tsec="map">
          <div className="cn-label">Estilo del mapa</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6, marginTop: 6 }}>
            {MAP_STYLE_PRESETS.map(s => {
              const selected = (trConfig.mapStyle ?? MAP_STYLE_PRESETS[0].id) === s.id
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setTrConfig(p => ({ ...p, mapStyle: s.id }))}
                  style={{
                    border: `2px solid ${selected ? trConfig.accentColor : 'rgba(15,23,42,0.1)'}`,
                    borderRadius: 10,
                    padding: '5px 4px 4px',
                    background: selected ? trConfig.accentColor + '10' : '#F8FAFC',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 4,
                    transition: 'border-color 0.15s',
                  }}
                >
                  <svg viewBox="0 0 42 26" width="100%" style={{ borderRadius: 4, display: 'block' }}>
                    <rect width="42" height="26" fill={s.bg} rx="3"/>
                    <polygon points="0,14 14,12 22,17 42,14" fill={s.terrain} opacity="0.55"/>
                    <path d="M -2 11 L 14 9 L 22 12 L 42 10" stroke={s.road1} strokeWidth="3.5" fill="none" strokeLinecap="round"/>
                    <path d="M -2 18 L 10 17 L 25 20 L 42 18" stroke={s.road2} strokeWidth="2.5" fill="none" strokeLinecap="round"/>
                    <rect x="3" y="3" width="7" height="5" rx="1" fill={s.building} opacity="0.85"/>
                    <rect x="13" y="2" width="9" height="6" rx="1" fill={s.building} opacity="0.75"/>
                    <rect x="27" y="3" width="8" height="5" rx="1" fill={s.building} opacity="0.8"/>
                  </svg>
                  <span style={{ fontSize: 9, fontWeight: selected ? 700 : 500, color: selected ? trConfig.accentColor : '#475569', lineHeight: 1, whiteSpace: 'nowrap' }}>
                    {s.label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Accent color */}
        <div className="cn-field" data-tsec="colors">
          <div className="cn-label">Color de acento</div>
          <div className="cn-colors">
            {TR_ACCENT_PRESETS.map(c => (
              <div
                key={c}
                className={`cn-color-swatch${trConfig.accentColor === c ? ' selected' : ''}`}
                style={{ background: c }}
                onClick={() => setTrConfig(p => ({ ...p, accentColor: c }))}
              />
            ))}
            <label
              className="cn-color-custom"
              style={{ background: TR_ACCENT_PRESETS.includes(trConfig.accentColor) ? undefined : trConfig.accentColor }}
            >
              {TR_ACCENT_PRESETS.includes(trConfig.accentColor) ? '+' : null}
              <input
                type="color"
                value={trConfig.accentColor}
                onChange={e => setTrConfig(p => ({ ...p, accentColor: e.target.value }))}
              />
            </label>
          </div>
        </div>

        {/* Connector thickness */}
        <div className="cn-field" data-tsec="dots">
          <div className="cn-label">Grosor de la barra de progreso</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            {CONN_OPTS.map(({ id, label, px }) => {
              const isStatus   = trConfig.mode === 'status'
              const currentVal = isStatus ? trConfig.statusConnectorSize : trConfig.locationConnectorSize
              const selected   = currentVal === id
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTrConfig(p => isStatus
                    ? { ...p, statusConnectorSize: id }
                    : { ...p, locationConnectorSize: id }
                  )}
                  style={{
                    flex: 1, padding: '10px 6px', borderRadius: 10, border: 'none', cursor: 'pointer',
                    background: selected ? trConfig.accentColor + '12' : '#F8FAFC',
                    outline: `2px solid ${selected ? trConfig.accentColor : 'rgba(15,23,42,0.1)'}`,
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                    transition: 'outline-color 0.15s, background 0.15s',
                  }}
                >
                  {trConfig.mode === 'status'
                    ? <div style={{ width: px, height: 28, background: selected ? trConfig.accentColor : '#CBD5E1', borderRadius: px / 2, transition: 'background 0.15s' }} />
                    : <div style={{ height: px, width: 28, background: selected ? trConfig.accentColor : '#CBD5E1', borderRadius: px / 2, transition: 'background 0.15s' }} />
                  }
                  <span style={{ fontSize: 10, fontWeight: selected ? 700 : 500, color: selected ? trConfig.accentColor : '#64748B', fontFamily: 'var(--font-geist-sans), sans-serif' }}>
                    {label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Dot color */}
        <div className="cn-field" data-tsec="colors">
          <div className="cn-label">Color de los puntos</div>
          <div className="cn-colors">
            {DOT_COLOR_PRESETS.map(c => (
              <div
                key={c}
                className={`cn-color-swatch${trConfig.dotColor === c ? ' selected' : ''}`}
                style={{ background: c }}
                onClick={() => setTrConfig(p => ({ ...p, dotColor: c }))}
              />
            ))}
            <label
              className="cn-color-custom"
              style={{ background: DOT_COLOR_PRESETS.includes(trConfig.dotColor) ? undefined : trConfig.dotColor }}
            >
              {DOT_COLOR_PRESETS.includes(trConfig.dotColor) ? '+' : null}
              <input
                type="color"
                value={trConfig.dotColor}
                onChange={e => setTrConfig(p => ({ ...p, dotColor: e.target.value }))}
              />
            </label>
          </div>
        </div>

        {/* Dot size */}
        <div className="cn-field" data-tsec="dots">
          <div className="cn-label">Tamaño de los puntos</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            {DOT_OPTS.map(({ id, label, statusPreviewPx, locPreviewPx }) => {
              const isStatus   = trConfig.mode === 'status'
              const currentVal = isStatus ? trConfig.statusDotSize : trConfig.locationDotSize
              const selected   = currentVal === id
              const pxShow     = isStatus ? statusPreviewPx : locPreviewPx
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTrConfig(p => isStatus
                    ? { ...p, statusDotSize: id }
                    : { ...p, locationDotSize: id }
                  )}
                  style={{
                    flex: 1, padding: '10px 6px', borderRadius: 10, border: 'none', cursor: 'pointer',
                    background: selected ? trConfig.accentColor + '12' : '#F8FAFC',
                    outline: `2px solid ${selected ? trConfig.accentColor : 'rgba(15,23,42,0.1)'}`,
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                    transition: 'outline-color 0.15s, background 0.15s',
                  }}
                >
                  <div style={{ width: pxShow, height: pxShow, borderRadius: '50%', background: selected ? trConfig.accentColor : '#CBD5E1', transition: 'all 0.15s' }} />
                  <span style={{ fontSize: 10, fontWeight: selected ? 700 : 500, color: selected ? trConfig.accentColor : '#64748B', fontFamily: 'var(--font-geist-sans), sans-serif' }}>
                    {label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Status half-sheet color — map mode only */}
        {trConfig.mode === 'location' && (
          <div className="cn-field" data-tsec="colors">
            <div className="cn-label">Color del panel de estatus</div>
            <div className="cn-pill-row" style={{ flexWrap: 'wrap' }}>
              {TR_SHEET_PRESETS.map(({ color: c, label }) => (
                <button
                  key={c}
                  type="button"
                  className={`cn-pill-btn${sheetBg.toUpperCase() === c ? ' selected' : ''}`}
                  onClick={() => setTrConfig(p => ({ ...p, sheetBg: c === '#F5F3EF' ? undefined : c }))}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <div style={{ width: 12, height: 12, borderRadius: 3, background: c, border: '1px solid rgba(0,0,0,0.1)', flexShrink: 0 }} />
                  {label}
                </button>
              ))}
              <label className={`cn-pill-btn${TR_SHEET_PRESETS.some(p => p.color === sheetBg.toUpperCase()) ? '' : ' selected'}`}
                style={{ display: 'flex', alignItems: 'center', gap: 6, position: 'relative', cursor: 'pointer' }}>
                <div style={{ width: 12, height: 12, borderRadius: 3, background: TR_SHEET_PRESETS.some(p => p.color === sheetBg.toUpperCase()) ? 'conic-gradient(#f87171, #fbbf24, #34d399, #60a5fa, #a78bfa, #f87171)' : sheetBg, border: '1px solid rgba(0,0,0,0.1)', flexShrink: 0 }} />
                Otro
                <input type="color" value={/^#[0-9a-f]{6}$/i.test(sheetBg) ? sheetBg : '#F5F3EF'}
                  onChange={e => { const v = e.target.value.toUpperCase(); setTrConfig(p => ({ ...p, sheetBg: v })) }}
                  style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer', width: '100%', height: '100%' }} />
              </label>
            </div>
            <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 6 }}>Con un color oscuro, los textos del panel se ponen claros.</div>
          </div>
        )}

        {/* Background — status mode only */}
        {trConfig.mode === 'status' && (
          <div className="cn-field" data-tsec="colors">
            <div className="cn-label">Color de fondo</div>
            <div className="cn-pill-row" style={{ flexWrap: 'wrap' }}>
              {TR_BG_PRESETS.map(({ color: c, label }) => (
                <button
                  key={c}
                  type="button"
                  className={`cn-pill-btn${trConfig.bgColor === c ? ' selected' : ''}`}
                  onClick={() => setTrConfig(p => ({ ...p, bgColor: c }))}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <div style={{ width: 12, height: 12, borderRadius: 3, background: c, border: '1px solid rgba(0,0,0,0.1)', flexShrink: 0 }} />
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Texts per status */}
        <div className="cn-field" data-tsec="texts">
          <div className="cn-label">Textos de los estatus</div>
          <div className="cn-pill-row" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
            {([...TRACK_STATUS_ORDER, 'cancelled'] as TrackStatus[]).map(st => (
              <button key={st} type="button"
                className={`cn-pill-btn${textsStatus === st ? ' selected' : ''}`}
                onClick={() => setTextsStatus(st)}>
                {TRACK_STATUS_NAMES[st]}{trConfig.texts?.[st] ? ' •' : ''}
              </button>
            ))}
          </div>
          {([
            { field: 'title', label: 'Titulo' },
            { field: 'sub', label: 'Descripcion', long: true },
            ...(trConfig.mode === 'status' && textsStatus !== 'cancelled' ? [
              { field: 'step', label: 'Nombre en la lista de pasos' },
              { field: 'desc', label: 'Detalle en la lista (paso actual)', long: true },
            ] : []),
            ...(trConfig.mode === 'location' ? [{ field: 'short', label: 'Nombre corto (barra y etiqueta)' }] : []),
          ] as { field: TrackTextField; label: string; long?: boolean }[]).map(f => (
            <div key={f.field} style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#64748B', marginBottom: 4 }}>{f.label}</div>
              {f.long ? (
                <textarea className="cn-input" rows={2} style={{ resize: 'vertical' }}
                  placeholder={TRACK_TEXT_DEFAULTS[textsStatus][f.field]}
                  value={trConfig.texts?.[textsStatus]?.[f.field] ?? ''}
                  onChange={e => setText(f.field, e.target.value)} />
              ) : (
                <input className="cn-input"
                  placeholder={TRACK_TEXT_DEFAULTS[textsStatus][f.field]}
                  value={trConfig.texts?.[textsStatus]?.[f.field] ?? ''}
                  onChange={e => setText(f.field, e.target.value)} />
              )}
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 11, color: '#94A3B8' }}>Vacio = texto original. La vista previa muestra este estatus.</span>
            {trConfig.texts?.[textsStatus] && (
              <button type="button" onClick={() => setTrConfig(p => {
                const texts = { ...(p.texts ?? {}) }
                delete texts[textsStatus]
                return { ...p, texts: Object.keys(texts).length ? texts : undefined }
              })} style={{ border: 'none', background: 'none', color: 'var(--lyte-navy)', fontSize: 11, fontWeight: 700, cursor: 'pointer', padding: 0, flexShrink: 0 }}>
                Restablecer
              </button>
            )}
          </div>
        </div>

        {/* Font family */}
        <div className="cn-field" data-tsec="text">
          <div className="cn-label">Fuente</div>
          <div className="cn-pill-row" style={{ flexWrap: 'wrap' }}>
            {TR_FONTS.map(f => (
              <button
                key={f.id}
                type="button"
                className={`cn-pill-btn${trConfig.fontFamily === f.id ? ' selected' : ''}`}
                onClick={() => setTrConfig(p => ({ ...p, fontFamily: f.id }))}
              >
                {f.name}
              </button>
            ))}
          </div>
        </div>

        {/* Font size */}
        <div className="cn-field" data-tsec="text">
          <div className="cn-label">Tamaño de texto</div>
          <div className="cn-pill-row">
            {TR_SIZES.map(s => (
              <button
                key={s.id}
                type="button"
                className={`cn-pill-btn${trConfig.fontSize === s.id ? ' selected' : ''}`}
                onClick={() => setTrConfig(p => ({ ...p, fontSize: s.id }))}
              >
                {s.name}
              </button>
            ))}
          </div>
        </div>

        {/* Variant chip shape */}
        <div className="cn-field" data-tsec="pills">
          <div className="cn-label">Forma de pills de variables</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            {([
              { id: 'pill'    as const, label: 'Pill',     radius: '100px' },
              { id: 'rounded' as const, label: 'Redondeado', radius: '10px' },
              { id: 'square'  as const, label: 'Cuadrado', radius: '4px'   },
            ]).map(({ id, label, radius }) => {
              const sel = variantShape === id
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setVariantShape(id)}
                  style={{
                    flex: 1, padding: '10px 6px', borderRadius: 10, border: 'none', cursor: 'pointer',
                    background: sel ? trConfig.accentColor + '12' : '#F8FAFC',
                    outline: `2px solid ${sel ? trConfig.accentColor : 'rgba(15,23,42,0.1)'}`,
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                    transition: 'outline-color 0.15s, background 0.15s',
                  }}
                >
                  <div style={{
                    padding: '4px 10px', fontSize: 10, fontWeight: 600,
                    border: `1.5px solid ${sel ? trConfig.accentColor : '#CBD5E1'}`,
                    borderRadius: radius,
                    color: sel ? trConfig.accentColor : '#94A3B8',
                    background: sel ? trConfig.accentColor + '14' : 'white',
                    transition: 'all 0.15s',
                    whiteSpace: 'nowrap',
                  }}>
                    M / L
                  </div>
                  <span style={{ fontSize: 10, fontWeight: sel ? 700 : 500, color: sel ? trConfig.accentColor : '#64748B', fontFamily: 'var(--font-geist-sans), sans-serif' }}>
                    {label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Extra shape */}
        <div className="cn-field" data-tsec="pills">
          <div className="cn-label">Forma de pills de extras</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            {([
              { id: 'rounded' as const, label: 'Redondeado', radius: '12px'  },
              { id: 'pill'    as const, label: 'Pill',     radius: '100px' },
              { id: 'square'  as const, label: 'Cuadrado', radius: '4px'   },
            ]).map(({ id, label, radius }) => {
              const sel = extraShape === id
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setExtraShape(id)}
                  style={{
                    flex: 1, padding: '10px 6px', borderRadius: 10, border: 'none', cursor: 'pointer',
                    background: sel ? trConfig.accentColor + '12' : '#F8FAFC',
                    outline: `2px solid ${sel ? trConfig.accentColor : 'rgba(15,23,42,0.1)'}`,
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                    transition: 'outline-color 0.15s, background 0.15s',
                  }}
                >
                  <div style={{
                    width: '100%', padding: '5px 8px', fontSize: 10, fontWeight: 500,
                    border: `1.5px solid ${sel ? trConfig.accentColor : 'rgba(15,23,42,0.1)'}`,
                    borderRadius: radius,
                    color: sel ? trConfig.accentColor : '#64748B',
                    background: sel ? trConfig.accentColor + '06' : 'white',
                    display: 'flex', alignItems: 'center', gap: 5,
                    transition: 'all 0.15s',
                  }}>
                    <div style={{
                      width: 12, height: 12, flexShrink: 0,
                      borderRadius: id === 'pill' ? '50%' : id === 'rounded' ? '3px' : '2px',
                      border: `2px solid ${sel ? trConfig.accentColor : '#CBD5E1'}`,
                      transition: 'all 0.15s',
                    }} />
                    <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Extra</span>
                  </div>
                  <span style={{ fontSize: 10, fontWeight: sel ? 700 : 500, color: sel ? trConfig.accentColor : '#64748B', fontFamily: 'var(--font-geist-sans), sans-serif' }}>
                    {label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        </>
        )}

        {activePanel === 'queue' && (
        <>
        {/* Enable toggle */}
        <div className="cn-toggle-row" data-tsec="queue">
          <div className="cn-toggle-info">
            <div className="cn-toggle-label">Activar pantalla pública de cola</div>
            <div className="cn-toggle-hint">Muestra el estado de todos los pedidos activos de la tienda al escanear el QR en &quot;Pedido confirmado&quot;</div>
          </div>
          <Toggle checked={trConfig.queueBoard.enabled} onChange={v => setQueueBoard('enabled', v)} />
        </div>

        {/* Title / subtitle */}
        <div className="cn-field" data-tsec="queue">
          <div className="cn-label">Título</div>
          <input
            type="text"
            className="cn-input"
            value={trConfig.queueBoard.title}
            onChange={e => setQueueBoard('title', e.target.value)}
            placeholder="Estado de pedidos"
          />
        </div>
        <div className="cn-field" data-tsec="queue">
          <div className="cn-label">Subtítulo</div>
          <input
            type="text"
            className="cn-input"
            value={trConfig.queueBoard.subtitle}
            onChange={e => setQueueBoard('subtitle', e.target.value)}
            placeholder="Actualizado en tiempo real"
          />
        </div>

        {/* Column labels */}
        <div className="cn-field" data-tsec="queue">
          <div className="cn-label">Etiqueta columna &quot;en preparación&quot;</div>
          <input
            type="text"
            className="cn-input"
            value={trConfig.queueBoard.preparingLabel}
            onChange={e => setQueueBoard('preparingLabel', e.target.value)}
            placeholder="En preparación"
          />
        </div>
        <div className="cn-field" data-tsec="queue">
          <div className="cn-label">Etiqueta columna &quot;listo&quot;</div>
          <input
            type="text"
            className="cn-input"
            value={trConfig.queueBoard.readyLabel}
            onChange={e => setQueueBoard('readyLabel', e.target.value)}
            placeholder="Listo"
          />
        </div>

        {/* Customer display */}
        <div className="cn-field" data-tsec="queue">
          <div className="cn-label">Cómo mostrar al cliente</div>
          <div className="cn-pill-row" style={{ flexWrap: 'wrap' }}>
            {QUEUE_DISPLAY_OPTS.map(o => (
              <button
                key={o.id}
                type="button"
                className={`cn-pill-btn${trConfig.queueBoard.customerDisplay === o.id ? ' selected' : ''}`}
                onClick={() => setQueueBoard('customerDisplay', o.id)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        {/* Show logo */}
        <div className="cn-toggle-row" data-tsec="queue">
          <div className="cn-toggle-info">
            <div className="cn-toggle-label">Mostrar logo de la tienda</div>
          </div>
          <Toggle checked={trConfig.queueBoard.showLogo} onChange={v => setQueueBoard('showLogo', v)} />
        </div>

        {/* Voice for the locker announcements */}
        <div className="cn-toggle-row" data-tsec="queue">
          <div className="cn-toggle-info">
            <div className="cn-toggle-label">Anunciar con voz</div>
            <div className="cn-toggle-hint">Cuando un pedido entra a un casillero, la pantalla dice: «Pedido listo, María. Retirar en el casillero número 3». Al encender la pantalla, toca una vez «Activar voz».</div>
          </div>
          <Toggle checked={trConfig.queueBoard.voice} onChange={v => setQueueBoard('voice', v)} />
        </div>

        {/* Screen background: a color or a photo */}
        <div className="cn-field" data-tsec="queue">
          <div className="cn-label">Fondo de la pantalla</div>
          <div className="cn-colors">
            {QUEUE_BG_PRESETS.map(c => (
              <div key={c} className={`cn-color-swatch${!trConfig.queueBoard.bgImage && trConfig.queueBoard.bgColor === c ? ' selected' : ''}`}
                style={{ background: c, boxShadow: 'inset 0 0 0 1px rgba(15,23,42,0.12)' }}
                onClick={() => setQueueBoard('bgColor', c)} />
            ))}
            <label className="cn-color-custom"
              style={{ background: QUEUE_BG_PRESETS.includes(trConfig.queueBoard.bgColor) ? undefined : trConfig.queueBoard.bgColor }}>
              {QUEUE_BG_PRESETS.includes(trConfig.queueBoard.bgColor) ? '+' : null}
              <input type="color" value={trConfig.queueBoard.bgColor} onChange={e => setQueueBoard('bgColor', e.target.value)} />
            </label>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
            {trConfig.queueBoard.bgImage && (
              <img src={trConfig.queueBoard.bgImage} alt="" style={{ width: 64, height: 44, objectFit: 'cover', borderRadius: 10, flexShrink: 0 }} />
            )}
            <button type="button" className="cn-pill-btn" disabled={queueBgUploading} onClick={() => queueBgFileRef.current?.click()}>
              {queueBgUploading ? 'Subiendo…' : trConfig.queueBoard.bgImage ? 'Cambiar foto' : 'Usar una foto'}
            </button>
            {trConfig.queueBoard.bgImage && (
              <button type="button" className="cn-pill-btn" onClick={() => setQueueBoard('bgImage', null)}>Quitar foto</button>
            )}
            <input ref={queueBgFileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onQueueBgFile} />
          </div>
          <div className="cn-toggle-hint" style={{ marginTop: 6 }}>Con una foto, se oscurece un poco para que los títulos se lean en blanco.</div>
        </div>

        {/* Public URL */}
        {storeSlug && (
          <div className="cn-field" data-tsec="queue">
            <div className="cn-label">Enlace público</div>
            <div style={{ display: 'flex', gap: 6 }}>
              <div style={{
                flex: 1, background: '#F8F7F4', border: '1px solid rgba(15,23,42,0.09)',
                borderRadius: 10, padding: '11px 14px', fontSize: 13, color: '#64748B',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {`lyte-app.com/${storeSlug}/estado`}
              </div>
              <button
                type="button"
                onClick={copyQueueUrl}
                style={{
                  padding: '0 16px', borderRadius: 10, border: 'none', cursor: 'pointer',
                  background: copiedUrl ? '#10B981' : trConfig.accentColor, color: 'white',
                  fontSize: 12, fontWeight: 600, fontFamily: 'var(--font-geist-sans), sans-serif',
                  transition: 'background 0.15s', flexShrink: 0,
                }}
              >
                {copiedUrl ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          </div>
        )}
        </>
        )}

      </div>
    </>
  )

  // ── Shared: save footer ───────────────────────────────────────────────
  const saveFooter = (
    <div style={{ padding: '16px 20px', borderTop: '1px solid rgba(15,23,42,0.07)', flexShrink: 0, background: 'white' }}>
      {error   && <div className="cn-error"   style={{ marginBottom: 12 }}>{error}</div>}
      {success && <div className="cn-success" style={{ marginBottom: 12 }}>Guardado correctamente.</div>}
      <button type="submit" className="cn-save-btn" disabled={saving} style={{ width: '100%' }}>
        {saving ? 'Guardando...' : 'Guardar cambios'}
      </button>
    </div>
  )

  // ── Mobile layout ─────────────────────────────────────────────────────
  if (isMobile) {
    const sc = Math.min((vp.w - 32) * 0.72 / 310, (vp.h - 72 - (mSec ? vp.h * 0.42 : 0) - 40) / Math.max(1, frameH))
    const i = TR_SECTIONS.findIndex(x => x.key === mSec)
    return (
      <div className="cn-page cn-co-m cn-tr-m" data-sec={mSec ?? 'none'}>
        <DesignScheduleBar storeId={storeId} variant="fixed" />
        {unsavedNotice}
        <div className="cn-tr-preview-col">
          <div className="cn-co-stage" style={{ width: 310 * sc, height: frameH * sc }}>
            <div ref={frameRef} style={{ position: 'absolute', top: 0, left: 0, transform: `scale(${sc})`, transformOrigin: '0 0' }}>{phoneFrame}</div>
          </div>
        </div>

        <form onSubmit={save} className="cn-tr-sheet">
          {toolsBody}
          {saveFooter}
        </form>

        {i >= 0 && (
          <div className="cn-co-sheet-head">
            <button type="button" onClick={() => openSection(TR_SECTIONS[i - 1].key)} disabled={i === 0} aria-label="Anterior">‹</button>
            <span>{TR_SECTIONS[i].label}<small>{i + 1}/{TR_SECTIONS.length}</small></span>
            <button type="button" onClick={() => openSection(TR_SECTIONS[i + 1].key)} disabled={i === TR_SECTIONS.length - 1} aria-label="Siguiente">›</button>
            <button type="button" className="cn-co-close" onClick={() => openSection(null)} aria-label="Cerrar">✕</button>
          </div>
        )}
        <nav className="cn-co-bar">
          {TR_SECTIONS.map(x => (
            <button key={x.key} type="button" title={x.label}
              className={`cn-co-bar-btn${mSec === x.key ? ' on' : ''}`}
              onClick={() => openSection(mSec === x.key ? null : x.key)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{x.icon}</svg>
            </button>
          ))}
          <Link href="/dashboard" title="Salir" className="cn-co-bar-btn cn-co-exit">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
          </Link>
        </nav>
      </div>
    )
  }

  // ── Desktop layout ────────────────────────────────────────────────────
  return (
    <div style={{ margin: '-28px -32px', display: 'flex', height: 'calc(100dvh - 56px)', overflow: 'hidden' }}>
      {unsavedNotice}

      {/* Preview canvas */}
      <div style={{
        flex: 1,
        background: '#0F172A',
        backgroundImage: 'radial-gradient(rgba(255,255,255,0.05) 1px, transparent 1px)',
        backgroundSize: '22px 22px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        position: 'relative',
      }}>
        <DesignScheduleBar storeId={storeId} variant="corner" />
        <div style={{ position: 'absolute', top: 20, left: 24, fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.25)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
          Vista previa
        </div>
        {phoneFrame}
      </div>

      {/* Tools sidebar */}
      <form
        onSubmit={save}
        style={{
          width: 320,
          flexShrink: 0,
          background: 'white',
          borderLeft: '1px solid rgba(15,23,42,0.07)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div style={{ padding: '20px 20px 16px', borderBottom: '1px solid rgba(15,23,42,0.07)', flexShrink: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', letterSpacing: '-0.02em' }}>Rastreo de pedido</div>
          <div style={{ fontSize: 12, color: '#94A3B8', marginTop: 3 }}>Personaliza la pagina de seguimiento del cliente</div>
        </div>
        {toolsBody}
        {saveFooter}
      </form>

    </div>
  )
}
