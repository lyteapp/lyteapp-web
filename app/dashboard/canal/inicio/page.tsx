'use client'

import { useState, useEffect, useRef } from 'react'
import { designSupabase as supabase } from '../../../lib/designDraft'
import DesignScheduleBar from '../DesignScheduleBar'
import { useAuth } from '../../../lib/auth'
import { useDashboardStore } from '../../../lib/DashboardStoreProvider'
import { REVEAL_FONTS, revealFontStack, loadRevealFont } from '../../../lib/revealFonts'
import { isLightColor, poweredByColors, boxTheme } from '../../../lib/colorContrast'
import Link from 'next/link'
import UnsavedNotice, { stableJson } from '../UnsavedNotice'
import { fastStart } from '../../../lib/faststart'
import '../canal.css'

// The page's sections in order (their data-sec keys), for the phone
// layout's icon bar — 'reveal' only exists with the animated welcome
const IN_SECTIONS: { key: string; label: string; icon: React.ReactNode }[] = [
  { key: 'on', label: 'Activar pagina de inicio', icon: <><rect x="2.5" y="7" width="19" height="10" rx="5" /><circle cx="16.5" cy="12" r="3" /></> },
  { key: 'customer', label: 'Datos del cliente', icon: <><circle cx="12" cy="8" r="3.5" /><path d="M4.5 20a7.5 7.5 0 0115 0" /></> },
  { key: 'content', label: 'Contenido', icon: <path d="M5 6h14M5 11h14M5 16h9" /> },
  { key: 'links', label: 'Enlaces adicionales', icon: <><path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" /></> },
  { key: 'bg', label: 'Fondo', icon: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 16l5-5 4 4 3-3 6 6" /></> },
  { key: 'photos', label: 'Fotos', icon: <><rect x="3" y="6" width="18" height="14" rx="2" /><circle cx="12" cy="13" r="3.5" /><path d="M8 6l1.5-2h5L16 6" /></> },
  { key: 'transition', label: 'Transicion', icon: <><path d="M4 12h12M12 7l5 5-5 5" /><path d="M20 5v14" /></> },
  { key: 'reveal', label: 'Bienvenida animada', icon: <path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z" /> },
  { key: 'reset', label: 'Reinicio automatico', icon: <><path d="M20 11a8 8 0 10-2.3 5.7" /><path d="M20 5v6h-6" /></> },
]

interface HomePagePill {
  id: string
  label: string
  url: string
  color: string
}

interface CustomerFields {
  name: boolean
  phone: boolean
  address: boolean
}

interface InactivityTimeout {
  enabled: boolean
  minutes: number
}

interface OrderReturnTimeout {
  enabled: boolean
  seconds: number
}

interface ElementSizes {
  logo: number
  title: number
  subtitle: number
  fields: number
  /** the Empezar button's text size (its padding and the slide bar follow) */
  button: number
}

interface HomePageImage {
  id: string
  url: string
  x: number
  y: number
  width: number
  height: number
  flipped: boolean
}

type SelectableId = 'logo' | 'title' | 'subtitle' | 'fields' | 'button'

interface RevealConfig {
  greeting: string
  subtitlePrefix: string
  skipLabel: string
  bgColor: string
  nameColor: string
  accentColor: string
  fontFamily: string
  seconds: number
  showSkip: boolean
  logoInsteadOfText: boolean
}

interface HomePageConfig {
  enabled: boolean
  title: string
  subtitle: string
  buttonLabel: string
  buttonColor: string
  imageUrl: string | null
  bgColor: string
  pills: HomePagePill[]
  /** A small WhatsApp button of the store on the welcome page */
  whatsappBtn: boolean
  transition: string
  collectCustomerData: boolean
  askServiceType: boolean
  customerFields: CustomerFields
  inputTextColor: string
  inputBgColor: string
  inputShape: 'pill' | 'square' | 'outline'
  inactivityTimeout: InactivityTimeout
  orderReturnTimeout: OrderReturnTimeout
  reveal: RevealConfig
  elementSizes: ElementSizes
  images: HomePageImage[]
  showLogo: boolean
  /** A logo just for the welcome page (null = the store's own logo) */
  logoUrl: string | null
  /** Where the Empezar button sits */
  buttonPosition: 'content' | 'bottom'
  /** Kiosk: the new customer's steps inside a box of this color ('' = the button's) */
  newStepsBox: { enabled: boolean; color: string }
}

const DEFAULTS: HomePageConfig = {
  enabled: false,
  title: '',
  subtitle: '',
  buttonLabel: 'Empezar',
  buttonColor: '#7C3AED',
  imageUrl: null,
  bgColor: '#0F172A',
  pills: [],
  whatsappBtn: false,
  transition: 'slide',
  collectCustomerData: true,
  askServiceType: false,
  customerFields: { name: true, phone: true, address: true },
  inputTextColor: '#FFFFFF',
  inputBgColor: '#FFFFFF',
  inputShape: 'pill',
  inactivityTimeout: { enabled: false, minutes: 3 },
  orderReturnTimeout: { enabled: false, seconds: 15 },
  reveal: {
    greeting: 'Bienvenido',
    subtitlePrefix: 'a',
    skipLabel: 'Saltar →',
    bgColor: '#111111',
    nameColor: '#FAF9F7',
    accentColor: '#A8A196',
    fontFamily: 'default',
    seconds: 3.2,
    showSkip: true,
    logoInsteadOfText: false,
  },
  elementSizes: { logo: 72, title: 30, subtitle: 15, fields: 14, button: 15 },
  images: [],
  showLogo: true,
  logoUrl: null,
  buttonPosition: 'content',
  newStepsBox: { enabled: false, color: '' },
}

function newImage(url: string): HomePageImage {
  return { id: crypto.randomUUID(), url, x: 110, y: 250, width: 160, height: 160, flipped: false }
}

const TRANSITIONS = [
  { id: 'slide',    name: 'Deslizar',    desc: 'Empuja hacia la tienda, como una app nativa' },
  { id: 'fade',     name: 'Desvanecer',  desc: 'Se desvanece suavemente hacia la tienda' },
  { id: 'zoom',     name: 'Acercar',     desc: 'Un zoom suave hacia adelante' },
  { id: 'slide-up', name: 'Subir',       desc: 'Todo se desliza hacia arriba' },
  { id: 'iris',     name: 'Apertura',    desc: 'Un circulo se abre revelando la tienda' },
  { id: 'flip',     name: 'Voltear',     desc: 'Un giro elegante en 3D' },
  { id: 'blur',     name: 'Enfocar',     desc: 'De borroso a nitido, como una camara' },
  { id: 'bounce',   name: 'Rebote',      desc: 'Un deslizar con un rebote juguetón al final' },
  { id: 'logo-morph', name: 'Logo', desc: 'Tu logo se desliza y se ubica en el encabezado de tu tienda' },
  { id: 'reveal', name: 'Bienvenida animada', desc: 'Pantalla negra elegante con el nombre del cliente letra por letra' },
] as const

const BG_PRESETS = ['#0F172A', '#7C3AED', '#111827', '#064E3B', '#7C2D12', '#1E1B4B']
const PILL_COLOR_PRESETS = ['#7C3AED', '#2563EB', '#DC2626', '#D97706', '#059669', '#DB2777', '#0F172A', '#64748B']
const TEXT_COLOR_PRESETS = ['#FFFFFF', '#0F172A', '#F1F5F9', '#7C3AED', '#FDE68A']
const INPUT_SHAPES = [
  { id: 'pill' as const,    name: 'Pill' },
  { id: 'square' as const,  name: 'Cuadrado' },
  { id: 'outline' as const, name: 'Con borde' },
]

function newPill(): HomePagePill {
  return { id: crypto.randomUUID(), label: '', url: '', color: '#7C3AED' }
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="cn-toggle">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="cn-toggle-track" />
    </label>
  )
}

// The welcome background can be a photo or a short looping video (told apart
// by extension, like product media)
const isVideo = (url?: string | null) => !!url && /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url)

// Downscales + re-encodes as JPEG so a high-resolution photo picked straight
// off a phone doesn't ship as a multi-MB background the splash screen has to
// fully download before it can paint. Falls back to the original file on any
// failure — never blocks the upload.
function compressImage(file: File, maxDim = 2400, quality = 0.82): Promise<File> {
  return new Promise(resolve => {
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') { resolve(file); return }
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
      const w = Math.round(img.width * scale)
      const h = Math.round(img.height * scale)
      const canvas = document.createElement('canvas')
      canvas.width = w; canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) { resolve(file); return }
      ctx.drawImage(img, 0, 0, w, h)
      canvas.toBlob(blob => {
        if (!blob || blob.size >= file.size) { resolve(file); return }
        resolve(new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }))
      }, 'image/jpeg', quality)
    }
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file) }
    img.src = url
  })
}

async function uploadFile(file: File, userId: string, folder: string) {
  const ext = file.name.split('.').pop()
  const path = `${folder}/${userId}-${Date.now()}.${ext}`
  const { error } = await supabase.storage.from('store-assets').upload(path, file, { upsert: true, contentType: file.type, cacheControl: '31536000' })
  if (error) throw error
  return supabase.storage.from('store-assets').getPublicUrl(path).data.publicUrl
}

const SIZE_LIMITS: Record<SelectableId, [number, number]> = {
  logo: [32, 260],
  title: [16, 56],
  subtitle: [10, 28],
  fields: [10, 22],
  button: [12, 26],
}

// The preview's screens. The stored sizes and photo positions are on a 380px
// phone; like the real page (StoreShell's splashScale) they grow on bigger
// screens, while the content stays a 420px column.
type PreviewDevice = 'mobile' | 'tablet' | 'tablet-h' | 'desktop'
const PV_DEVICES: Record<PreviewDevice, { w: number; h: number; border: number; radius: number }> = {
  mobile: { w: 380, h: 780, border: 10, radius: 44 },
  tablet: { w: 844, h: 1204, border: 12, radius: 30 },   // iPad, 820×1180
  'tablet-h': { w: 1204, h: 844, border: 12, radius: 30 }, // iPad sideways, 1180×820
  desktop: { w: 1296, h: 816, border: 8, radius: 14 },   // 1280×800
}
const pvInner = (d: PreviewDevice) => ({ w: PV_DEVICES[d].w - PV_DEVICES[d].border * 2, h: PV_DEVICES[d].h - PV_DEVICES[d].border * 2 })
// same as the real page: capped by the screen's height, never below phone size
const sizeScale = (d: PreviewDevice) => (d === 'mobile' ? 1 : Math.max(1, Math.min(pvInner(d).w / 380, pvInner(d).h / 780)))
// …with the photos keeping their arrangement, centered
const photoOffset = (d: PreviewDevice) => (d === 'mobile' ? 0 : (pvInner(d).w - 380 * sizeScale(d)) / 2)

function ResizeHandle({ onDrag }: { onDrag: (delta: number) => void }) {
  function handlePointerDown(e: React.PointerEvent) {
    e.stopPropagation()
    e.preventDefault()
    const startX = e.clientX
    const startY = e.clientY
    function onMove(ev: PointerEvent) {
      onDrag(((ev.clientX - startX) + (ev.clientY - startY)) / 2)
    }
    function onUp() {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }
  return (
    <div
      onPointerDown={handlePointerDown}
      style={{
        position: 'absolute', right: -9, bottom: -9, width: 16, height: 16,
        borderRadius: '50%', background: 'var(--lyte-navy)', border: '2px solid white',
        cursor: 'nwse-resize', boxShadow: '0 2px 6px rgba(0,0,0,0.35)', zIndex: 6,
      }}
    />
  )
}

function ResizeHandleXY({ onDrag }: { onDrag: (dx: number, dy: number) => void }) {
  function handlePointerDown(e: React.PointerEvent) {
    e.stopPropagation()
    e.preventDefault()
    const startX = e.clientX
    const startY = e.clientY
    function onMove(ev: PointerEvent) {
      onDrag(ev.clientX - startX, ev.clientY - startY)
    }
    function onUp() {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }
  return (
    <div
      onPointerDown={handlePointerDown}
      style={{
        position: 'absolute', right: -9, bottom: -9, width: 16, height: 16,
        borderRadius: '50%', background: 'var(--lyte-navy)', border: '2px solid white',
        cursor: 'nwse-resize', boxShadow: '0 2px 6px rgba(0,0,0,0.35)', zIndex: 6,
      }}
    />
  )
}

const photoIconBtnStyle: React.CSSProperties = {
  width: 24, height: 24, borderRadius: '50%', border: '2px solid white',
  background: '#1E1E2E', color: 'white', fontSize: 13, lineHeight: 1,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  cursor: 'pointer', boxShadow: '0 2px 6px rgba(0,0,0,0.35)', padding: 0,
}

function PhotoItem({
  img, selected, onSelect, onUpdate, onRemove, k, ox, dragScale,
}: {
  img: HomePageImage
  /** the screen's size multiplier / on-screen px per stored px */
  k: number
  ox: number
  dragScale: number
  selected: boolean
  onSelect: () => void
  onUpdate: (patch: Partial<HomePageImage>) => void
  onRemove: () => void
}) {
  function handlePointerDown(e: React.PointerEvent) {
    e.stopPropagation()
    onSelect()
    const startX = e.clientX
    const startY = e.clientY
    const startPosX = img.x
    const startPosY = img.y
    function onMove(ev: PointerEvent) {
      onUpdate({ x: Math.round(startPosX + (ev.clientX - startX) / dragScale), y: Math.round(startPosY + (ev.clientY - startY) / dragScale) })
    }
    function onUp() {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  function startResize() {
    const startW = img.width
    const startH = img.height
    return (dx: number, dy: number) => onUpdate({
      width: Math.max(30, Math.round(startW + dx / dragScale)),
      height: Math.max(30, Math.round(startH + dy / dragScale)),
    })
  }

  return (
    <div
      onPointerDown={handlePointerDown}
      onClick={e => e.stopPropagation()}
      style={{
        position: 'absolute', left: ox + img.x * k, top: img.y * k, width: img.width * k, height: img.height * k,
        pointerEvents: 'auto', cursor: 'move',
        outline: selected ? '2px dashed var(--lyte-navy)' : 'none', outlineOffset: 3,
      }}
    >
      <img
        src={img.url} alt="" draggable={false}
        style={{
          width: '100%', height: '100%', objectFit: 'cover', borderRadius: 10,
          boxShadow: '0 8px 24px rgba(0,0,0,0.25)', display: 'block',
          transform: img.flipped ? 'scaleX(-1)' : undefined,
          userSelect: 'none', pointerEvents: 'none',
        }}
      />
      {selected && (
        <>
          <div style={{ position: 'absolute', top: -14, right: -14, display: 'flex', gap: 4 }}>
            <button
              type="button" title="Voltear"
              onPointerDown={e => e.stopPropagation()}
              onClick={e => { e.stopPropagation(); onUpdate({ flipped: !img.flipped }) }}
              style={photoIconBtnStyle}
            >⇋</button>
            <button
              type="button" title="Eliminar"
              onPointerDown={e => e.stopPropagation()}
              onClick={e => { e.stopPropagation(); onRemove() }}
              style={{ ...photoIconBtnStyle, background: '#DC2626' }}
            >×</button>
          </div>
          <ResizeHandleXY onDrag={startResize()} />
        </>
      )}
    </div>
  )
}

function SplashPreview({
  config, storeName, logoUrl, selected, onSelect, onResize,
  images, selectedImageId, onSelectImage, onUpdateImage, onRemoveImage, device, fitScale, serviceStep, newStepsStep,
}: {
  config: HomePageConfig; storeName: string; logoUrl: string | null
  /** Show the eat in / take away step instead of the welcome content */
  serviceStep: boolean
  /** Show the kiosk's new-customer step 1 instead of the welcome content */
  newStepsStep: boolean
  device: PreviewDevice
  /** how much the whole preview is shrunk to fit */
  fitScale: number
  selected: SelectableId | null
  onSelect: (id: SelectableId | null) => void
  onResize: (id: SelectableId, size: number) => void
  images: HomePageImage[]
  selectedImageId: string | null
  onSelectImage: (id: string | null) => void
  onUpdateImage: (id: string, patch: Partial<HomePageImage>) => void
  onRemoveImage: (id: string) => void
}) {
  const frame = PV_DEVICES[device]
  const k = sizeScale(device)
  const dragScale = k * fitScale

  function startResize(id: SelectableId) {
    const [min, max] = SIZE_LIMITS[id]
    const startSize = config.elementSizes[id]
    return (delta: number) => onResize(id, Math.min(max, Math.max(min, Math.round(startSize + delta / dragScale))))
  }

  function selectableStyle(id: SelectableId, extraOffset = 4): React.CSSProperties {
    return {
      position: 'relative', display: 'inline-block', cursor: 'pointer',
      outline: selected === id ? '2px dashed var(--lyte-navy)' : 'none',
      outlineOffset: extraOffset,
      pointerEvents: 'auto',
    }
  }

  const sizes = config.elementSizes

  return (
    <div
      onClick={() => { onSelect(null); onSelectImage(null) }}
      style={{
        width: frame.w, height: frame.h, flexShrink: 0,
        border: `${frame.border}px solid #1E1E2E`, borderRadius: frame.radius,
        boxShadow: '0 30px 80px rgba(0,0,0,0.3)',
        overflow: 'hidden',
        display: 'flex', flexDirection: 'column',
        background: config.imageUrl && !isVideo(config.imageUrl)
          ? `linear-gradient(rgba(15,23,42,0.25), rgba(15,23,42,0.55)), url(${config.imageUrl}) center/cover no-repeat`
          : config.bgColor,
        position: 'relative',
      }}
    >
      {isVideo(config.imageUrl) && (
        <>
          <video src={config.imageUrl!} autoPlay muted loop playsInline style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', zIndex: 0, pointerEvents: 'none' }} />
          <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(rgba(15,23,42,0.25), rgba(15,23,42,0.55))', zIndex: 0, pointerEvents: 'none' }} />
        </>
      )}
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 0 }}>
        {images.map(img => (
          <PhotoItem
            key={img.id} img={img} selected={selectedImageId === img.id}
            k={k} ox={photoOffset(device)} dragScale={dragScale}
            onSelect={() => onSelectImage(img.id)}
            onUpdate={patch => onUpdateImage(img.id, patch)}
            onRemove={() => onRemoveImage(img.id)}
          />
        ))}
      </div>
      {device !== 'desktop' && (
        <div style={{ position: 'absolute', top: 14, left: 26, right: 26, display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 1 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'white' }}>9:41</span>
          <span style={{ fontSize: 12, color: 'white' }}>●●●</span>
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: device === 'mobile' ? '40px 30px' : '40px max(24px, calc((100% - 420px) / 2))', textAlign: 'center', position: 'relative', zIndex: 1, pointerEvents: 'none' , ...(config.buttonPosition === 'bottom' ? { paddingBottom: 70 + sizes.button * k * 3.6 } : {}) }}>

        {logoUrl && config.showLogo && (
          <div
            onClick={e => { e.stopPropagation(); onSelect('logo') }}
            style={{ ...selectableStyle('logo'), marginBottom: 22, borderRadius: 14 }}
          >
            <img src={logoUrl} alt="" style={{ width: sizes.logo * k, height: sizes.logo * k, objectFit: 'contain', display: 'block', filter: 'drop-shadow(0 4px 14px rgba(0,0,0,0.28))' }} />
            {selected === 'logo' && <ResizeHandle onDrag={startResize('logo')} />}
          </div>
        )}

        {newStepsStep ? (() => {
          const box = config.newStepsBox.enabled ? (config.newStepsBox.color || config.buttonColor || '#7C3AED') : null
          const th = box ? boxTheme(box) : null
          const text = th ? th.text : 'white'
          const inputC = th ? th.text : (config.inputTextColor || '#FFFFFF')
          const inputB = th ? th.text : (config.inputBgColor || '#FFFFFF')
          return (
            <div style={{
              width: '100%', boxSizing: 'border-box', textAlign: 'center',
              ...(box ? { background: box, borderRadius: 24 * k, padding: `${26 * k}px ${22 * k}px ${22 * k}px`, boxShadow: '0 18px 44px rgba(0,0,0,0.28)' } : {}),
            }}>
              <div style={{ fontSize: 10 * k, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: text, opacity: 0.75 }}>Eres nuevo por aquí · Paso 1 de 2</div>
              <div style={{ fontSize: 24 * k, fontWeight: 800, color: text, margin: `${6 * k}px 0 ${12 * k}px`, letterSpacing: '-0.02em' }}>¿Cómo te llamas?</div>
              <div style={{ display: 'flex', gap: 5 * k, marginBottom: 16 * k }}>
                {[0, 1].map(i => <div key={i} style={{ flex: 1, height: 5 * k, borderRadius: 100, background: i === 0 ? (th ? th.text : (config.buttonColor || '#7C3AED')) : `color-mix(in srgb, ${text} 22%, transparent)` }} />)}
              </div>
              <div style={{
                padding: `${13 * k}px ${16 * k}px`, borderRadius: 100, fontSize: 17 * k, fontWeight: 600,
                background: `color-mix(in srgb, ${inputB} 12%, transparent)`, border: `1px solid color-mix(in srgb, ${inputB} 20%, transparent)`,
                color: `color-mix(in srgb, ${inputC} 55%, transparent)`,
              }}>Tu nombre y apellido</div>
              <div style={{ display: 'flex', gap: 8 * k, marginTop: 16 * k }}>
                <div style={{ padding: `${11 * k}px ${18 * k}px`, borderRadius: 100, border: `1.5px solid ${th ? th.line : 'rgba(255,255,255,0.35)'}`, color: text, fontSize: 13 * k, fontWeight: 700 }}>Atrás</div>
                <div style={{ flex: 1, padding: `${11 * k}px 0`, borderRadius: 100, fontSize: 14 * k, fontWeight: 700,
                  background: th ? th.nextBg : (config.buttonColor || '#7C3AED'), color: th ? th.nextText : 'white' }}>Siguiente →</div>
              </div>
            </div>
          )
        })() : serviceStep ? (
          <div style={{ width: '100%' }}>
            <div style={{ fontSize: 22 * k, fontWeight: 800, color: 'white', letterSpacing: '-0.02em', lineHeight: 1.2, marginBottom: 18 * k }}>
              ¿Para comer aquí o para llevar?
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              {[
                { label: 'Comer aquí', icon: <path d="M7 2v7a2 2 0 0 0 2 2v11M5 2v5M9 2v5M17 2c-2 1-3 4-3 7 0 2 1 3 3 3v10" /> },
                { label: 'Para llevar', icon: <><path d="M5 8h14l1 13H4L5 8Z" /><path d="M9 11V6a3 3 0 0 1 6 0v5" /></> },
              ].map(o => (
                <div key={o.label} style={{
                  flex: 1, minHeight: 112, padding: '14px 6px', borderRadius: 18, boxSizing: 'border-box',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8,
                  fontSize: 14, fontWeight: 700, color: config.inputTextColor || '#FFFFFF',
                  background: `color-mix(in srgb, ${config.inputBgColor || '#FFFFFF'} 12%, transparent)`,
                  border: `1.5px solid color-mix(in srgb, ${config.inputBgColor || '#FFFFFF'} 28%, transparent)`,
                }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="30" height="30">{o.icon}</svg>
                  {o.label}
                </div>
              ))}
            </div>
            <div style={{ marginTop: 16, fontSize: 13, fontWeight: 600, color: 'rgba(255,255,255,0.75)' }}>Atrás</div>
          </div>
        ) : (<>
        <div
          onClick={e => { e.stopPropagation(); onSelect('title') }}
          style={{ ...selectableStyle('title'), marginBottom: 10 }}
        >
          <div style={{ fontSize: sizes.title * k, fontWeight: 800, color: 'white', letterSpacing: '-0.03em', lineHeight: 1.15 }}>
            {config.title || storeName || 'Tu tienda'}
          </div>
          {selected === 'title' && <ResizeHandle onDrag={startResize('title')} />}
        </div>

        {config.subtitle && (
          <div
            onClick={e => { e.stopPropagation(); onSelect('subtitle') }}
            style={{ ...selectableStyle('subtitle'), marginBottom: 26 }}
          >
            <div style={{ fontSize: sizes.subtitle * k, color: 'rgba(255,255,255,0.75)', lineHeight: 1.5 }}>
              {config.subtitle}
            </div>
            {selected === 'subtitle' && <ResizeHandle onDrag={startResize('subtitle')} />}
          </div>
        )}

        {config.collectCustomerData && (
          <div
            onClick={e => { e.stopPropagation(); onSelect('fields') }}
            style={{
              ...selectableStyle('fields', 8), width: '100%', display: 'flex', flexDirection: 'column', gap: 8,
              marginBottom: 14, borderRadius: 8,
            }}
          >
            {['Tu cedula de identidad', config.customerFields.name && 'Tu nombre completo', config.customerFields.phone && 'Tu telefono', config.customerFields.address && 'Tu direccion']
              .filter((v): v is string => !!v)
              .map(placeholder => (
                <div key={placeholder} style={{
                  width: '100%', boxSizing: 'border-box',
                  background: config.inputShape === 'outline' ? 'transparent' : `color-mix(in srgb, ${config.inputBgColor || '#FFFFFF'} 12%, transparent)`,
                  border: config.inputShape === 'outline'
                    ? `1.5px solid color-mix(in srgb, ${config.inputBgColor || '#FFFFFF'} 65%, transparent)`
                    : `1px solid color-mix(in srgb, ${config.inputBgColor || '#FFFFFF'} 20%, transparent)`,
                  borderRadius: config.inputShape === 'square' ? 4 : config.inputShape === 'outline' ? 10 : 100,
                  padding: `${sizes.fields}px ${sizes.fields * 1.4}px`, fontSize: sizes.fields,
                  color: `color-mix(in srgb, ${config.inputTextColor || '#FFFFFF'} 55%, transparent)`,
                }}>
                  {placeholder}
                </div>
              ))}
            {selected === 'fields' && <ResizeHandle onDrag={startResize('fields')} />}
          </div>
        )}

        <div
          onClick={e => { e.stopPropagation(); onSelect('button') }}
          style={{
            ...selectableStyle('button', 6), borderRadius: 100,
            ...(config.buttonPosition === 'bottom' ? { position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: 50, zIndex: 2, whiteSpace: 'nowrap' } : {}),
          }}
        >
          <div style={{
            background: config.buttonColor || '#7C3AED', color: 'white', fontSize: sizes.button * k, fontWeight: 700,
            padding: `${sizes.button * k}px ${sizes.button * k * 2.67}px`, borderRadius: 100,
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          }}>
            <span>{config.buttonLabel || 'Empezar'}</span>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" width={sizes.button * k * 1.07} height={sizes.button * k * 1.07}>
              <path d="M4 10h12M12 5l5 5-5 5" />
            </svg>
          </div>
          {selected === 'button' && <ResizeHandle onDrag={startResize('button')} />}
        </div>
        {config.pills.filter(p => p.label.trim()).length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14, width: '100%' }}>
            {config.pills.filter(p => p.label.trim()).map(p => (
              <div key={p.id} style={{
                background: 'rgba(255,255,255,0.12)', border: `1.5px solid ${p.color}`, color: 'white',
                fontSize: 12, fontWeight: 600, padding: '9px 22px', borderRadius: 100,
              }}>
                {p.label}
              </div>
            ))}
          </div>
        )}
        </>)}
      </div>
      {config.whatsappBtn && (
        <div aria-hidden="true" style={{
          position: 'absolute', right: 14, bottom: 40, zIndex: 3, width: 40, height: 40, borderRadius: '50%',
          background: '#25D366', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: '0 4px 14px rgba(37,211,102,0.4)',
        }}>
          <svg viewBox="0 0 24 24" fill="currentColor" width="22" height="22"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" /></svg>
        </div>
      )}
      <PoweredByBadge isLight={!config.imageUrl && isLightColor(config.bgColor || '#0F172A')} />
    </div>
  )
}

function PoweredByBadge({ isLight }: { isLight: boolean }) {
  const colors = poweredByColors(isLight)
  return (
    <div style={{
      position: 'absolute', left: 0, right: 0, bottom: 14, zIndex: 3,
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
      fontSize: 11, letterSpacing: '0.02em', color: colors.text,
      fontFamily: 'var(--font-geist-sans), sans-serif',
    }}>
      <span>Powered by</span>
      <span role="img" aria-label="Lyte app" style={{ display: 'block', width: 46, height: 22, background: colors.strong, WebkitMask: 'url(/brand/lyte-wordmark-white.png) center / contain no-repeat', mask: 'url(/brand/lyte-wordmark-white.png) center / contain no-repeat' }} />
    </div>
  )
}

const REVEAL_PREVIEW_NAME = 'Ana'

function RevealPreview({ config, storeName, logoUrl, device }: { config: HomePageConfig; storeName: string; logoUrl: string | null; device: PreviewDevice }) {
  const frame = PV_DEVICES[device]
  const rv = config.reveal
  const font = revealFontStack(rv.fontFamily)
  const letters = REVEAL_PREVIEW_NAME.split('')

  useEffect(() => { loadRevealFont(rv.fontFamily) }, [rv.fontFamily])

  return (
    <div
      style={{
        width: frame.w, height: frame.h, flexShrink: 0,
        border: `${frame.border}px solid #1E1E2E`, borderRadius: frame.radius,
        boxShadow: '0 30px 80px rgba(0,0,0,0.3)',
        overflow: 'hidden',
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        position: 'relative', textAlign: 'center', padding: '40px 24px',
        background: rv.bgColor || '#111111',
      }}
    >
      {device !== 'desktop' && (
        <div style={{ position: 'absolute', top: 14, left: 26, right: 26, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'white' }}>9:41</span>
          <span style={{ fontSize: 12, color: 'white' }}>●●●</span>
        </div>
      )}

      <div
        style={{
          fontFamily: font ?? "var(--font-fraunces), serif", fontStyle: 'italic', fontSize: 20,
          color: `color-mix(in srgb, ${rv.accentColor || '#A8A196'} 80%, white 20%)`,
          marginBottom: 22,
        }}
      >
        {rv.greeting || 'Bienvenido'}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.02em', marginBottom: 22 }}>
        {letters.map((char, i) => (
          <span
            key={i}
            style={{
              display: 'inline-block', whiteSpace: 'pre',
              fontFamily: font ?? "var(--font-fraunces), serif", fontWeight: 500,
              // the real page's clamp(40px, 12vw, 88px): tops out on big screens
              fontSize: device === 'mobile' ? 56 : 88, lineHeight: 1, color: rv.nameColor || '#FAF9F7',
            }}
          >
            {char}
          </span>
        ))}
      </div>

      <div style={{
        width: 64, height: 1, marginBottom: 22,
        background: `color-mix(in srgb, ${rv.accentColor || '#A8A196'} 80%, black 20%)`,
      }} />

      {rv.logoInsteadOfText && logoUrl ? (
        <img src={logoUrl} alt="" style={{ height: 64, width: 'auto', maxWidth: 220, objectFit: 'contain' }} />
      ) : (
        <div style={{
          fontFamily: font ?? "var(--font-geist-sans), sans-serif", fontSize: 15, letterSpacing: '0.14em',
          textTransform: 'uppercase', color: rv.accentColor || '#A8A196',
        }}>
          {rv.subtitlePrefix || 'a'} {storeName || 'tu tienda'}
        </div>
      )}

      {rv.showSkip && (
        <div style={{
          position: 'absolute', bottom: 32, right: 36,
          fontFamily: font ?? "var(--font-geist-sans), sans-serif", fontSize: 12,
          letterSpacing: '0.08em', textTransform: 'uppercase',
          color: `color-mix(in srgb, ${rv.accentColor || '#A8A196'} 85%, black 15%)`,
        }}>
          {rv.skipLabel || 'Saltar →'}
        </div>
      )}
      <PoweredByBadge isLight={isLightColor(rv.bgColor || '#111111')} />
    </div>
  )
}

export default function InicioPage() {
  const { user } = useAuth()
  const { storeId } = useDashboardStore()
  const [config, setConfig] = useState<HomePageConfig>(DEFAULTS)
  const [baseConfig, setBaseConfig] = useState<Record<string, unknown>>({})
  const [storeName, setStoreName] = useState('')
  const [storeWhatsapp, setStoreWhatsapp] = useState<string | null>(null)
  const [logoUrl, setLogoUrl] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const logoFileRef = useRef<HTMLInputElement>(null)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const photoFileRef = useRef<HTMLInputElement>(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [selectedEl, setSelectedEl] = useState<SelectableId | null>(null)
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null)
  const [previewView, setPreviewView] = useState<'splash' | 'service' | 'newsteps' | 'reveal'>('splash')
  const [pvDevice, setPvDevice] = useState<PreviewDevice>('mobile')
  // width of the preview column, to fit the iPad / desktop screens in it
  const pvColRef = useRef<HTMLDivElement>(null)
  const [pvColW, setPvColW] = useState(0)
  useEffect(() => {
    const el = pvColRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setPvColW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Phone held upright: laid out like the Vitrina editor (miniature preview
  // on top, section icons at the bottom, the picked section in a sheet)
  const [vp, setVp] = useState({ w: 0, h: 0 })
  const [mSec, setMSec] = useState<string | null>(null)
  useEffect(() => {
    const read = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    read()
    window.addEventListener('resize', read)
    return () => window.removeEventListener('resize', read)
  }, [])
  const phoneLayout = vp.w > 0 && vp.w <= 800 && vp.h > vp.w

  // What's stored, for the "unsaved changes" notice (Cancelar puts it back)
  const [savedConfig, setSavedConfig] = useState<HomePageConfig | null>(null)
  const [justSaved, setJustSaved] = useState(false)
  const hasUnsaved = !!savedConfig && stableJson(config) !== stableJson(savedConfig)

  useEffect(() => {
    if (!storeId) return
    supabase
      .from('stores')
      .select('name,logo_url,whatsapp,template_config')
      .eq('id', storeId)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return
        setStoreName(data.name ?? '')
        setStoreWhatsapp(data.whatsapp ?? null)
        setLogoUrl(data.logo_url ?? null)
        const cfg = (data.template_config ?? {}) as Record<string, unknown>
        setBaseConfig(cfg)
        let loaded = DEFAULTS
        if (cfg.homePage) {
          const hp = cfg.homePage as Partial<HomePageConfig>
          loaded = {
            ...DEFAULTS, ...hp,
            customerFields: { ...DEFAULTS.customerFields, ...(hp.customerFields ?? {}) },
            inactivityTimeout: { ...DEFAULTS.inactivityTimeout, ...(hp.inactivityTimeout ?? {}) },
            orderReturnTimeout: { ...DEFAULTS.orderReturnTimeout, ...(hp.orderReturnTimeout ?? {}) },
            elementSizes: { ...DEFAULTS.elementSizes, ...(hp.elementSizes ?? {}) },
            reveal: { ...DEFAULTS.reveal, ...(hp.reveal ?? {}) },
            newStepsBox: { ...DEFAULTS.newStepsBox, ...(hp.newStepsBox ?? {}) },
          }
        }
        setConfig(loaded)
        setSavedConfig(loaded)
      })
  }, [storeId])

  function set<K extends keyof HomePageConfig>(key: K, value: HomePageConfig[K]) {
    setConfig(c => ({ ...c, [key]: value }))
  }

  function addPill() {
    setConfig(c => ({ ...c, pills: [...c.pills, newPill()] }))
  }
  function updatePill(id: string, patch: Partial<HomePagePill>) {
    setConfig(c => ({ ...c, pills: c.pills.map(p => p.id === id ? { ...p, ...patch } : p) }))
  }
  function removePill(id: string) {
    setConfig(c => ({ ...c, pills: c.pills.filter(p => p.id !== id) }))
  }

  function setField<K extends keyof CustomerFields>(key: K, value: boolean) {
    setConfig(c => ({ ...c, customerFields: { ...c.customerFields, [key]: value } }))
  }

  function setInactivity<K extends keyof InactivityTimeout>(key: K, value: InactivityTimeout[K]) {
    setConfig(c => ({ ...c, inactivityTimeout: { ...c.inactivityTimeout, [key]: value } }))
  }
  function setOrderReturn<K extends keyof OrderReturnTimeout>(key: K, value: OrderReturnTimeout[K]) {
    setConfig(c => ({ ...c, orderReturnTimeout: { ...c.orderReturnTimeout, [key]: value } }))
  }

  function setElementSize(id: SelectableId, size: number) {
    setConfig(c => ({ ...c, elementSizes: { ...c.elementSizes, [id]: size } }))
  }

  function setReveal<K extends keyof RevealConfig>(key: K, value: RevealConfig[K]) {
    setConfig(c => ({ ...c, reveal: { ...c.reveal, [key]: value } }))
  }

  function addImage(url: string) {
    const img = newImage(url)
    setConfig(c => ({ ...c, images: [...c.images, img] }))
    setSelectedImageId(img.id)
  }
  function updateImage(id: string, patch: Partial<HomePageImage>) {
    setConfig(c => ({ ...c, images: c.images.map(im => im.id === id ? { ...im, ...patch } : im) }))
  }
  function removeImage(id: string) {
    setConfig(c => ({ ...c, images: c.images.filter(im => im.id !== id) }))
    setSelectedImageId(sel => sel === id ? null : sel)
  }

  // The welcome page's own logo. PNG / SVG / WebP / GIF go up as they are,
  // so a logo keeps its transparent background; only photos get compressed.
  async function handleLogoUpload(e: { target: { files: FileList | null; value?: string } }) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !user) return
    if (!file.type.startsWith('image/')) { setError('El logo tiene que ser una imagen.'); return }
    setUploadingLogo(true)
    try {
      const f = file.type === 'image/jpeg' ? await compressImage(file) : file
      set('logoUrl', await uploadFile(f, user.id, 'homepage-logo'))
    } catch { setError('No se pudo subir el logo.') }
    setUploadingLogo(false)
  }

  async function handleUpload(e: { target: { files: FileList | null } }) {
    const file = e.target.files?.[0]
    if (!file || !user) return
    setUploading(true)
    if (file.type.startsWith('video/')) {
      if (file.size > 30_000_000) { setError('El video pesa más de 30 MB. Usa uno más corto o comprimido.'); setUploading(false); return }
      // so it starts playing right away instead of after the whole file
      try { set('imageUrl', await uploadFile(await fastStart(file), user.id, 'homepage')) }
      catch { setError('No se pudo subir el video.') }
      setUploading(false)
      return
    }
    try { set('imageUrl', await uploadFile(await compressImage(file), user.id, 'homepage')) }
    catch { setError('No se pudo subir la imagen.') }
    setUploading(false)
  }

  async function handlePhotoUpload(e: { target: { files: FileList | null; value?: string } }) {
    const file = e.target.files?.[0]
    if (!file || !user) return
    setUploadingPhoto(true)
    try { addImage(await uploadFile(file, user.id, 'homepage-photos')) }
    catch { setError('No se pudo subir la foto.') }
    setUploadingPhoto(false)
    if (photoFileRef.current) photoFileRef.current.value = ''
  }

  async function save(e: { preventDefault(): void }) {
    e.preventDefault()
    if (!storeId) return
    setError(''); setSuccess(false); setSaving(true)
    const template_config = { ...baseConfig, homePage: config }
    const { error: err } = await supabase.from('stores').update({ template_config }).eq('id', storeId)
    if (err) setError(err.message)
    else {
      setSuccess(true)
      setBaseConfig(template_config)
      setSavedConfig(config)
      setJustSaved(true); setTimeout(() => setJustSaved(false), 2000)
    }
    setSaving(false)
  }

  return (
    <div className={`cn-page${phoneLayout ? ' cn-co-m' : ''}`} style={{ maxWidth: 'none' }} data-sec={mSec ?? 'none'}>
      <div className="cn-header">
        <div className="cn-title">Pagina de inicio</div>
        <div className="cn-desc">Una pantalla de bienvenida que se muestra antes de tu tienda, con un boton para entrar.</div>
      </div>

      <div className="cn-inicio-split" style={{ display: 'flex', gap: 0, alignItems: 'flex-start', position: 'relative' }} onClick={() => { setSelectedEl(null); setSelectedImageId(null) }}>

        <div className="cn-inicio-preview-col" ref={pvColRef} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, position: 'sticky', top: 24, padding: '4px 24px 24px 0' }}>
          <div className="cn-inicio-preview-hint" style={{ fontSize: 11, fontWeight: 600, color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
            {previewView === 'reveal'
              ? 'Vista previa de la bienvenida animada'
              : previewView === 'service' && config.askServiceType
                ? 'Vista previa de la pregunta'
                : previewView === 'newsteps' && config.collectCustomerData
                ? 'Vista previa del cliente nuevo en el kiosko (paso 1)'
                : 'Vista previa · toca un elemento y arrastra su esquina para redimensionar'}
          </div>

          <div className="cn-device-switch" onClick={e => e.stopPropagation()}>
            {([
              { id: 'mobile', label: 'Teléfono', icon: <><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></> },
              { id: 'tablet', label: 'iPad vertical', icon: <><rect x="4" y="2" width="16" height="20" rx="2" /><path d="M12 18h.01" /></> },
              { id: 'tablet-h', label: 'iPad horizontal', icon: <><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M18 12h.01" /></> },
              { id: 'desktop', label: 'Computadora', icon: <><rect x="3" y="4" width="18" height="12" rx="1.5" /><path d="M8 20h8M12 16v4" /></> },
            ] as const).map(d => (
              <button key={d.id} type="button" title={d.label} aria-label={d.label}
                className={pvDevice === d.id ? 'on' : ''} onClick={() => setPvDevice(d.id)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{d.icon}</svg>
              </button>
            ))}
            <DesignScheduleBar storeId={storeId} variant="inline" />
          </div>

          {(config.transition === 'reveal' || config.askServiceType || config.collectCustomerData) && (
            <div className="cn-preview-tabs" onClick={e => e.stopPropagation()}>
              <button type="button" className={`cn-preview-tab${previewView === 'splash' ? ' active' : ''}`} onClick={() => setPreviewView('splash')}>
                Pantalla de inicio
              </button>
              {config.askServiceType && (
                <button type="button" className={`cn-preview-tab${previewView === 'service' ? ' active' : ''}`} onClick={() => setPreviewView('service')}>
                  Pregunta
                </button>
              )}
              {config.collectCustomerData && (
                <button type="button" className={`cn-preview-tab${previewView === 'newsteps' ? ' active' : ''}`} onClick={() => setPreviewView('newsteps')}>
                  Cliente nuevo
                </button>
              )}
              {config.transition === 'reveal' && (
                <button type="button" className={`cn-preview-tab${previewView === 'reveal' ? ' active' : ''}`} onClick={() => setPreviewView('reveal')}>
                  Bienvenida animada
                </button>
              )}
            </div>
          )}

          {(() => {
            const frame = PV_DEVICES[pvDevice]
            const tabs = config.transition === 'reveal' || config.askServiceType || config.collectCustomerData ? 44 : 0
            // shrink to fit: above the sheet on a phone; in the column on a
            // computer (the phone preview keeps its real size there)
            const fit = phoneLayout
              ? Math.min((vp.w - 32) * (pvDevice === 'mobile' ? 0.72 : 1) / frame.w, (vp.h - 72 - (mSec ? vp.h * 0.42 : 0) - 40 - tabs - 46) / frame.h)
              : pvDevice === 'mobile' ? 1 : Math.min(1, Math.max(120, pvColW - 28) / frame.w, Math.max(240, vp.h - 275 - tabs) / frame.h)
            const preview = previewView === 'reveal' && config.transition === 'reveal' ? (
              <RevealPreview config={config} storeName={storeName} logoUrl={config.logoUrl || logoUrl} device={pvDevice} />
            ) : (
              <SplashPreview
                config={config} storeName={storeName} logoUrl={config.logoUrl || logoUrl}
                device={pvDevice} fitScale={fit}
                serviceStep={previewView === 'service' && config.askServiceType}
                newStepsStep={previewView === 'newsteps' && config.collectCustomerData}
                selected={selectedEl} onSelect={setSelectedEl}
                onResize={setElementSize}
                images={config.images} selectedImageId={selectedImageId}
                onSelectImage={setSelectedImageId}
                onUpdateImage={updateImage} onRemoveImage={removeImage}
              />
            )
            if (fit === 1) return preview
            return (
              <div className="cn-co-stage" style={{ width: frame.w * fit, height: frame.h * fit }}>
                <div style={{ position: 'absolute', top: 0, left: 0, transform: `scale(${fit})`, transformOrigin: '0 0' }}>{preview}</div>
              </div>
            )
          })()}
        </div>

        <button
          type="button"
          className="cn-sidebar-toggle"
          onClick={e => { e.stopPropagation(); setSidebarOpen(o => !o) }}
          aria-label={sidebarOpen ? 'Cerrar panel' : 'Abrir panel'}
        >
          <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16" style={{ transform: sidebarOpen ? 'none' : 'rotate(180deg)' }}>
            <path fillRule="evenodd" d="M12.79 5.23a.75.75 0 01-.02 1.06L8.832 10l3.938 3.71a.75.75 0 11-1.04 1.08l-4.5-4.25a.75.75 0 010-1.08l4.5-4.25a.75.75 0 011.06.02z" clipRule="evenodd" />
          </svg>
        </button>

        <div className={`cn-sidebar${sidebarOpen ? ' open' : ''}`} onClick={e => e.stopPropagation()}>
          <form onSubmit={save}>

            <div className="cn-section" data-sec="on">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor"><path d="M10.707 2.293a1 1 0 00-1.414 0l-7 7a1 1 0 001.414 1.414L4 10.414V17a1 1 0 001 1h2a1 1 0 001-1v-2a1 1 0 011-1h2a1 1 0 011 1v2a1 1 0 001 1h2a1 1 0 001-1v-6.586l.293.293a1 1 0 001.414-1.414l-7-7z" /></svg>
                </div>
                <div>
                  <div className="cn-section-title">Activar pagina de inicio</div>
                  <div className="cn-section-sub">Se muestra una sola pantalla antes del catalogo, con un boton para empezar</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Mostrar pagina de inicio</div>
                    <div className="cn-toggle-hint">Si esta apagado, los clientes entran directo al catalogo</div>
                  </div>
                  <Toggle checked={config.enabled} onChange={v => set('enabled', v)} />
                </div>
                {config.enabled && (
                  <div className="cn-toggle-row">
                    <div className="cn-toggle-info">
                      <div className="cn-toggle-label">Preguntar si es para comer aquí o para llevar</div>
                      <div className="cn-toggle-hint">Ideal para restaurantes. Sale como un paso aparte después del botón de entrar, y lo verás en cada pedido</div>
                    </div>
                    <Toggle checked={config.askServiceType} onChange={v => { set('askServiceType', v); setPreviewView(v ? 'service' : 'splash') }} />
                  </div>
                )}
              </div>
            </div>

            <div className="cn-section" data-sec="customer">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" /></svg>
                </div>
                <div>
                  <div className="cn-section-title">Datos del cliente</div>
                  <div className="cn-section-sub">Pide la identidad del cliente antes de dejarlo entrar y autocompleta el checkout</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Pedir datos en la pagina de inicio</div>
                    <div className="cn-toggle-hint">El cliente debe ingresar su cedula (y los datos de abajo) para poder entrar. Si ya compro antes, se autocompletan solos.</div>
                  </div>
                  <Toggle checked={config.collectCustomerData} onChange={v => set('collectCustomerData', v)} />
                </div>
                {config.collectCustomerData && (
                  <>
                    <div className="cn-label" style={{ marginTop: 18, marginBottom: 8 }}>Color del texto de los campos</div>
                    <div className="cn-colors" style={{ marginBottom: 4 }}>
                      {TEXT_COLOR_PRESETS.map(c => (
                        <div key={c} className={`cn-color-swatch${config.inputTextColor === c ? ' selected' : ''}`}
                          style={{ background: c, border: '1px solid rgba(15,23,42,0.12)' }} onClick={() => set('inputTextColor', c)} />
                      ))}
                      <label
                        className="cn-color-custom"
                        style={{ background: TEXT_COLOR_PRESETS.includes(config.inputTextColor) ? undefined : config.inputTextColor }}
                      >
                        {TEXT_COLOR_PRESETS.includes(config.inputTextColor) ? '+' : null}
                        <input type="color" value={config.inputTextColor} onChange={e => set('inputTextColor', e.target.value)} />
                      </label>
                    </div>

                    <div className="cn-label" style={{ marginTop: 18, marginBottom: 8 }}>Color del fondo de los campos</div>
                    <div className="cn-colors" style={{ marginBottom: 4 }}>
                      {TEXT_COLOR_PRESETS.map(c => (
                        <div key={c} className={`cn-color-swatch${config.inputBgColor === c ? ' selected' : ''}`}
                          style={{ background: c, border: '1px solid rgba(15,23,42,0.12)' }} onClick={() => set('inputBgColor', c)} />
                      ))}
                      <label
                        className="cn-color-custom"
                        style={{ background: TEXT_COLOR_PRESETS.includes(config.inputBgColor) ? undefined : config.inputBgColor }}
                      >
                        {TEXT_COLOR_PRESETS.includes(config.inputBgColor) ? '+' : null}
                        <input type="color" value={config.inputBgColor} onChange={e => set('inputBgColor', e.target.value)} />
                      </label>
                    </div>

                    <div className="cn-label" style={{ marginTop: 18, marginBottom: 8 }}>Forma de los campos</div>
                    <div className="cn-pill-row" style={{ marginBottom: 4 }}>
                      {INPUT_SHAPES.map(s => (
                        <button
                          key={s.id} type="button"
                          className={`cn-pill-btn${config.inputShape === s.id ? ' selected' : ''}`}
                          onClick={() => set('inputShape', s.id)}
                        >
                          {s.name}
                        </button>
                      ))}
                    </div>

                    <div className="cn-label" style={{ marginTop: 18, marginBottom: 4 }}>Datos obligatorios para entrar</div>
                    <div className="cn-toggle-row">
                      <div className="cn-toggle-info">
                        <div className="cn-toggle-label">Nombre completo</div>
                      </div>
                      <Toggle checked={config.customerFields.name} onChange={v => setField('name', v)} />
                    </div>
                    <div className="cn-toggle-row">
                      <div className="cn-toggle-info">
                        <div className="cn-toggle-label">Telefono</div>
                      </div>
                      <Toggle checked={config.customerFields.phone} onChange={v => setField('phone', v)} />
                    </div>
                    <div className="cn-toggle-row">
                      <div className="cn-toggle-info">
                        <div className="cn-toggle-label">Direccion</div>
                      </div>
                      <Toggle checked={config.customerFields.address} onChange={v => setField('address', v)} />
                    </div>

                    <div className="cn-toggle-row" style={{ marginTop: 8 }}>
                      <div className="cn-toggle-info">
                        <div className="cn-toggle-label">Cuadro de color para el cliente nuevo (kiosko)</div>
                        <div className="cn-toggle-hint">En el modo kiosko, los pasos para registrar a un cliente nuevo salen dentro de un cuadro de este color</div>
                      </div>
                      <Toggle checked={config.newStepsBox.enabled} onChange={v => {
                        set('newStepsBox', { ...config.newStepsBox, enabled: v })
                        setPreviewView(v ? 'newsteps' : 'splash')
                      }} />
                    </div>
                    {config.newStepsBox.enabled && (
                      <div className="cn-field" style={{ marginBottom: 0 }}>
                        <div className="cn-label">Color del cuadro</div>
                        <div className="cn-colors">
                          <div className={`cn-color-swatch${!config.newStepsBox.color ? ' selected' : ''}`} title="El color del boton"
                            style={{ background: config.buttonColor || '#7C3AED', outline: '2px dashed rgba(255,255,255,0.7)', outlineOffset: -6 }}
                            onClick={() => { set('newStepsBox', { ...config.newStepsBox, color: '' }); setPreviewView('newsteps') }} />
                          {PILL_COLOR_PRESETS.map(c => (
                            <div key={c} className={`cn-color-swatch${config.newStepsBox.color === c ? ' selected' : ''}`}
                              style={{ background: c }} onClick={() => { set('newStepsBox', { ...config.newStepsBox, color: c }); setPreviewView('newsteps') }} />
                          ))}
                          <label className="cn-color-custom"
                            style={{ background: config.newStepsBox.color && !PILL_COLOR_PRESETS.includes(config.newStepsBox.color) ? config.newStepsBox.color : undefined }}>
                            {config.newStepsBox.color && !PILL_COLOR_PRESETS.includes(config.newStepsBox.color) ? null : '+'}
                            <input type="color" value={config.newStepsBox.color || config.buttonColor || '#7C3AED'}
                              onChange={e => { set('newStepsBox', { ...config.newStepsBox, color: e.target.value }); setPreviewView('newsteps') }} />
                          </label>
                        </div>
                        <div className="cn-toggle-hint" style={{ marginTop: 6 }}>El primero usa el color de tu boton. Los textos y botones del cuadro se ajustan solos para que se lean bien.</div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="cn-section" data-sec="content">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M3 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 10a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 15a1 1 0 011-1h6a1 1 0 110 2H4a1 1 0 01-1-1z" clipRule="evenodd" /></svg>
                </div>
                <div>
                  <div className="cn-section-title">Contenido</div>
                  <div className="cn-section-sub">El titulo, subtitulo y texto del boton</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Mostrar logotipo</div>
                    <div className="cn-toggle-hint">Muestra un logo en la parte superior de la pantalla de inicio</div>
                  </div>
                  <Toggle checked={config.showLogo} onChange={v => set('showLogo', v)} />
                </div>
                {config.showLogo && (
                  <div className="cn-field" data-tour="inicio-logo">
                    <div className="cn-label">Logo de la pantalla de inicio</div>
                    <div className="cn-inicio-logo">
                      <button type="button" className="cn-inicio-logo-thumb" onClick={() => logoFileRef.current?.click()} disabled={uploadingLogo}
                        aria-label="Cambiar el logo de la pantalla de inicio">
                        {config.logoUrl || logoUrl
                          ? <img src={(config.logoUrl || logoUrl)!} alt="" />
                          : <span>Sin logo</span>}
                      </button>
                      <div className="cn-inicio-logo-actions">
                        <button type="button" className="cn-upload-btn" onClick={() => logoFileRef.current?.click()} disabled={uploadingLogo}>
                          {uploadingLogo ? 'Subiendo...' : config.logoUrl || logoUrl ? 'Cambiar logo' : 'Subir logo'}
                        </button>
                        {config.logoUrl && (
                          <button type="button" className="cn-inicio-logo-reset" onClick={() => set('logoUrl', null)}>
                            {logoUrl ? 'Usar el logo de la tienda' : 'Quitar logo'}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="cn-toggle-hint" style={{ marginTop: 8 }}>
                      {config.logoUrl ? 'Este logo es solo para la pantalla de inicio. Tu tienda sigue con su logo de siempre.' : 'Por ahora es el logo de tu tienda. Cámbialo si quieres uno distinto solo aquí.'}
                    </div>
                    <input ref={logoFileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleLogoUpload} />
                    <div className="cn-label" style={{ marginTop: 16 }}>Tamaño del logo</div>
                    <div className="cn-size-row">
                      <span>A</span>
                      <input type="range" min={SIZE_LIMITS.logo[0]} max={SIZE_LIMITS.logo[1]} step={2}
                        value={config.elementSizes.logo} onChange={e => setElementSize('logo', Number(e.target.value))}
                        aria-label="Tamaño del logo" />
                      <span style={{ fontSize: 18 }}>A</span>
                    </div>
                  </div>
                )}
                <div className="cn-field">
                  <div className="cn-label">Titulo</div>
                  <input className="cn-input" value={config.title} onChange={e => set('title', e.target.value)}
                    placeholder={storeName ? `Ej: Bienvenido a ${storeName}` : 'Ej: Bienvenido a tu tienda'} />
                </div>
                <div className="cn-field">
                  <div className="cn-label">Subtitulo</div>
                  <textarea className="cn-textarea" rows={2} value={config.subtitle} onChange={e => set('subtitle', e.target.value)}
                    placeholder="Ej: Los mejores productos, directo a tu puerta" />
                </div>
                <div className="cn-field">
                  <div className="cn-label">Texto del boton</div>
                  <input className="cn-input" value={config.buttonLabel} onChange={e => set('buttonLabel', e.target.value)}
                    placeholder="Empezar" maxLength={24} />
                </div>
                <div className="cn-field" style={{ marginBottom: 0 }}>
                  <div className="cn-label">Color del boton</div>
                  <div className="cn-colors">
                    {PILL_COLOR_PRESETS.map(c => (
                      <div key={c} className={`cn-color-swatch${config.buttonColor === c ? ' selected' : ''}`}
                        style={{ background: c }} onClick={() => set('buttonColor', c)} />
                    ))}
                    <label
                      className="cn-color-custom"
                      style={{ background: PILL_COLOR_PRESETS.includes(config.buttonColor) ? undefined : config.buttonColor }}
                    >
                      {PILL_COLOR_PRESETS.includes(config.buttonColor) ? '+' : null}
                      <input type="color" value={config.buttonColor} onChange={e => set('buttonColor', e.target.value)} />
                    </label>
                  </div>
                </div>
                <div className="cn-field" style={{ marginTop: 16, marginBottom: 0 }}>
                  <div className="cn-label">Tamaño del boton</div>
                  <div className="cn-size-row">
                    <span>A</span>
                    <input type="range" min={SIZE_LIMITS.button[0]} max={SIZE_LIMITS.button[1]} step={1}
                      value={config.elementSizes.button} onChange={e => setElementSize('button', Number(e.target.value))}
                      aria-label="Tamaño del boton" />
                    <span style={{ fontSize: 18 }}>A</span>
                  </div>
                  <div className="cn-toggle-hint" style={{ marginTop: 4 }}>Tambien puedes tocar el logo o el boton en la vista previa y arrastrar su esquina.</div>
                </div>
                <div className="cn-field" style={{ marginTop: 16, marginBottom: 0 }}>
                  <div className="cn-label">Posicion del boton</div>
                  <div className="cn-pill-row" role="group" aria-label="Posicion del boton">
                    {([
                      { id: 'content', label: 'Debajo del texto' },
                      { id: 'bottom', label: 'Abajo de la pantalla' },
                    ] as const).map(o => (
                      <button key={o.id} type="button" className={`cn-pill-btn${config.buttonPosition === o.id ? ' selected' : ''}`}
                        onClick={() => set('buttonPosition', o.id)}>
                        {o.label}
                      </button>
                    ))}
                  </div>
                  {config.buttonPosition === 'bottom' && config.collectCustomerData && (
                    <div className="cn-toggle-hint" style={{ marginTop: 6 }}>La barra para deslizar la cedula tambien va abajo.</div>
                  )}
                </div>
              </div>
            </div>

            <div className="cn-section" data-sec="links">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M12.586 4.586a2 2 0 112.828 2.828l-3 3a2 2 0 01-2.828 0 1 1 0 00-1.414 1.414 4 4 0 005.656 0l3-3a4 4 0 00-5.656-5.656l-1.5 1.5a1 1 0 101.414 1.414l1.5-1.5zm-5 5a2 2 0 012.828 0 1 1 0 101.414-1.414 4 4 0 00-5.656 0l-3 3a4 4 0 105.656 5.656l1.5-1.5a1 1 0 10-1.414-1.414l-1.5 1.5a2 2 0 11-2.828-2.828l3-3z" clipRule="evenodd" /></svg>
                </div>
                <div>
                  <div className="cn-section-title">Enlaces adicionales</div>
                  <div className="cn-section-sub">Pills con un nombre y un link, debajo del boton principal</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Boton de WhatsApp</div>
                    <div className="cn-toggle-hint">
                      {storeWhatsapp
                        ? 'Un botoncito verde en la esquina, para que te escriban por WhatsApp'
                        : 'Primero agrega el WhatsApp de tu tienda en Configuracion: sin numero el boton no sale'}
                    </div>
                  </div>
                  <Toggle checked={config.whatsappBtn} onChange={v => set('whatsappBtn', v)} />
                </div>
                {config.pills.length === 0 && (
                  <div style={{ fontSize: 13, color: '#94A3B8', marginBottom: 14 }}>Aun no has agregado ningun enlace.</div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {config.pills.map(pill => (
                    <div key={pill.id} style={{ border: '1px solid rgba(15,23,42,0.08)', borderRadius: 12, padding: 14, background: '#FAFAF9' }}>
                      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <input
                            className="cn-input" placeholder="Nombre del pill (ej: WhatsApp)"
                            value={pill.label} onChange={e => updatePill(pill.id, { label: e.target.value })}
                            maxLength={24}
                          />
                          <input
                            className="cn-input" placeholder="https://..."
                            value={pill.url} onChange={e => updatePill(pill.id, { url: e.target.value })}
                          />
                        </div>
                        <label style={{ width: 30, height: 30, borderRadius: '50%', overflow: 'hidden', border: '2px solid rgba(15,23,42,0.1)', cursor: 'pointer', flexShrink: 0, position: 'relative' }}>
                          <div style={{ position: 'absolute', inset: 0, background: pill.color, pointerEvents: 'none' }} />
                          <input type="color" value={pill.color} onChange={e => updatePill(pill.id, { color: e.target.value })}
                            style={{ opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }} />
                        </label>
                        <button type="button" onClick={() => removePill(pill.id)} style={{
                          width: 30, height: 30, borderRadius: 8, border: 'none', background: 'rgba(239,68,68,0.08)',
                          color: '#EF4444', cursor: 'pointer', flexShrink: 0, fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}>✕</button>
                      </div>
                    </div>
                  ))}
                </div>
                <button type="button" className="cn-upload-btn" style={{ marginTop: 14 }} onClick={addPill}>
                  + Agregar enlace
                </button>
              </div>
            </div>

            <div className="cn-section" data-sec="bg">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M4 3a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V5a2 2 0 00-2-2H4zm12 12H4l4-8 3 6 2-4 3 6z" clipRule="evenodd" /></svg>
                </div>
                <div>
                  <div className="cn-section-title">Fondo</div>
                  <div className="cn-section-sub">Una foto o un video de fondo, o un color solido</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-upload-row">
                  <div className="cn-upload-preview cn-upload-wide" onClick={() => fileRef.current?.click()}>
                    {config.imageUrl
                      ? isVideo(config.imageUrl)
                        ? <video src={config.imageUrl} autoPlay muted loop playsInline className="cn-upload-img" />
                        : <img src={config.imageUrl} alt="" className="cn-upload-img" />
                      : <div className="cn-upload-empty">🖼️<span>Foto o video</span></div>
                    }
                    <div className="cn-upload-overlay">{uploading ? '...' : '✎'}</div>
                  </div>
                  <div className="cn-upload-info">
                    <div className="cn-upload-title">Foto o video de fondo</div>
                    <div className="cn-upload-hint">Opcional. Foto vertical (800 × 1600 px) o un video corto MP4 de hasta 30 MB, que se repite sin sonido. Si no subes nada, se usa el color sólido.</div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" className="cn-upload-btn" onClick={() => fileRef.current?.click()} disabled={uploading}>
                        {uploading ? 'Subiendo...' : config.imageUrl ? 'Cambiar' : 'Subir foto o video'}
                      </button>
                      {config.imageUrl && (
                        <button type="button" className="cn-upload-btn" onClick={() => set('imageUrl', null)}>Quitar</button>
                      )}
                    </div>
                  </div>
                  <input ref={fileRef} type="file" accept="image/*,video/mp4,video/webm,video/quicktime" style={{ display: 'none' }} onChange={handleUpload} />
                </div>

                <div style={{ marginTop: 18 }}>
                  <div className="cn-label" style={{ marginBottom: 8 }}>Color solido</div>
                  <div className="cn-colors">
                    {BG_PRESETS.map(c => (
                      <div key={c} className={`cn-color-swatch${config.bgColor === c ? ' selected' : ''}`}
                        style={{ background: c }} onClick={() => set('bgColor', c)} />
                    ))}
                    <label
                      className="cn-color-custom"
                      style={{ background: BG_PRESETS.includes(config.bgColor) ? undefined : config.bgColor }}
                    >
                      {BG_PRESETS.includes(config.bgColor) ? '+' : null}
                      <input type="color" value={config.bgColor} onChange={e => set('bgColor', e.target.value)} />
                    </label>
                  </div>
                </div>
              </div>
            </div>

            <div className="cn-section" data-sec="photos">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M4 3a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V5a2 2 0 00-2-2H4zm2 3a1 1 0 100 2 1 1 0 000-2zm-1 8l3.5-4.5 2.5 3 3-4L17 15H5z" clipRule="evenodd" /></svg>
                </div>
                <div>
                  <div className="cn-section-title">Fotos</div>
                  <div className="cn-section-sub">Agrega fotos y arrastralas, redimensionalas o voltealas en la vista previa</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="cn-upload-btn" onClick={() => photoFileRef.current?.click()} disabled={uploadingPhoto}>
                    {uploadingPhoto ? 'Subiendo...' : '+ Subir foto'}
                  </button>
                  {logoUrl && (
                    <button type="button" className="cn-upload-btn" onClick={() => addImage(logoUrl)}>
                      + Agregar mi logo
                    </button>
                  )}
                  <input ref={photoFileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handlePhotoUpload} />
                </div>

                {config.images.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
                    {config.images.map(img => (
                      <div
                        key={img.id}
                        onClick={() => setSelectedImageId(img.id)}
                        style={{
                          position: 'relative', width: 56, height: 56, borderRadius: 10, overflow: 'hidden',
                          cursor: 'pointer', flexShrink: 0,
                          outline: selectedImageId === img.id ? '2px solid var(--lyte-navy)' : '1px solid rgba(15,23,42,0.09)',
                          outlineOffset: 2,
                        }}
                      >
                        <img src={img.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', transform: img.flipped ? 'scaleX(-1)' : undefined }} />
                        <button
                          type="button" title="Eliminar"
                          onClick={e => { e.stopPropagation(); removeImage(img.id) }}
                          style={{
                            position: 'absolute', top: -6, right: -6, width: 18, height: 18, borderRadius: '50%',
                            border: '2px solid white', background: '#DC2626', color: 'white', fontSize: 11, lineHeight: 1,
                            display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0,
                          }}
                        >×</button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="cn-toggle-hint" style={{ marginTop: 12 }}>
                  Selecciona una foto (aqui o en la vista previa) para arrastrarla, cambiar su tamaño desde la esquina o voltearla.
                </div>
              </div>
            </div>

            <div className="cn-section" data-sec="transition">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M4.293 15.707a1 1 0 010-1.414L14.586 4H10a1 1 0 110-2h7a1 1 0 011 1v7a1 1 0 11-2 0V5.414L5.707 15.707a1 1 0 01-1.414 0z" clipRule="evenodd" /></svg>
                </div>
                <div>
                  <div className="cn-section-title">Transicion</div>
                  <div className="cn-section-sub">Como pasa el cliente de la pagina de inicio a tu tienda</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-trans-grid">
                  {TRANSITIONS.map(tr => (
                    <div
                      key={tr.id}
                      className={`cn-trans-card${config.transition === tr.id ? ' selected' : ''}`}
                      onClick={() => set('transition', tr.id)}
                    >
                      <div className={`cn-trans-demo ${tr.id}`}>
                        {tr.id === 'logo-morph'
                          ? <div className="cn-trans-demo-logo" />
                          : tr.id === 'reveal'
                          ? (
                            <div className="cn-trans-demo-letters">
                              {[0, 1, 2, 3].map(i => <span key={i} style={{ animationDelay: `${i * 0.12}s` }} />)}
                            </div>
                          )
                          : <div className="cn-trans-demo-box" />
                        }
                      </div>
                      <div className="cn-trans-name">{tr.name}</div>
                      <div className="cn-trans-desc">{tr.desc}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {config.transition === 'reveal' && (
              <div className="cn-section" data-sec="reveal">
                <div className="cn-section-head">
                  <div className="cn-section-icon">
                    <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 2a1 1 0 01.967.744L14.146 15.2 17.5 13.134a1 1 0 11.998 1.732l-4.5 2.598a1 1 0 01-1.465-.744L10 7.8l-2.533 8.92a1 1 0 01-1.465.744l-4.5-2.598a1 1 0 11.998-1.732l3.354 2.066L9.033 2.744A1 1 0 0110 2z" clipRule="evenodd" /></svg>
                  </div>
                  <div>
                    <div className="cn-section-title">Bienvenida animada</div>
                    <div className="cn-section-sub">Personaliza la pantalla negra con el nombre del cliente letra por letra</div>
                  </div>
                </div>
                <div className="cn-section-body">
                  <div className="cn-field">
                    <div className="cn-label">Texto de saludo</div>
                    <input className="cn-input" value={config.reveal.greeting} onChange={e => setReveal('greeting', e.target.value)}
                      placeholder="Bienvenido" maxLength={30} />
                  </div>
                  {logoUrl && (
                    <div className="cn-toggle-row">
                      <div className="cn-toggle-info">
                        <div className="cn-toggle-label">Mostrar el logo en vez del texto</div>
                        <div className="cn-toggle-hint">Reemplaza &quot;{config.reveal.subtitlePrefix || 'a'} {storeName}&quot; por el logotipo de tu tienda</div>
                      </div>
                      <Toggle checked={config.reveal.logoInsteadOfText} onChange={v => setReveal('logoInsteadOfText', v)} />
                    </div>
                  )}

                  <div className="cn-two-col">
                    {!config.reveal.logoInsteadOfText && (
                      <div className="cn-field">
                        <div className="cn-label">Antes del nombre de tu tienda</div>
                        <input className="cn-input" value={config.reveal.subtitlePrefix} onChange={e => setReveal('subtitlePrefix', e.target.value)}
                          placeholder="a" maxLength={20} />
                      </div>
                    )}
                    <div className="cn-field">
                      <div className="cn-label">Texto del boton de saltar</div>
                      <input className="cn-input" value={config.reveal.skipLabel} onChange={e => setReveal('skipLabel', e.target.value)}
                        placeholder="Saltar →" maxLength={20} />
                    </div>
                  </div>

                  <div className="cn-field">
                    <div className="cn-label">Tipo de letra</div>
                    <select className="cn-select" value={config.reveal.fontFamily} onChange={e => setReveal('fontFamily', e.target.value)}>
                      {REVEAL_FONTS.map(f => (
                        <option key={f.id} value={f.id}>{f.name}</option>
                      ))}
                    </select>
                  </div>

                  <div className="cn-label" style={{ marginBottom: 8 }}>Color de fondo</div>
                  <div className="cn-colors" style={{ marginBottom: 16 }}>
                    {BG_PRESETS.map(c => (
                      <div key={c} className={`cn-color-swatch${config.reveal.bgColor === c ? ' selected' : ''}`}
                        style={{ background: c }} onClick={() => setReveal('bgColor', c)} />
                    ))}
                    <label
                      className="cn-color-custom"
                      style={{ background: BG_PRESETS.includes(config.reveal.bgColor) ? undefined : config.reveal.bgColor }}
                    >
                      {BG_PRESETS.includes(config.reveal.bgColor) ? '+' : null}
                      <input type="color" value={config.reveal.bgColor} onChange={e => setReveal('bgColor', e.target.value)} />
                    </label>
                  </div>

                  <div className="cn-label" style={{ marginBottom: 8 }}>Color del nombre</div>
                  <div className="cn-colors" style={{ marginBottom: 16 }}>
                    {TEXT_COLOR_PRESETS.map(c => (
                      <div key={c} className={`cn-color-swatch${config.reveal.nameColor === c ? ' selected' : ''}`}
                        style={{ background: c, border: '1px solid rgba(15,23,42,0.12)' }} onClick={() => setReveal('nameColor', c)} />
                    ))}
                    <label
                      className="cn-color-custom"
                      style={{ background: TEXT_COLOR_PRESETS.includes(config.reveal.nameColor) ? undefined : config.reveal.nameColor }}
                    >
                      {TEXT_COLOR_PRESETS.includes(config.reveal.nameColor) ? '+' : null}
                      <input type="color" value={config.reveal.nameColor} onChange={e => setReveal('nameColor', e.target.value)} />
                    </label>
                  </div>

                  <div className="cn-label" style={{ marginBottom: 8 }}>Color de acento (saludo, linea y subtitulo)</div>
                  <div className="cn-colors" style={{ marginBottom: 4 }}>
                    {TEXT_COLOR_PRESETS.map(c => (
                      <div key={c} className={`cn-color-swatch${config.reveal.accentColor === c ? ' selected' : ''}`}
                        style={{ background: c, border: '1px solid rgba(15,23,42,0.12)' }} onClick={() => setReveal('accentColor', c)} />
                    ))}
                    <label
                      className="cn-color-custom"
                      style={{ background: TEXT_COLOR_PRESETS.includes(config.reveal.accentColor) ? undefined : config.reveal.accentColor }}
                    >
                      {TEXT_COLOR_PRESETS.includes(config.reveal.accentColor) ? '+' : null}
                      <input type="color" value={config.reveal.accentColor} onChange={e => setReveal('accentColor', e.target.value)} />
                    </label>
                  </div>

                  <div className="cn-field" style={{ marginTop: 18, marginBottom: 0 }}>
                    <div className="cn-label">Segundos antes de continuar: {config.reveal.seconds.toFixed(1)}s</div>
                    <input
                      type="range" min={1.5} max={6} step={0.1}
                      value={config.reveal.seconds}
                      onChange={e => setReveal('seconds', Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>
                  <div className="cn-toggle-row" style={{ paddingBottom: 0, borderBottom: 'none' }}>
                    <div className="cn-toggle-info">
                      <div className="cn-toggle-label">Mostrar boton de saltar</div>
                      <div className="cn-toggle-hint">Le permite al cliente pasar a la tienda sin esperar</div>
                    </div>
                    <Toggle checked={config.reveal.showSkip} onChange={v => setReveal('showSkip', v)} />
                  </div>
                </div>
              </div>
            )}

            <div className="cn-section" data-sec="reset">
              <div className="cn-section-head">
                <div className="cn-section-icon">
                  <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clipRule="evenodd" /></svg>
                </div>
                <div>
                  <div className="cn-section-title">Reinicio automatico</div>
                  <div className="cn-section-sub">Util para tablets o kioscos: regresa solo a la pagina de inicio para el siguiente cliente</div>
                </div>
              </div>
              <div className="cn-section-body">
                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Volver a inicio por inactividad</div>
                    <div className="cn-toggle-hint">Si el cliente no toca la pantalla por un tiempo, regresa a la pagina de inicio</div>
                  </div>
                  <Toggle checked={config.inactivityTimeout.enabled} onChange={v => setInactivity('enabled', v)} />
                </div>
                {config.inactivityTimeout.enabled && (
                  <div className="cn-field" style={{ maxWidth: 200, marginTop: 4 }}>
                    <div className="cn-label">Minutos de inactividad</div>
                    <input
                      className="cn-input" type="number" min={1} max={60}
                      value={config.inactivityTimeout.minutes}
                      onChange={e => setInactivity('minutes', Math.max(1, Number(e.target.value) || 1))}
                    />
                  </div>
                )}

                <div className="cn-toggle-row">
                  <div className="cn-toggle-info">
                    <div className="cn-toggle-label">Volver a inicio despues de confirmar el pedido</div>
                    <div className="cn-toggle-hint">Una vez el pedido se envia a cocina, regresa a la pagina de inicio automaticamente</div>
                  </div>
                  <Toggle checked={config.orderReturnTimeout.enabled} onChange={v => setOrderReturn('enabled', v)} />
                </div>
                {config.orderReturnTimeout.enabled && (
                  <div className="cn-field" style={{ maxWidth: 200, marginTop: 4, marginBottom: 0 }}>
                    <div className="cn-label">Segundos de espera</div>
                    <input
                      className="cn-input" type="number" min={3} max={300}
                      value={config.orderReturnTimeout.seconds}
                      onChange={e => setOrderReturn('seconds', Math.max(3, Number(e.target.value) || 3))}
                    />
                  </div>
                )}
              </div>
            </div>

            {error && <div className="cn-error">{error}</div>}
            {success && <div className="cn-success">Pagina de inicio guardada.</div>}
            <div className="cn-actions">
              <button type="submit" className="cn-save-btn" disabled={saving}>
                {saving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>

        <div onClick={e => e.stopPropagation()}>
          <UnsavedNotice dirty={hasUnsaved} justSaved={justSaved} saving={saving}
            onSave={() => save({ preventDefault() {} })}
            onDiscard={() => { if (savedConfig) { setConfig(savedConfig); setSelectedEl(null); setSelectedImageId(null) } }} />
        </div>

        {phoneLayout && (() => {
          const secs = IN_SECTIONS.filter(x => x.key !== 'reveal' || config.transition === 'reveal')
          const i = secs.findIndex(x => x.key === mSec)
          return (
            <div onClick={e => e.stopPropagation()}>
              {i >= 0 && (
                <div className="cn-co-sheet-head">
                  <button type="button" onClick={() => setMSec(secs[i - 1].key)} disabled={i === 0} aria-label="Anterior">‹</button>
                  <span>{secs[i].label}<small>{i + 1}/{secs.length}</small></span>
                  <button type="button" onClick={() => setMSec(secs[i + 1].key)} disabled={i === secs.length - 1} aria-label="Siguiente">›</button>
                  <button type="button" className="cn-co-close" onClick={() => setMSec(null)} aria-label="Cerrar">✕</button>
                </div>
              )}
              <nav className="cn-co-bar">
                {secs.map(x => (
                  <button key={x.key} type="button" title={x.label}
                    className={`cn-co-bar-btn${mSec === x.key ? ' on' : ''}`}
                    onClick={() => setMSec(mSec === x.key ? null : x.key)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{x.icon}</svg>
                  </button>
                ))}
                <Link href="/dashboard" title="Salir" className="cn-co-bar-btn cn-co-exit">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
                </Link>
              </nav>
            </div>
          )
        })()}

      </div>
    </div>
  )
}
