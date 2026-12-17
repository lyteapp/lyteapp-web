'use client'

import { useState, useEffect, useLayoutEffect, useRef, Fragment } from 'react'
import { createClient } from '@supabase/supabase-js'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useT } from '../lib/LocaleProvider'
import { revealFontStack, loadRevealFont } from '../lib/revealFonts'
import { isLightColor, poweredByColors, boxTheme } from '../lib/colorContrast'
import LocationMapPicker from './LocationMapPicker'
import { isVideoUrl, resizedImg, imgSrcSet, installImageFallback } from '../lib/storeImages'
import BannerCarousel from './BannerCarousel'
import { CachedVideo } from './videoCache'
import { resyncVideos } from './videoSync'
import { storeLoaderColor } from '../lib/storeTheme'
import { storeOpenState, type CloseSettings, type OpenState, type OperatingHours } from '../lib/storeHours'
import BankDebit, { type BankDebitResult } from './BankDebit'

const QueueQr = dynamic(() => import('./QueueQr'), { ssr: false })
const ProofCamera = dynamic(() => import('./ProofCamera'), { ssr: false })

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
)

type VariableChoice = { value: string; price: number; calories?: number; fat?: number; protein?: number; carbs?: number; diets?: string[]; imageUrl?: string }
type VariableGroup  = { label: string; choices: VariableChoice[]; min?: number; max?: number }
function normalizeChoice(c: VariableChoice | string): VariableChoice {
  return typeof c === 'string'
    ? { value: c, price: 0 }
    : { value: c.value, price: c.price ?? 0, calories: c.calories, fat: c.fat, protein: c.protein, carbs: c.carbs, diets: c.diets, imageUrl: c.imageUrl }
}
// A group defaults to a single required-or-optional pick (min 0, max 1),
// matching pre-existing products that predate min/max — extending it to a
// bounded multi-select is opt-in via the dashboard's Minimo/Maximo fields.
function groupMinMax(g: { min?: number; max?: number }): { min: number; max: number } {
  const max = g.max && g.max > 0 ? Math.floor(g.max) : 1
  const min = g.min && g.min > 0 ? Math.min(Math.floor(g.min), max) : 0
  return { min, max }
}
// Selected variable values are stored per-group; older orders placed before
// multi-select shipped have a plain string here instead of string[].
function variableValues(v: string | string[] | undefined): string[] {
  if (!v) return []
  return Array.isArray(v) ? v : [v]
}
function variableValueLabel(v: string | string[] | undefined): string {
  return variableValues(v).join(', ')
}
// Width (px) of the left-edge strip a touch must start in to swipe the
// product modal closed.
const EDGE_SWIPE_ZONE = 28
// True once every image/video inside `root` that's actually on screen (or
// within `screens` screen-heights below the top) has loaded — videos: enough
// to play. Media scrolled sideways out of view (a card's other swipe photos,
// carousel items) is skipped: lazy-loading never fetches it until shown.
function onScreenMediaReady(root: Element, screens: number): boolean {
  const limit = window.innerHeight * screens
  const inView = (el: Element) => {
    const r = el.getBoundingClientRect()
    return r.top < limit && r.bottom > 0 && r.left < window.innerWidth && r.right > 0 && r.width > 0
  }
  for (const img of Array.from(root.querySelectorAll('img'))) {
    if (inView(img) && !img.complete) return false
  }
  for (const v of Array.from(root.querySelectorAll('video'))) {
    // A video the browser can't load at all (error / no usable source) is
    // never going to be ready, so it doesn't hold the page back.
    if (inView(v) && v.readyState < 3 && !v.error && v.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE) return false
  }
  return true
}
// Keypad keys (cedula, phone) react the instant a finger lands: a click
// only fires once the finger lifts, and the browser drops it if the finger
// slid a little on the way — too touchy for a number pad. Enter / Space on
// a keyboard still work (they arrive as a click with no pointer: detail 0).
// The key also lights up right away, on any device.
function keyPress(fn: () => void) {
  return {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      const el = e.currentTarget
      el.classList.add('down')
      setTimeout(() => el.classList.remove('down'), 140)
      fn()
    },
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => { if (e.detail === 0) fn() },
  }
}
function normSearch(t: string) {
  return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}
// Edit distance capped at max+1 (early exit) — only ever used on short words.
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      rowMin = Math.min(rowMin, cur[j])
    }
    if (rowMin > max) return max + 1
    prev = cur
  }
  return prev[b.length]
}
function searchTermScore(term: string, word: string): number {
  if (word === term) return 4
  if (word.startsWith(term)) return 3
  if (word.includes(term)) return 2
  const tol = term.length >= 7 ? 2 : term.length >= 4 ? 1 : 0
  if (tol === 0) return 0
  if (editDistance(term, word, tol) <= tol) return 1.5
  if (word.length > term.length && editDistance(term, word.slice(0, term.length), tol) <= tol) return 1
  return 0
}
function productSale(p: { price: number; options?: ProductOptions | null }): { was: number; badge: string; style?: React.CSSProperties } | null {
  const was = Number(p.options?.sale?.compareAtPrice)
  const price = Number(p.price)
  if (!was || !(was > price)) return null
  const pct = Math.round((1 - price / was) * 100)
  const color = p.options?.sale?.badgeColor
  const style = color && /^#[0-9a-f]{6}$/i.test(color)
    ? { background: color, color: isLightColor(color) ? '#0F172A' : 'white', boxShadow: 'none' }
    : undefined
  return { was, badge: p.options?.sale?.badge?.trim() || (pct > 0 ? `-${pct}%` : 'Oferta'), style }
}
// 2x1: every unit of a 2x1 product goes in pairs, dearest with the next dearest,
// and the cheaper of each pair is free. Returns the free units of each cart line.
function twoForOneFree(lines: { id: string; unit: number; quantity: number; promo: boolean }[]): Record<string, number> {
  const units = lines.filter(l => l.promo).flatMap(l => Array.from({ length: l.quantity }, () => ({ id: l.id, unit: l.unit })))
  units.sort((a, b) => b.unit - a.unit)
  const free: Record<string, number> = {}
  for (let i = 1; i < units.length; i += 2) free[units[i].id] = (free[units[i].id] ?? 0) + 1
  return free
}
// Product-card images are requested at this width, so the browser already
// has it cached by the time the product modal opens.
const CARD_IMG_WIDTH = 750
// Shows the card-sized image (already cached → instant) right away, then
// fades in the sharper large version over it once that finishes loading,
// instead of leaving the modal blank while a fresh large image downloads.
/** Kiosk: the open product's photo zooms INSIDE its own box — pinch with
 *  two fingers, drag it around once zoomed, double-tap to zoom in / back out.
 *  It never spills over the box (the box clips it) and can't be dragged past
 *  its edges. While it's zoomed (or being pinched) it keeps the gesture, so
 *  the photo strip doesn't swipe; `busyRef` tells the strip so. */
function KioskZoom({ children, active, busyRef }: {
  children: React.ReactNode
  active: boolean
  busyRef: React.MutableRefObject<boolean>
}) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const layerRef = useRef<HTMLDivElement | null>(null)
  const z = useRef({ s: 1, x: 0, y: 0 })
  // what the layer is actually laid out at (real size, so the photo is drawn
  // at full resolution); a gesture in progress is a quick transform on top
  const laid = useRef({ s: 1, x: 0, y: 0 })
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastTouch = useRef(0)

  // Lays the photo out at its zoomed size for real — the browser redraws it
  // from the full-resolution file, instead of stretching the small picture it
  // drew at normal size (that's what a CSS scale does, and why it looks soft)
  const settle = () => {
    const layer = layerRef.current
    if (!layer) return
    const { s, x, y } = z.current
    laid.current = { s, x, y }
    layer.style.transition = 'none'
    layer.style.transform = ''
    if (s === 1) {
      layer.style.left = layer.style.top = layer.style.width = layer.style.height = ''
    } else {
      layer.style.left = `${x}px`; layer.style.top = `${y}px`
      layer.style.width = `${s * 100}%`; layer.style.height = `${s * 100}%`
    }
  }

  // How far it can go without losing quality: up to the point where each
  // pixel of the photo fills one pixel of the screen (4x at most, and at
  // least 2x so a small photo still zooms some)
  const maxZoom = () => {
    const box = boxRef.current
    const img = layerRef.current?.querySelector('img.sf-img-hi, img') as HTMLImageElement | null
    if (!box || !img?.naturalWidth) return 4
    const shown = Math.min(box.clientWidth / img.naturalWidth, box.clientHeight / img.naturalHeight) * img.naturalWidth
    return Math.min(4, Math.max(2, img.naturalWidth / (shown * (window.devicePixelRatio || 1))))
  }

  const apply = (s: number, x: number, y: number, animate = false, live = false) => {
    const box = boxRef.current, layer = layerRef.current
    if (!box || !layer) return
    const W = box.clientWidth, H = box.clientHeight
    s = Math.min(maxZoom(), Math.max(1, s))
    // keep the photo covering the whole box: no empty edge can be dragged in
    x = Math.min(0, Math.max(W - W * s, x))
    y = Math.min(0, Math.max(H - H * s, y))
    z.current = { s, x, y }
    box.classList.toggle('zoomed', s > 1)
    if (settleTimer.current) { clearTimeout(settleTimer.current); settleTimer.current = null }
    if (!live && !animate) { settle(); return }
    const L = laid.current
    layer.style.transition = animate ? 'transform 0.25s ease' : 'none'
    layer.style.transform = `translate(${x - L.x}px, ${y - L.y}px) scale(${s / L.s})`
    if (animate) settleTimer.current = setTimeout(settle, 260)
  }

  // swiped to another photo / photo changed: this one goes back to normal
  // eslint-disable-next-line react-hooks/exhaustive-deps -- apply only touches refs
  useEffect(() => { if (!active) apply(1, 0, 0) }, [active])

  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    type G = { kind: 'pinch'; d0: number; s0: number; x0: number; y0: number; mx: number; my: number }
      | { kind: 'pan'; px: number; py: number; x0: number; y0: number }
    let g: G | null = null
    let tap: { t: number; x: number; y: number } | null = null
    let down: { t: number; x: number; y: number; moved: boolean } | null = null
    const rel = (t: Touch) => { const r = box.getBoundingClientRect(); return { x: t.clientX - r.left, y: t.clientY - r.top } }
    const pinchStart = (e: TouchEvent) => {
      const a = rel(e.touches[0]), b = rel(e.touches[1])
      g = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, s0: z.current.s, x0: z.current.x, y0: z.current.y, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }
    }
    const onStart = (e: TouchEvent) => {
      lastTouch.current = performance.now()
      if (e.touches.length >= 2) {
        busyRef.current = true
        down = null
        pinchStart(e)
        e.stopPropagation()
      } else {
        const p = rel(e.touches[0])
        down = { t: e.timeStamp, x: p.x, y: p.y, moved: false }
        if (z.current.s > 1) {
          busyRef.current = true
          g = { kind: 'pan', px: p.x, py: p.y, x0: z.current.x, y0: z.current.y }
          e.stopPropagation()
        }
      }
    }
    const onMove = (e: TouchEvent) => {
      if (down && e.touches.length === 1) {
        const p = rel(e.touches[0])
        if (Math.hypot(p.x - down.x, p.y - down.y) > 10) down.moved = true
      }
      if (!g) return
      if (e.cancelable) e.preventDefault()
      e.stopPropagation()
      if (g.kind === 'pinch' && e.touches.length >= 2) {
        const a = rel(e.touches[0]), b = rel(e.touches[1])
        const s = Math.min(maxZoom(), Math.max(1, g.s0 * Math.hypot(a.x - b.x, a.y - b.y) / g.d0))
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
        // the point of the photo that was under the fingers stays under them
        const cx = (g.mx - g.x0) / g.s0, cy = (g.my - g.y0) / g.s0
        apply(s, mx - cx * s, my - cy * s, false, true)
      } else if (g.kind === 'pan' && e.touches.length === 1) {
        const p = rel(e.touches[0])
        apply(z.current.s, g.x0 + p.x - g.px, g.y0 + p.y - g.py, false, true)
      }
    }
    const onEnd = (e: TouchEvent) => {
      lastTouch.current = performance.now()
      if (e.touches.length === 1 && z.current.s > 1) {
        // one finger lifted off a pinch: keep dragging with the other
        const p = rel(e.touches[0])
        g = { kind: 'pan', px: p.x, py: p.y, x0: z.current.x, y0: z.current.y }
        return
      }
      if (e.touches.length >= 2) { pinchStart(e); return }
      const wasGesture = !!g
      g = null
      if (z.current.s < 1.05) apply(1, 0, 0, true)
      else if (wasGesture) apply(z.current.s, z.current.x, z.current.y) // fingers off: redraw it sharp
      // double-tap: zoom in where tapped, or back out
      const t = e.changedTouches[0]
      if (down && !down.moved && t && e.timeStamp - down.t < 300) {
        const p = rel(t)
        if (tap && e.timeStamp - tap.t < 350 && Math.hypot(p.x - tap.x, p.y - tap.y) < 40) {
          tap = null
          busyRef.current = true
          if (z.current.s > 1) apply(1, 0, 0, true)
          else { const t = Math.min(2.5, maxZoom()); apply(t, p.x - p.x * t, p.y - p.y * t, true) }
        } else tap = { t: e.timeStamp, x: p.x, y: p.y }
      } else tap = null
      down = null
    }
    box.addEventListener('touchstart', onStart, { passive: true })
    box.addEventListener('touchmove', onMove, { passive: false })
    box.addEventListener('touchend', onEnd)
    box.addEventListener('touchcancel', onEnd)
    // iOS Safari's own page pinch
    const noGesture = (e: Event) => e.preventDefault()
    box.addEventListener('gesturestart', noGesture)
    return () => {
      box.removeEventListener('touchstart', onStart)
      box.removeEventListener('touchmove', onMove)
      box.removeEventListener('touchend', onEnd)
      box.removeEventListener('touchcancel', onEnd)
      box.removeEventListener('gesturestart', noGesture)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- apply only touches refs
  }, [busyRef])

  return (
    <div ref={boxRef} className="sf-kzoom"
      // mouse (testing on a computer): double-click zooms in / out too
      onDoubleClick={e => {
        if (performance.now() - lastTouch.current < 1000) return // a finger's double-tap, already handled
        const r = e.currentTarget.getBoundingClientRect()
        const x = e.clientX - r.left, y = e.clientY - r.top
        if (z.current.s > 1) apply(1, 0, 0, true)
        else { const t = Math.min(2.5, maxZoom()); apply(t, x - x * t, y - y * t, true) }
      }}>
      <div ref={layerRef} className="sf-kzoom-layer">{children}</div>
    </div>
  )
}

function ProgressiveImg({ src, alt, className, original, onWait }: {
  src: string; alt: string; className: string
  /** Kiosk (full screen on a tablet): the sharp version is the photo exactly
   *  as uploaded — full size, not recompressed — the best there is, and no
   *  blurry preview: the loading screen covers it until it's in */
  original?: boolean
  /** Told true while the sharp photo loads, false once it's in (or after
   *  6s / on an error, so nothing ever waits on it for good) */
  onWait?: (waiting: boolean) => void
}) {
  const [hiLoaded, setHiLoaded] = useState(false)
  const [gaveUp, setGaveUp] = useState(false)
  const lo = resizedImg(src, CARD_IMG_WIDTH)
  const hi = original ? src : resizedImg(src, 1200)
  useEffect(() => {
    if (!original) return
    const t = setTimeout(() => setGaveUp(true), 6000)
    return () => clearTimeout(t)
  }, [original])
  const waiting = !!original && !hiLoaded && !gaveUp
  // Whichever photo is the one on screen reports; when it stops being it
  // (swiped away, closed) it takes its "still loading" back with it.
  const waitRef = useRef(onWait)
  useEffect(() => { waitRef.current = onWait })
  const reporting = !!onWait
  useEffect(() => {
    const tell = waitRef.current
    if (!reporting || !tell) return
    tell(waiting)
    return () => { if (waiting) tell(false) }
  }, [reporting, waiting])
  const ready = () => setHiLoaded(true)
  return (
    <>
      {/* sync decode: it's already cached, so paint it in the same frame the
          modal opens instead of one blank frame later. */}
      {!original && <img src={lo} alt={alt} className={className} decoding="sync" />}
      {(hi !== lo || original) && (
        <img
          src={hi}
          alt={original ? alt : ''}
          aria-hidden={original ? undefined : true}
          className={`${className} sf-img-hi${hiLoaded ? ' loaded' : ''}`}
          // onLoad fires once downloaded, not decoded — revealing it then
          // flashes its empty box for a frame over the image underneath.
          onLoad={e => { e.currentTarget.decode().catch(() => {}).finally(ready) }}
          onError={ready}
        />
      )}
    </>
  )
}
// Content-block button size: a continuous font-size (px) slider drives every
// other dimension proportionally. Older blocks saved 'sm'/'md'/'lg' presets —
// map those to their old equivalents so they keep rendering the same.
function buttonSizeMetrics(buttonSize: number | 'sm' | 'md' | 'lg' | undefined) {
  const fontSize = typeof buttonSize === 'number' ? buttonSize
    : buttonSize === 'sm' ? 12 : buttonSize === 'lg' ? 18 : 14
  const clamped = Math.min(28, Math.max(8, fontSize))
  const padV = Math.max(2, Math.round(clamped * 0.5))
  const padH = Math.round(clamped * 1.3)
  const height = Math.round(clamped * 3.4)
  const thumb = Math.max(16, height - 10)
  const pad = Math.round((height - thumb) / 2)
  const rowWidth = Math.round(clamped * 13)
  return { fontSize: clamped, padV, padH, height, thumb, pad, rowWidth }
}
// Same corner radius the store's product photos use (cfg.photoShape),
// so a content-block image can match them instead of always being sharp.
const PRODUCT_PHOTO_RADIUS: Record<string, string> = { square: '18px', sharp: '4px', circle: '50%' }
// 900 is the CSS spec's max font-weight — past that the "Grosor" slider adds
// a matching-color text stroke on top of weight 900 so text can still read
// noticeably heavier for anyone who wants it "much thicker" than any font's
// own black/900 weight gets.
function textWeightStyle(sliderValue: number | undefined): { fontWeight?: number; strokeWidth: number } {
  if (!sliderValue) return { fontWeight: undefined, strokeWidth: 0 }
  const fontWeight = Math.min(900, sliderValue)
  const extra = Math.max(0, sliderValue - 900)
  const strokeWidth = extra > 0 ? Math.min(1.4, (extra / 300) * 1.4) : 0
  return { fontWeight, strokeWidth }
}
type Additional     = { name: string; price: number; calories?: number; fat?: number; protein?: number; carbs?: number }
// imageUrl is the cover photo for this color (used anywhere only one image
// per variant is shown); imageUrls holds any extra gallery photos.
type ColorVariant   = { label: string; color: string; imageUrl: string; imageUrls?: string[] }
type NutritionInfo  = { enabled?: boolean; calories?: number; fat?: number; protein?: number; carbs?: number; diets?: string[] }
// Dietary badges set on the product (with its nutrition info)
const DIET_LABELS: Record<string, string> = { GF: 'Sin gluten', VG: 'Vegano', V: 'Vegetariano', P: 'Pescetariano', SA: 'Sin azúcar añadida' }
type ProductOptions = {
  variables?:     VariableGroup[]
  colors?:        string[]
  colorVariants?: ColorVariant[]
  additionals?:   Additional[]
  allowNotes?:    boolean
  nutrition?:     NutritionInfo
  // Extra gallery photos for the product itself, beyond its cover image_url.
  images?:        string[]
  // On sale: `price` is what's charged; compareAtPrice is the original
  // shown struck through. badge overrides the default "-XX%" label.
  sale?:          { compareAtPrice: number; badge?: string; badgeColor?: string }
  // 2x1: with any other 2x1 product, the cheaper of each pair is free
  twoForOne?:     boolean
  // How this product opens (full screen or a window); unset follows the store's setting
  modalSize?:     'full' | 'half'
}
type SelectedOptions = {
  variables?:   Record<string, string[] | string>
  color?:       string
  additionals?: Additional[]
  notes?:       string
  // an order line that is the free half of a 2x1 pair
  promo?:       '2x1'
}
type CartItem = {
  id: string; productId?: string; name: string; price: number; extraPrice: number
  image_url: string | null; quantity: number
  options?: ProductOptions; selectedOptions?: SelectedOptions
}
type Product = {
  id: string; name: string; description: string | null
  price: number; image_url: string | null; options?: ProductOptions | null
  category_id?: string | null
  // Full category membership (a product can be in more than one) — falls
  // back to [category_id] server-side if product_categories isn't populated.
  category_ids?: string[]
}
type PaymentMethod = { type: string; label: string; enabled: boolean; details: Record<string, string>; pickupOnly?: boolean }
type SavedLocation = { id: string; label: string; address: string; lat: number | null; lng: number | null }
type DeliveryZone  = { id: string; name: string; fee: number; color: string; radius_m: number; center_lat: number; center_lng: number }
type LastOrderItem = { product_id: string | null; product_name: string; product_price: number; quantity: number; selected_options: SelectedOptions | null }
type LastOrder = { orderId: string; items: LastOrderItem[] }

// Calories for one cart line, base + whatever variables/additionals the
// customer picked for it — null when the product never opted into nutrition
// info, so the checkout summary can skip the line entirely instead of
// showing a stray "0 kcal". Multiplied by quantity to match how the price
// on the same row already reflects the line's full quantity.
function cartItemCalories(item: CartItem): number | null {
  const nutrition = item.options?.nutrition
  if (!nutrition?.enabled) return null
  let perUnit = nutrition.calories ?? 0
  for (const a of item.selectedOptions?.additionals ?? []) perUnit += a.calories ?? 0
  const groups = item.options?.variables ?? []
  for (const [label, values] of Object.entries(item.selectedOptions?.variables ?? {})) {
    const group = groups.find(g => g.label === label)
    if (!group) continue
    for (const v of variableValues(values)) {
      const choice = group.choices.map(normalizeChoice).find(c => c.value === v)
      perUnit += choice?.calories ?? 0
    }
  }
  return perUnit * item.quantity
}

const PM_LABELS: Record<string, string> = {
  pago_movil: 'Pago Móvil', zelle: 'Zelle', zinli: 'Zinli', paypal: 'PayPal', efectivo_usd: 'Efectivo USD',
  efectivo_bs: 'Efectivo Bs', usdt: 'USDT / Cripto', binance: 'Binance Pay',
  transferencia: 'Transferencia Bs', punto_venta: 'Punto de venta', efectivo: 'Efectivo',
  debito_inmediato: 'Débito inmediato',
}

function parsePaymentMethods(raw: unknown): PaymentMethod[] {
  if (!raw) return []
  if (Array.isArray(raw)) return raw as PaymentMethod[]
  if (typeof raw === 'object') {
    return Object.entries(raw as Record<string, { enabled?: boolean; values?: Record<string, string>; pickupOnly?: boolean }>)
      .filter(([, v]) => v?.enabled)
      .map(([key, v]) => ({ type: key, label: PM_LABELS[key] ?? key, enabled: true, details: v?.values ?? {}, pickupOnly: !!v?.pickupOnly }))
  }
  return []
}

type ContentBlock = {
  id: string
  afterId: string
  type: 'text' | 'image' | 'video' | 'buttons'
  content: string
  fontSize?: number
  fontWeight?: number
  color?: string
  align?: 'left' | 'center' | 'right'
  spacing?: number
  font?: string
  groupId?: string
  buttonStyle?: 'solid' | 'outline' | 'slide'
  buttonSize?: number | 'sm' | 'md' | 'lg'
  buttonWidth?: number
  imageSize?: number
  linkUrl?: string
  linkTarget?: 'url' | 'category' | 'product'
  linkCategoryId?: string
  linkProductId?: string
  // Where within a category-scoped (afterId = a category id) spot this
  // lands — undefined/'after' keeps the pre-existing behavior of showing
  // after the whole category grid. 'before' puts it above the products,
  // and a number interleaves it after that many products in the grid/list.
  catPosition?: 'before' | number
  // Interleaved blocks pin to a specific product, so they stay next to it
  // even if products get reordered; catPosition is the fallback when that
  // product isn't in the list (hidden, deleted, filtered out by search).
  afterProductId?: string
  sizes?: { tablet?: BlockSizeOverrides; desktop?: BlockSizeOverrides }
}
type BlockGroup = {
  id: string; afterId: string; background?: string; borderRadius?: number; padding?: number
  direction?: 'column' | 'row'; gap?: number
  parentGroupId?: string
  catPosition?: 'before' | number
}
type BlockButtonItem = { id: string; label: string; target: 'product' | 'category'; targetId: string }
type Ad = {
  id: string
  enabled?: boolean
  placement: 'float' | 'popup' | 'bar-top' | 'bar-bottom'
  title?: string
  imageUrl?: string
  buttonLabel?: string
  buttonStyle?: 'solid' | 'outline' | 'slide'
  buttonSize?: number
  buttonColor?: string
  linkTarget?: 'none' | 'url' | 'category' | 'product'
  linkUrl?: string
  linkCategoryId?: string
  linkProductId?: string
  fontSize?: number
  fontWeight?: number
  color?: string
  font?: string
  position?: 'top' | 'bottom' | 'left' | 'right'
  inset?: number
  scale?: number
  delaySeconds?: number
  onceOnly?: boolean
  floatSeconds?: number
  categoryId?: string
  barStyle?: 'static' | 'marquee' | 'rotate'
  messages?: string[]
  rotateSeconds?: number
  marqueeSeconds?: number
  topAnchor?: 'screen' | 'header' | 'catnav'
}
// Analytical (not measured) height of a bar ad, so a "screen"-anchored top
// bar can push the header down by the right amount on the very first paint
// — measuring the real rendered element asynchronously (ResizeObserver)
// left a window where the header briefly rendered under the ad, or never
// caught up at all depending on when the ad itself became visible.
function estimateAdBarHeight(ad: Ad): number {
  const bm = buttonSizeMetrics(ad.buttonSize)
  const fontSize = ad.fontSize ?? 13
  // The close (x) button is position:absolute inside a bar ad — it never
  // contributes to the bar's own flow height, so it's excluded here (an
  // earlier version floored the estimate at its size, over-pushing the
  // header down and leaving a visible gap under the ad).
  const hasText = !!ad.title?.trim() || (ad.messages ?? []).some(m => m.trim())
  const textHeight = hasText ? fontSize * 1.2 : 0
  const buttonHeight = ad.buttonLabel?.trim() ? (ad.buttonStyle === 'slide' ? bm.height : bm.fontSize * 1.2 + bm.padV * 2) : 0
  const contentHeight = Math.max(textHeight, buttonHeight, 16)
  return Math.round(contentHeight + 20)
}
type ResponsiveSizeOverrides = {
  fontSizePx?: number
  priceSize?: 'small' | 'medium' | 'large'
  categorySpacing?: number
  photoSize?: 'small' | 'medium' | 'large'
  variantSize?: 'small' | 'medium' | 'large'
  logoSizePx?: number
  headerHeightPx?: number
}
// A content block's own sizes for tablet/desktop, when set there in the
// Vitrina editor — unset keys use the block's (phone) value.
type BlockSizeOverrides = { fontSize?: number; imageSize?: number; spacing?: number; buttonSize?: number; buttonWidth?: number }
// Longest the loading screen waits for the welcome page's video to play
// (a very slow connection still gets in; the video starts when it can)
const VIDEO_BOOT_MAX = 12000

// Kiosk checkout, one step at a time
type CoStep = 'cart' | 'service' | 'delivery' | 'info' | 'pay'
const CO_STEP_TITLES: Record<CoStep, string> = {
  cart: 'Revisa tu pedido',
  service: '¿Para comer aquí o para llevar?',
  delivery: '¿Cómo lo recibes?',
  info: 'Tus datos',
  pay: 'Pago',
}

// A kiosk's order confirmation goes back to the start by itself after this
// long when the store hasn't set its own time (Pagina de inicio)
const KIOSK_RETURN_SECS = 20

type KioskConfig = {
  enabled?: boolean
  /** Picture for each category's button (category id -> url) */
  categoryImages?: Record<string, string>
  /** Category ids whose own picture has a see-through background (a PNG
   *  cut-out): it floats over the bar, with no box behind it */
  floatingImages?: Record<string, boolean>
  /** Size of the category buttons' pictures, in % of the normal size */
  catSize?: number
  /** Category ids whose products slide sideways in one row, each photo whole
   *  (its own proportions) and a bit bigger, instead of the square-tile grid */
  slideCategories?: Record<string, boolean>
  /** One category shown with its own colors (page, cards, accent, text, price);
   *  anything unset keeps the store's color */
  categoryTheme?: { categoryId: string; pageBg?: string; cardBg?: string; accentColor?: string; textColor?: string; priceColor?: string } | null
  /** Every cut-out (PNG) category symbol is painted in the themed category's accent color */
  tintPng?: boolean
}
type KioskCategoryTheme = NonNullable<KioskConfig['categoryTheme']>

type TemplateConfig = {
  pageBg?: string; pageFont?: string
  fontSize?: 'small' | 'medium' | 'large'
  fontSizePx?: number
  textAlign?: 'left' | 'center'
  photoShape?: 'sharp' | 'square' | 'circle'
  priceColor?: string; priceFont?: string
  priceSize?: 'small' | 'medium' | 'large'
  photoSize?: 'small' | 'medium' | 'large'
  categoryPhotoShapes?: Record<string, string>
  categoryLayouts?: Record<string, string>
  categorySpacing?: number
  categoryNavStyle?: string
  variantShape?: 'pill' | 'rounded' | 'square' | 'block'
  variantSize?: 'small' | 'medium' | 'large'
  extraShape?: 'rounded' | 'pill' | 'square'
  // Per-breakpoint overrides for a handful of size/spacing settings, set
  // from the vitrina editor's tablet/desktop preview. Each only carries
  // what's explicitly different there — anything unset falls back to the
  // mobile value above.
  responsiveSizes?: {
    tablet?: ResponsiveSizeOverrides
    desktop?: ResponsiveSizeOverrides
  }
  showCatNav?: boolean
  stickyCatNav?: boolean
  catNavOverBanner?: boolean
  showWhatsapp?: boolean
  showInstagram?: boolean
  showMenuButton?: boolean
  showHeaderSearch?: boolean
  showHeaderCart?: boolean
  headerIconColor?: string
  cardBg?: string
  catTitleColor?: string
  textColor?: string
  catTitleFont?: string
  productNameFont?: string
  accentColor?: string
  logoShape?: string
  logoSize?: string
  logoSizePx?: number
  headerLayout?: string
  logoPosition?: 'left' | 'center' | 'right' | 'none'
  namePosition?: 'left' | 'center' | 'right' | 'none'
  headerOverBanner?: boolean
  /** the header with no background or line: the page shows through */
  headerTransparent?: boolean
  headerSticky?: boolean
  headerHeightPx?: number
  modalWizard?: boolean
  hideVariableCount?: boolean
  showMinHint?: boolean
  modalSize?: 'full' | 'half'
  enableReorder?: boolean
  reorderBannerEnabled?: boolean
  reorderHeaderButton?: boolean
  reorderHeaderHintSeconds?: number
  reorderFloatSeconds?: number
  reorderPosition?: 'top' | 'bottom' | 'left' | 'right'
  reorderTitle?: string
  reorderImageUrl?: string
  reorderFontSize?: number
  reorderFontWeight?: number
  reorderColor?: string
  reorderFont?: string
  reorderButtonStyle?: 'solid' | 'outline' | 'slide'
  reorderButtonSize?: number
  reorderButtonColor?: string
  reorderScale?: number
  reorderInset?: number
  contentBlocks?: ContentBlock[]
  blockGroups?: BlockGroup[]
  ads?: Ad[]
  hiddenCategoryIds?: string[]
  /** Kiosk mode: a full-screen ordering layout for tablets */
  kiosk?: KioskConfig
  homePage?: {
    enabled?: boolean
    title?: string
    subtitle?: string
    buttonLabel?: string
    buttonColor?: string
    imageUrl?: string | null
    bgColor?: string
    pills?: { id: string; label: string; url: string; color?: string }[]
    /** A small WhatsApp button of the store on the welcome page */
    whatsappBtn?: boolean
    transition?: string
    collectCustomerData?: boolean
    /** Restaurants: ask on the welcome page if it's to eat in or to take away */
    askServiceType?: boolean
    customerFields?: { name?: boolean; phone?: boolean; address?: boolean }
    inputTextColor?: string
    inputBgColor?: string
    inputShape?: 'pill' | 'square' | 'outline'
    elementSizes?: { logo?: number; title?: number; subtitle?: number; fields?: number; button?: number }
    showLogo?: boolean
    /** A logo just for the welcome page (else the store's) */
    logoUrl?: string | null
    /** Kiosk: the new customer's steps inside a box of this color */
    newStepsBox?: { enabled?: boolean; color?: string }
    /** Where the Empezar button sits: under the text, or at the bottom of the screen */
    buttonPosition?: 'content' | 'bottom'
    images?: { id: string; url: string; x: number; y: number; width: number; height: number; flipped?: boolean }[]
    inactivityTimeout?: { enabled?: boolean; minutes?: number }
    orderReturnTimeout?: { enabled?: boolean; seconds?: number }
    reveal?: {
      greeting?: string
      subtitlePrefix?: string
      skipLabel?: string
      bgColor?: string
      nameColor?: string
      accentColor?: string
      fontFamily?: string
      seconds?: number
      showSkip?: boolean
      logoInsteadOfText?: boolean
    }
  }
}
type Store = {
  id: string; name: string; slug: string
  logo_url: string | null; banner_url: string | null
  description: string | null; whatsapp: string | null; instagram: string | null
  payment_methods: unknown; template: string | null
  store_currency?: string | null
  // where the store is: the delivery map opens here
  store_lat?: number | null
  store_lng?: number | null
  brand_color?: string | null
  operating_hours?: OperatingHours | null
  template_config?: TemplateConfig | null
  checkout_settings?: {
    requireName?: boolean; requirePhone?: boolean
    showLocationBox?: boolean
    allowNotes?: boolean; minOrder?: string
    deliveryEnabled?: boolean; deliveryFee?: string
    deliveryTypes?: { delivery?: boolean; pickup?: boolean; national?: boolean }
    shippingAgencies?: { id: string; name: string; logoUrl: string }[]
    pickupLocations?: { id: string; name: string; address: string }[]
    requirePaymentMethod?: boolean; requirePaymentProof?: boolean
    whatsappFloating?: boolean
    showBcvInSummary?: boolean
    /** the price in Bs (the store's rate) under each product's price */
    showBsOnProducts?: boolean
    rateMode?: 'bcv' | 'custom'
    showLocationLink?: boolean
    // Whether the payment proof's link goes in the WhatsApp message (on unless false)
    showProofLink?: boolean
    orderTitle?: string
    // Set from app/dashboard/configuracion, not this file's own settings page.
    showTrackBtn?: boolean
    // Checkout one step at a time (cart, delivery & location, details, payment) also on a phone
    stepCheckout?: boolean
    // Falls back to the store's general accent (cfg.accentColor) via CSS
    // when unset — see --sf-checkout-accent-color in pageStyle.
    accentColor?: string
    // "¿Te provoca algo más?" in the checkout: products from these
    // categories offered under the cart (Checkout → Sugerencias)
    suggestions?: { enabled?: boolean; title?: string; categoryIds?: string[] }
  } | null
}


function toEmbedUrl(url: string): string {
  const yt = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/)
  if (yt) return `https://www.youtube.com/embed/${yt[1]}`
  const vm = url.match(/vimeo\.com\/(\d+)/)
  if (vm) return `https://player.vimeo.com/video/${vm[1]}`
  return url
}

// Mirrors store.css's .sf-prsize-*/.sf-imgsize-*/.sf-vsize-* declarations —
// "medium" is each element's own un-prefixed (em-based) default, since
// there's no .sf-prsize-medium class in the stylesheet to copy from.
const PRICE_SIZE_CSS: Record<'small' | 'medium' | 'large', string> = {
  small: '.sf-card-price{font-size:12px!important}.sf-esc-price{font-size:11px!important}.sf-cat-price{font-size:12px!important}.sf-vit-hero-price{font-size:20px!important}',
  medium: '.sf-card-price{font-size:1.07em!important}.sf-esc-price{font-size:0.87em!important}.sf-cat-price{font-size:1em!important}.sf-vit-hero-price{font-size:1.73em!important}',
  large: '.sf-card-price{font-size:20px!important}.sf-esc-price{font-size:16px!important}.sf-cat-price{font-size:19px!important}.sf-vit-hero-price{font-size:32px!important}',
}
const PHOTO_SIZE_CSS: Record<'small' | 'medium' | 'large', string> = {
  small: '.sf-card-img-wrap{aspect-ratio:4/3!important}.sf-esc-img{width:48px!important;height:48px!important}.sf-cat-img{width:52px!important;height:52px!important}.sf-vit-hero-img-wrap{aspect-ratio:4/3!important}',
  medium: '.sf-card-img-wrap{aspect-ratio:1!important}.sf-esc-img{width:60px!important;height:60px!important}.sf-cat-img{width:68px!important;height:68px!important}.sf-vit-hero-img-wrap{aspect-ratio:1!important}',
  large: '.sf-card-img-wrap{aspect-ratio:2/3!important}.sf-esc-img{width:80px!important;height:80px!important}.sf-cat-img{width:86px!important;height:86px!important}.sf-vit-hero-img-wrap{aspect-ratio:2/3!important}',
}
const VARIANT_SIZE_CSS: Record<'small' | 'medium' | 'large', string> = {
  small: '.sf-modal-chip{padding:6px 12px!important;font-size:12px!important}',
  medium: '.sf-modal-chip{padding:8px 16px!important;font-size:14px!important}',
  large: '.sf-modal-chip{padding:10px 20px!important;font-size:16px!important}',
}

// .sf-page's font-size is set inline (see pageStyle), and most component
// text is sized in em off of it — a plain !important rule at the right
// breakpoint overrides that inline value and the em-based text cascades
// with it automatically.
function buildResponsiveSizeCSS(overrides: ResponsiveSizeOverrides | undefined, minWidthPx: number): string {
  if (!overrides) return ''
  const parts: string[] = []
  if (overrides.fontSizePx !== undefined) parts.push(`.sf-page{font-size:${overrides.fontSizePx}px!important}`)
  if (overrides.categorySpacing !== undefined) parts.push(`.sf-page{--sf-cat-spacing:${overrides.categorySpacing}px!important}`)
  if (overrides.priceSize) parts.push(PRICE_SIZE_CSS[overrides.priceSize])
  if (overrides.photoSize) parts.push(PHOTO_SIZE_CSS[overrides.photoSize])
  if (overrides.variantSize) parts.push(VARIANT_SIZE_CSS[overrides.variantSize])
  if (overrides.logoSizePx !== undefined) parts.push(`.sf-nav-logo-wrap{height:${overrides.logoSizePx}px!important}`)
  if (overrides.headerHeightPx !== undefined) parts.push(`.sf-page{--sf-header-height:${overrides.headerHeightPx}px!important}.sf-topbar-inner{min-height:${overrides.headerHeightPx}px!important}`)
  if (!parts.length) return ''
  return `@media (min-width:${minWidthPx}px){${parts.join('')}}`
}

// Same idea per content block (keyed by its #sf-cb-<id> wrapper)
function buildBlockSizeCSS(blocks: ContentBlock[] | undefined, device: 'tablet' | 'desktop', minWidthPx: number): string {
  const parts: string[] = []
  for (const b of blocks ?? []) {
    const o = b.sizes?.[device]
    if (!o) continue
    const sel = `#sf-cb-${b.id}`
    if (o.spacing !== undefined) parts.push(`${sel}{margin:${o.spacing}px 0!important}`)
    if (o.fontSize !== undefined) parts.push(`${sel} .sf-block-text{font-size:${o.fontSize}px!important}`)
    if (o.imageSize !== undefined) parts.push(`${sel} .sf-block-img{max-width:${o.imageSize}%!important;margin:${o.imageSize < 100 ? '0 auto' : '0'}!important}`)
    if (o.buttonSize !== undefined) {
      const m = buttonSizeMetrics(o.buttonSize)
      parts.push(`${sel} .sf-block-btn{font-size:${m.fontSize}px!important;padding:${m.padV}px ${m.padH}px!important}`)
      parts.push(`${sel} .sf-block-slide-bar{height:${m.height}px!important;--sf-slide-thumb:${m.thumb}px!important;--sf-slide-pad:${m.pad}px!important}`)
      parts.push(`${sel} .sf-block-slide-label{font-size:${Math.max(10, m.fontSize - 2)}px!important}`)
    }
    if (o.buttonWidth !== undefined) parts.push(`${sel} .sf-block-btn,${sel} .sf-block-slide-bar{width:${o.buttonWidth ? `${o.buttonWidth}px` : 'auto'}!important}`)
  }
  return parts.length ? `@media (min-width:${minWidthPx}px){${parts.join('')}}` : ''
}

// Instagram, Facebook, TikTok... open links in their own browser, which often
// refuses the GPS with no way for the customer to allow it
function inAppBrowserName(): string | null {
  if (typeof navigator === 'undefined') return null
  const ua = navigator.userAgent
  if (/Instagram/i.test(ua)) return 'Instagram'
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook'
  if (/TikTok|musical_ly|BytedanceWebview/i.test(ua)) return 'TikTok'
  if (/Snapchat/i.test(ua)) return 'Snapchat'
  return null
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLng = (lng2 - lng1) * Math.PI / 180
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function buildCartKey(productId: string, color?: string, variables?: Record<string, string[] | string>): string {
  const parts = [productId]
  if (color) parts.push(color)
  if (variables) Object.entries(variables).sort(([a],[b]) => a.localeCompare(b)).forEach(([k,v]) => parts.push(`${k}:${variableValueLabel(v)}`))
  return parts.join('|||')
}

// Payment-proof photos come straight off a phone camera (often several MB) and
// were being uploaded as-is, blocking order submission on the upload — this
// shrinks them client-side (long edge capped, re-encoded as JPEG) so the file
// that actually gets uploaded at submit time is a fraction of the size.
function compressImage(file: File, maxDimension = 1600, quality = 0.75): Promise<File> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      let { width, height } = img
      if (width > maxDimension || height > maxDimension) {
        const scale = maxDimension / Math.max(width, height)
        width = Math.round(width * scale)
        height = Math.round(height * scale)
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) { reject(new Error('no canvas context')); return }
      ctx.drawImage(img, 0, 0, width, height)
      canvas.toBlob(blob => {
        if (!blob) { reject(new Error('toBlob failed')); return }
        resolve(new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }))
      }, 'image/jpeg', quality)
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image load failed')) }
    img.src = url
  })
}

const WA_ICON = (
  <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
  </svg>
)
const IG_ICON = (
  <svg viewBox="0 0 24 24" fill="currentColor" width="15" height="15">
    <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
  </svg>
)

const SERVICE_OPTIONS: { id: 'dine_in' | 'takeout'; label: string }[] = [
  { id: 'dine_in', label: 'Comer aquí' },
  { id: 'takeout', label: 'Para llevar' },
]

function ServiceIcon({ id, size }: { id: 'dine_in' | 'takeout'; size: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width={size} height={size} aria-hidden="true">
      {id === 'dine_in'
        ? <path d="M7 2v7a2 2 0 0 0 2 2v11M5 2v5M9 2v5M17 2c-2 1-3 4-3 7 0 2 1 3 3 3v10" />
        : <><path d="M5 8h14l1 13H4L5 8Z" /><path d="M9 11V6a3 3 0 0 1 6 0v5" /></>}
    </svg>
  )
}

export default function StoreShell({ store, products, categories = [], initialBcvRate = null, initialDeliveryZones = [], mapboxToken = '' }: { store: Store; products: Product[]; categories: { id: string; name: string; position: number }[]; initialBcvRate?: number | null; initialDeliveryZones?: DeliveryZone[]; mapboxToken?: string }) {
  const t = useT()
  const router = useRouter()
  const searchParams = useSearchParams()
  // The dashboard's storefront preview links here with ?preview=1 so it always
  // opens straight on the catalog, skipping the home splash screen — that
  // preview is for editing the storefront's own appearance, not the splash.
  const isDashboardPreview = searchParams.get('preview') === '1'
  // The checkout editor links here with ?previewCheckout=1 to show the real
  // checkout rendering (design, required fields, payment methods) instead of
  // a hand-built mockup — it opens straight into checkout with a sample cart
  // already in it, and handleSubmit refuses to actually place that order.
  const isCheckoutPreview = searchParams.get('previewCheckout') === '1'
  // lyte-app.com's landing page shows a real store as an example with
  // ?demo=1 — everything can be browsed, but no order is ever placed
  const isDemo = searchParams.get('demo') === '1'
  // Closed by hand (or outside its hours, if it asked for that): browsing stays, ordering stops.
  // Re-checked every minute so a closing shows without reloading; the server refuses orders too.
  const [openState, setOpenState] = useState<OpenState>(() => storeOpenState(store.checkout_settings as CloseSettings | null, store.operating_hours))
  const [closedNotice, setClosedNotice] = useState(false)
  const closedNow = !openState.open && !isDashboardPreview && !isCheckoutPreview && !isDemo
  const closedText = openState.open ? '' : openState.message
  useEffect(() => {
    let stop = false
    const check = () => fetch(`/api/store-status?storeId=${store.id}`, { cache: 'no-store' })
      .then(r => r.json()).then((s: OpenState) => { if (!stop && s && typeof s.open === 'boolean') setOpenState(s) }).catch(() => {})
    const id = setInterval(check, 60_000)
    return () => { stop = true; clearInterval(id) }
  }, [store.id])
  useEffect(() => installImageFallback(), [])
  // Inside a dashboard preview (an iframe) the device's notch inset means
  // nothing — zero it (see --sf-safe-top in store.css)
  useEffect(() => {
    if (isDashboardPreview || isCheckoutPreview || window.self !== window.top) document.documentElement.classList.add('sf-in-preview')
  }, [isDashboardPreview, isCheckoutPreview])
  // Fades out the server-rendered logo loading screen (#sf-boot, see
  // page.tsx) once the page has stopped moving: window load (banner, logo
  // and other eager images sized), web fonts ready, then two frames for the
  // measured header/ad offsets to apply. Capped so a slow image can't hold
  // the store hostage, with a short floor so fast loads don't just flash.
  useEffect(() => {
    const el = document.getElementById('sf-boot')
    if (!el) return
    let done = false
    const hide = () => {
      if (done) return
      done = true
      const wait = Math.max(0, 450 - performance.now())
      setTimeout(() => {
        el.classList.add('out')
        setTimeout(() => el.classList.add('gone'), 320)
      }, wait)
    }
    const loaded = document.readyState === 'complete'
      ? Promise.resolve()
      : new Promise<void>(resolve => window.addEventListener('load', () => resolve(), { once: true }))
    // A welcome page with a video background: the loading screen stays
    // until the video is actually playing (not a blank or frozen frame). If
    // the device won't autoplay it (power saving), having it ready to play
    // is enough — the first touch starts it. Never more than VIDEO_BOOT_MAX.
    const welcomeVideo = document.querySelector('.sf-splash-bg-img')
    let videoGrace: ReturnType<typeof setTimeout> | undefined
    const videoReady = welcomeVideo instanceof HTMLVideoElement
      ? new Promise<void>(resolve => {
          const v = welcomeVideo
          if (!v.paused && v.readyState >= 3) { resolve(); return }
          v.addEventListener('playing', () => resolve(), { once: true })
          v.addEventListener('error', () => resolve(), { once: true })
          v.addEventListener('canplay', () => { videoGrace = setTimeout(resolve, 1500) }, { once: true })
        })
      : Promise.resolve()
    Promise.all([loaded, document.fonts?.ready ?? Promise.resolve(), videoReady])
      .then(() => requestAnimationFrame(() => requestAnimationFrame(hide)))
    const cap = setTimeout(hide, welcomeVideo instanceof HTMLVideoElement ? VIDEO_BOOT_MAX : 3500)
    return () => { clearTimeout(cap); clearTimeout(videoGrace) }
  }, [])
  const [cart, setCart]                   = useState<Record<string, CartItem>>(() => {
    if (!isCheckoutPreview) return {}
    return Object.fromEntries(products.slice(0, 2).map(p => [p.id, {
      id: p.id, productId: p.id, name: p.name, price: p.price, extraPrice: 0,
      image_url: p.image_url, quantity: 1,
    }]))
  })
  const [view, setView]                   = useState<'catalog' | 'checkout' | 'confirmed' | 'splash' | 'reveal'>(() =>
    isCheckoutPreview ? 'checkout' : (!isDashboardPreview && store.template_config?.homePage?.enabled) ? 'splash' : 'catalog'
  )
  // The storefront is in the DOM (under the welcome overlay) in these views,
  // so its layout measurements need to run there too.
  const catalogMounted = view === 'catalog' || view === 'splash' || view === 'reveal'
  // Storefront → checkout hand-off: the store logo pulses center-screen for
  // a beat (fade in → switch view underneath → fade out) instead of a hard cut.
  const [coTransition, setCoTransition] = useState<'in' | 'out' | null>(null)
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [splashLeaving, setSplashLeaving] = useState(false)
  const [catalogEnter, setCatalogEnter] = useState(false)
  const [customerCedula, setCustomerCedula] = useState('')
  const [cedulaStatus, setCedulaStatus] = useState<'idle' | 'checking' | 'found' | 'new'>('idle')
  // "Slide to reveal" bar shown before the cedula keypad, for a bit of interactivity
  const [keypadRevealed, setKeypadRevealed] = useState(false)
  // Kiosk: a new customer's details, one step at a time (name, phone, address)
  const [newStepIdx, setNewStepIdx] = useState(0)
  const [cedulaSlideProgress, setCedulaSlideProgress] = useState(0)
  const [cedulaSliding, setCedulaSliding] = useState(false)
  const cedulaSlideBarRef = useRef<HTMLDivElement | null>(null)
  const cedulaSlideDraggingRef = useRef(false)
  const [splashError, setSplashError] = useState('')
  const [locationLabel, setLocationLabel] = useState('')
  const [lastOrder, setLastOrder] = useState<LastOrder | null>(null)
  const [showReorder, setShowReorder] = useState(false)
  const reorderCheckedRef = useRef(false)

  useEffect(() => {
    if (store.whatsapp) router.prefetch(`/${store.slug}/pedido`)
  }, [store.whatsapp, store.slug, router])

  useEffect(() => {
    if (view !== 'reveal') return
    const seconds = store.template_config?.homePage?.reveal?.seconds ?? 3.2
    revealTimerRef.current = setTimeout(() => finishReveal(), seconds * 1000)
    return () => { if (revealTimerRef.current) clearTimeout(revealTimerRef.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])

  useEffect(() => {
    loadRevealFont(store.template_config?.homePage?.reveal?.fontFamily)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.template_config?.homePage?.reveal?.fontFamily])

  useEffect(() => {
    if (!catalogEnter) return
    const t = setTimeout(() => setCatalogEnter(false), 550)
    return () => clearTimeout(t)
  }, [catalogEnter])

  // Logo-morph transition: the splash logo flies to its real spot in the
  // storefront header (a measured FLIP animation, not a canned keyframe).
  type LogoRect = { top: number; left: number; width: number; height: number }
  const splashLogoRef  = useRef<HTMLImageElement>(null)
  const catalogLogoRef = useRef<HTMLDivElement>(null)
  const [logoMorphStart, setLogoMorphStart]   = useState<LogoRect | null>(null)
  const [logoMorphEnd, setLogoMorphEnd]       = useState<LogoRect | null>(null)
  const [logoMorphFlying, setLogoMorphFlying] = useState(false)

  // The dashboard's home-screen photo editor places images by dragging them
  // around a fixed 380px-wide phone mockup, storing x/y/width/height as raw
  // pixels from that mockup. Rendered as-is on a real phone (which is rarely
  // exactly 380px wide) they land in the wrong spot — this measures the
  // splash screen's real width and scales those pixel values to match it.
  const splashScreenRef = useRef<HTMLDivElement>(null)
  const [splashScale, setSplashScale] = useState(1)
  const [splashOffsetX, setSplashOffsetX] = useState(0)
  useEffect(() => {
    if (view !== 'splash') return
    const measure = () => {
      const w = splashScreenRef.current?.getBoundingClientRect().width
      if (!w) return
      // The design is a 380×780 phone. Phones scale by width as always; on
      // bigger screens it's capped by the height too (scaling by width alone
      // made a landscape iPad's logo, titles and photos gigantic) and the
      // photos keep their arrangement, centered.
      const s = w < 600 ? w / 380 : Math.max(1, Math.min(w / 380, window.innerHeight / 780))
      setSplashScale(s)
      setSplashOffsetX(w < 600 ? 0 : (w - 380 * s) / 2)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [view])

  useEffect(() => {
    if (!logoMorphStart || view !== 'catalog' || logoMorphEnd) return
    const raf = requestAnimationFrame(() => {
      const el = catalogLogoRef.current
      if (el) {
        const r = el.getBoundingClientRect()
        setLogoMorphEnd({ top: r.top, left: r.left, width: r.width, height: r.height })
        requestAnimationFrame(() => setLogoMorphFlying(true))
      } else {
        setLogoMorphStart(null)
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [logoMorphStart, logoMorphEnd, view])
  const [customerName, setCustomerName]   = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerNotes, setCustomerNotes] = useState('')

  useEffect(() => {
    if (!store.template_config?.enableReorder) return
    const ph = customerPhone.replace(/\D/g, '')
    if (!ph || reorderCheckedRef.current) return
    reorderCheckedRef.current = true
    fetch(`/api/last-order?store_id=${store.id}&phone=${ph}`)
      .then(res => res.json())
      .then(json => {
        if (json.found && Array.isArray(json.items) && json.items.length > 0) {
          setLastOrder({ orderId: json.orderId, items: json.items })
          if (store.template_config?.reorderBannerEnabled !== false) setShowReorder(true)
        }
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerPhone])

  // Auto-hides the floating "Repetir pedido" card after the configured
  // number of seconds — 0 (or unset) means it stays until closed by hand.
  useEffect(() => {
    if (!showReorder) return
    const seconds = store.template_config?.reorderFloatSeconds
    if (!seconds || seconds <= 0) return
    const t = setTimeout(() => setShowReorder(false), seconds * 1000)
    return () => clearTimeout(t)
  }, [showReorder, store.template_config?.reorderFloatSeconds])

  // Header "repeat order" button: a lighter-weight alternative to the
  // floating card — a brief hint bubble nudges the customer toward it once,
  // right when a recent order is found (same trigger as the card above).
  const [showHeaderReorderHint, setShowHeaderReorderHint] = useState(false)
  const [headerReorderEmpty, setHeaderReorderEmpty] = useState(false)
  const headerReorderHintShownRef = useRef(false)

  useEffect(() => {
    if (!store.template_config?.reorderHeaderButton || !lastOrder || headerReorderHintShownRef.current) return
    headerReorderHintShownRef.current = true
    setShowHeaderReorderHint(true)
    const seconds = store.template_config?.reorderHeaderHintSeconds ?? 2
    const t = setTimeout(() => setShowHeaderReorderHint(false), seconds * 1000)
    return () => clearTimeout(t)
  }, [store.template_config?.reorderHeaderButton, store.template_config?.reorderHeaderHintSeconds, lastOrder])

  function handleHeaderReorderClick() {
    setShowHeaderReorderHint(false)
    if (lastOrder) {
      reorderLast()
    } else {
      setHeaderReorderEmpty(true)
      const seconds = store.template_config?.reorderHeaderHintSeconds ?? 2
      setTimeout(() => setHeaderReorderEmpty(false), seconds * 1000)
    }
  }

  // Ads: each one schedules its own reveal (immediately, or after its
  // configured delay), skipping ones already dismissed this device when
  // marked "once per visit" — checked once on mount rather than per-ad
  // hooks, since the number of ads is dynamic and hooks can't be called
  // in a loop.
  const [adVisible, setAdVisible] = useState<Record<string, boolean>>({})
  useEffect(() => {
    const ads = (store.template_config?.ads ?? []).filter(a => a.enabled !== false)
    const timers: ReturnType<typeof setTimeout>[] = []
    for (const ad of ads) {
      if (ad.onceOnly) {
        try {
          if (localStorage.getItem(`ad-seen-${store.slug}-${ad.id}`)) continue
        } catch {}
      }
      const delay = Math.max(0, ad.delaySeconds ?? 0) * 1000
      timers.push(setTimeout(() => setAdVisible(v => ({ ...v, [ad.id]: true })), delay))
    }
    return () => timers.forEach(clearTimeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.slug])

  // Auto-hides each visible ad after its own configured number of seconds —
  // 0 (or unset) means it stays until closed by hand.
  useEffect(() => {
    const ads = store.template_config?.ads ?? []
    const timers: ReturnType<typeof setTimeout>[] = []
    for (const ad of ads) {
      if (!adVisible[ad.id] || !ad.floatSeconds || ad.floatSeconds <= 0) continue
      timers.push(setTimeout(() => setAdVisible(v => ({ ...v, [ad.id]: false })), ad.floatSeconds * 1000))
    }
    return () => timers.forEach(clearTimeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adVisible, store.template_config?.ads])

  // Cycles a "rotativo" bar ad through its list of messages — one interval
  // per visible rotating ad, restarted whenever the ad list or visibility
  // changes.
  const [adMsgIndex, setAdMsgIndex] = useState<Record<string, number>>({})
  useEffect(() => {
    const ads = store.template_config?.ads ?? []
    const intervals: ReturnType<typeof setInterval>[] = []
    for (const ad of ads) {
      if (!adVisible[ad.id]) continue
      if (ad.placement !== 'bar-top' && ad.placement !== 'bar-bottom') continue
      if ((ad.barStyle ?? 'static') !== 'rotate') continue
      const msgs = (ad.messages ?? []).filter(m => m.trim())
      if (msgs.length < 2) continue
      const seconds = ad.rotateSeconds && ad.rotateSeconds > 0 ? ad.rotateSeconds : 4
      intervals.push(setInterval(() => {
        setAdMsgIndex(prev => ({ ...prev, [ad.id]: ((prev[ad.id] ?? 0) + 1) % msgs.length }))
      }, seconds * 1000))
    }
    return () => intervals.forEach(clearInterval)
  }, [adVisible, store.template_config?.ads])

  // Bottom edge (viewport-relative) of the header, so a "bar-top" ad can
  // anchor itself just below it instead of always sitting at the very top
  // of the screen. The header is sticky/fixed in its configurable layouts,
  // so its on-screen bottom edge is constant once settled — measured on
  // mount and on size changes only (no scroll listener: re-measuring on
  // every scroll frame re-rendered this whole component and made
  // scrolling visibly laggy for no benefit here).
  const [adBarHeaderBottom, setAdBarHeaderBottom] = useState(0)
  // The category nav's own height (not its current bottom edge — that's
  // scroll-dependent before it engages its sticky position, unlike the
  // header, which sits at the very top from the start). Combined below
  // with its sticky offset (which is scroll-independent) to get the
  // bottom edge it will actually have once stuck.
  const [catNavOwnHeight, setCatNavOwnHeight] = useState(0)
  useEffect(() => {
    if (!catalogMounted) return
    const header = document.querySelector<HTMLElement>('.sf-topbar')
    const catNav = document.querySelector<HTMLElement>('.sf-cat-nav')
    const measure = () => {
      setAdBarHeaderBottom(header ? Math.max(0, header.getBoundingClientRect().bottom) : 0)
      setCatNavOwnHeight(catNav ? catNav.getBoundingClientRect().height : 0)
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (header) ro.observe(header)
    if (catNav) ro.observe(catNav)
    return () => ro.disconnect()
  }, [view])

  // A "bar-top" ad anchored to "arriba de todo" floats above the header —
  // this pushes the header (and everything below it) down by the ad's
  // (analytically estimated, not measured) height so the two sit stacked
  // instead of the ad overlapping the header, correct from the very first
  // render an ad becomes visible.
  const topScreenAdEstimate = (store.template_config?.ads ?? [])
    .filter(a => a.enabled !== false && a.placement === 'bar-top' && (a.topAnchor ?? 'screen') === 'screen' && adVisible[a.id])
    .reduce((sum, a) => sum + estimateAdBarHeight(a), 0)
  // ...then corrected to the bar's real rendered height once it's on screen
  // (fonts and line-height can make it a few px taller than the estimate,
  // which tucked the header under the ad's bottom edge)
  const [topScreenAdMeasured, setTopScreenAdMeasured] = useState(0)
  useEffect(() => {
    if (!topScreenAdEstimate) return
    const measure = () => {
      const h = Array.from(document.querySelectorAll<HTMLElement>('[data-sf-ad-screen-bar]'))
        .reduce((sum, el) => sum + el.offsetHeight, 0)
      setTopScreenAdMeasured(h)
    }
    measure()
    const ro = new ResizeObserver(measure)
    document.querySelectorAll('[data-sf-ad-screen-bar]').forEach(el => ro.observe(el))
    return () => ro.disconnect()
  }, [topScreenAdEstimate])
  const topScreenAdHeight = topScreenAdEstimate ? (topScreenAdMeasured || topScreenAdEstimate) : 0

  // A "debajo del encabezado" ad sits between the header and the category
  // nav — the nav's own sticky offset needs to grow by this ad's real
  // rendered height, or the nav sticks right where the ad already is and
  // covers it while scrolling. Measured (not estimated) since it only has
  // to be right once settled, same as the header/catnav bottom edges above.
  const [headerAdHeight, setHeaderAdHeight] = useState(0)
  useEffect(() => {
    if (!catalogMounted) return
    const measure = () => {
      const els = document.querySelectorAll<HTMLElement>('[data-sf-ad-header-bar="1"]')
      setHeaderAdHeight(Array.from(els).reduce((sum, el) => sum + el.getBoundingClientRect().height, 0))
    }
    measure()
    const ro = new ResizeObserver(measure)
    document.querySelectorAll<HTMLElement>('[data-sf-ad-header-bar="1"]').forEach(el => ro.observe(el))
    return () => ro.disconnect()
  }, [view, adVisible, store.template_config?.ads])

  function closeAd(ad: Ad) {
    setAdVisible(v => ({ ...v, [ad.id]: false }))
    if (ad.onceOnly) {
      try { localStorage.setItem(`ad-seen-${store.slug}-${ad.id}`, '1') } catch {}
    }
  }

  function activateAd(ad: Ad) {
    if (ad.linkTarget === 'product' && ad.linkProductId) {
      const p = products.find(pr => pr.id === ad.linkProductId)
      if (p) openProductModal(p)
    } else if (ad.linkTarget === 'category' && ad.linkCategoryId) {
      const cat = categories.find(c => c.id === ad.linkCategoryId)
      if (cat) openFocusCategory(cat)
    } else if (ad.linkTarget === 'url' && ad.linkUrl?.trim()) {
      window.open(ad.linkUrl, '_blank', 'noopener,noreferrer')
    }
  }

  function reorderLast() {
    if (!lastOrder) return
    const next: Record<string, CartItem> = {}
    for (const item of lastOrder.items) {
      const product = item.product_id ? products.find(p => p.id === item.product_id) : undefined
      const color = item.selected_options?.color
      const variables = item.selected_options?.variables
      const key = buildCartKey(item.product_id ?? item.product_name, color, variables)
      const variablePrice = product?.options?.variables
        ? Object.entries(variables ?? {}).reduce((sum, [label, value]) => {
            const group = product.options!.variables!.find(g => g.label === label)
            return sum + variableValues(value).reduce((s, v) => {
              const choice = group?.choices.map(normalizeChoice).find(c => c.value === v)
              return s + (choice?.price ?? 0)
            }, 0)
          }, 0)
        : 0
      const extraPrice = (item.selected_options?.additionals ?? []).reduce((s, a) => s + (a.price || 0), 0) + variablePrice
      next[key] = {
        id: key,
        productId: item.product_id ?? undefined,
        name: product?.name ?? item.product_name,
        price: product?.price ?? item.product_price,
        extraPrice,
        image_url: product?.image_url ?? null,
        quantity: item.quantity,
        options: product?.options ?? undefined,
        selectedOptions: item.selected_options ?? undefined,
      }
    }
    setCart(next)
    setShowReorder(false)
    goToCheckout()
  }
  const [pickedPayment, setSelectedPayment]   = useState('')
  const [paymentFreeText, setPaymentFreeText]   = useState('')
  const bcvRate = initialBcvRate ?? null
  const [paymentProofFile, setPaymentProofFile]       = useState<File | null>(null)
  const [paymentProofPreview, setPaymentProofPreview] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError]           = useState('')
  // Débito inmediato: the order exists, the customer pays it in this sheet;
  // handleSubmit waits on it (the resolver below) before finishing up
  const [bankDebit, setBankDebit]   = useState<{ orderId: string; phone: string } | null>(null)
  const bankDebitDone = useRef<((r: BankDebitResult) => void) | null>(null)
  const [orderId, setOrderId]       = useState('')
  // Kiosk: this order is being paid cash at the kiosk — the customer waits
  // there until the staff (alerted on the Caja screen) collects it
  // (kind: cash, or card on the store's point-of-sale terminal; ves: the
  // amount in bolívares, when the method is charged in Bs)
  const [kioskCash, setKioskCash] = useState<{ id: string; total: number; ves: number | null; number: number | null; paid: boolean; kind: 'cash' | 'pos' } | null>(null)
  const [deliveryTrackId, setDeliveryTrackId] = useState('')
  const [pickupTrackId, setPickupTrackId]     = useState('')
  const [locationState, setLocationState] = useState<'idle' | 'requesting' | 'granted' | 'denied'>('idle')
  // why sharing the location didn't work (shown while the state is back to idle)
  const [locationNote, setLocationNote] = useState('')
  const [showMapPicker, setShowMapPicker] = useState(false)
  const [customerLat, setCustomerLat] = useState<number | null>(null)
  const [customerLng, setCustomerLng] = useState<number | null>(null)
  // "Confirma tu ubicación" before sending: the point the customer checked (another point asks again)
  const [locConfirm, setLocConfirm] = useState(false)
  const locConfirmedKey = useRef('')
  const [locMapFailed, setLocMapFailed] = useState(false)
  const [deliveryZones] = useState<DeliveryZone[]>(initialDeliveryZones)
  // Worked out on every render rather than set from an effect, so it can never lag behind the location
  const matchedZone: DeliveryZone | null = customerLat !== null && customerLng !== null
    ? (deliveryZones
        .filter(z => haversineMeters(customerLat, customerLng, z.center_lat, z.center_lng) <= z.radius_m)
        .sort((a, b) => a.radius_m - b.radius_m)[0] ?? null)
    : null
  const locKey = customerLat !== null && customerLng !== null ? `${customerLat.toFixed(5)},${customerLng.toFixed(5)}` : ''
  const [customerAddress, setCustomerAddress] = useState('')
  const [customerCity, setCustomerCity] = useState('')
  const [customerState, setCustomerState] = useState('')
  const [shippingName, setShippingName] = useState('')
  const [shippingCedula, setShippingCedula] = useState('')
  const [shippingPhone, setShippingPhone] = useState('')
  const [selectedAgencyId, setSelectedAgencyId] = useState<string | null>(null)
  const [selectedPickupLocationId, setSelectedPickupLocationId] = useState<string | null>(null)
  const [agencyAddress, setAgencyAddress] = useState('')
  const [savedLocations, setSavedLocations] = useState<SavedLocation[]>([])
  const [selectedLocId, setSelectedLocId]   = useState<string | null>(null)
  const [showNewLoc, setShowNewLoc]         = useState(false)
  const [newLocLabel, setNewLocLabel]       = useState('')
  const [showSavePrompt, setShowSavePrompt] = useState(false)
  const [deliveryType, setDeliveryType] = useState<'delivery' | 'pickup' | 'national'>(() => {
    const dt = store.checkout_settings?.deliveryTypes
    if (dt?.delivery !== false) return 'delivery'
    if (dt?.pickup) return 'pickup'
    if (dt?.national) return 'national'
    return 'delivery'
  })
  // Eat in / take away, when the store asks for it on its welcome page
  const [serviceType, setServiceType] = useState<'dine_in' | 'takeout' | null>(null)
  const [serviceMissing, setServiceMissing] = useState(false)
  // With the question on, the welcome page has a second step after its button
  const [splashStep, setSplashStep] = useState<'welcome' | 'service'>('welcome')
  const servicePicked = useRef(false)

  // Kiosk mode: tablets (a touch screen whose shorter side is 600px or
  // more, so never a phone turned sideways) get the kiosk layout, and so
  // does any screen opened with ?kiosko=1 (kept for the visit, so it
  // survives going to the order confirmation and back). The dashboard
  // previews only show it when they ask for it with that same param.
  const [kioskForced, setKioskForced] = useState(false)
  const [tabletScreen, setTabletScreen] = useState(false)
  const [kioskDraft, setKioskDraft] = useState<KioskConfig | null>(null)
  const [kioskCatId, setKioskCatId] = useState<string | null>(null)
  // Kiosk "Inicio" with products in the cart: asks before starting over
  const [kioskHomeAsk, setKioskHomeAsk] = useState(false)
  // Kiosk: the diet filter in the header (GF / VG / V / P picked) and its panel
  const [dietFilter, setDietFilter] = useState<string[]>([])
  const [dietPanel, setDietPanel] = useState(false)
  // Kiosk: the product's full-resolution photo is still loading (the loading screen shows)
  const [kioskPhotoWait, setKioskPhotoWait] = useState(false)
  // Kiosk: the welcome video was just put back in step with the other kiosks (a short notice)
  const [videoSynced, setVideoSynced] = useState(false)
  const [coStep, setCoStep] = useState<CoStep>('cart')
  // Kiosk: the payment proof is taken with the tablet's front camera
  const [proofCamOpen, setProofCamOpen] = useState(false)
  const kioskMainRef = useRef<HTMLElement>(null)
  useEffect(() => {
    let forced = searchParams.get('kiosko') === '1'
    try {
      if (forced && !isDashboardPreview) sessionStorage.setItem('lyte-kiosko', '1')
      else if (!isDashboardPreview && sessionStorage.getItem('lyte-kiosko') === '1') forced = true
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setKioskForced(forced)
    setTabletScreen(window.matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) >= 600)
  }, [searchParams, isDashboardPreview])
  // The kiosk editor sends its unsaved settings to its preview
  useEffect(() => {
    if (!isDashboardPreview) return
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return
      if (e.data?.type === 'lyte-kiosk-cat' && typeof e.data.categoryId === 'string') { setKioskCatId(e.data.categoryId); return }
      if (e.data?.type !== 'lyte-kiosk-draft') return
      setKioskDraft((e.data.kiosk as KioskConfig | null) ?? null)
    }
    window.addEventListener('message', onMsg)
    if (window.parent !== window) window.parent.postMessage({ type: 'lyte-kiosk-ready' }, window.location.origin)
    return () => window.removeEventListener('message', onMsg)
  }, [isDashboardPreview])
  const kioskCfg = kioskDraft ?? store.template_config?.kiosk
  const kioskActive = !!kioskCfg?.enabled && (kioskForced || (tabletScreen && !isDashboardPreview && !isCheckoutPreview))

  // A kiosk screen never moves as a whole (no scrolling up/down, no
  // bounce): only the areas made to scroll do — the products, the category
  // row, a long checkout step, a product's options. A drag anywhere else is
  // stopped before the browser can move the page.
  useEffect(() => {
    if (!kioskActive) return
    const html = document.documentElement
    html.classList.add('sf-kiosk-lock')
    window.scrollTo(0, 0)
    const onMove = (e: TouchEvent) => {
      let el = e.target as HTMLElement | null
      while (el && el !== document.body && el !== html) {
        if (el.matches('.mapboxgl-map, .sf-splash-slide-bar')) return
        const cs = getComputedStyle(el)
        if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) return
        if (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) return
        el = el.parentElement
      }
      if (e.cancelable) e.preventDefault()
    }
    document.addEventListener('touchmove', onMove, { passive: false })
    return () => {
      html.classList.remove('sf-kiosk-lock')
      document.removeEventListener('touchmove', onMove)
    }
  }, [kioskActive])
  // Kiosk touch: a tap counts even when the finger slides a little. Safari
  // takes a few pixels of movement inside a scrolling area (the products,
  // a product's options, a checkout step) as the start of a scroll and drops
  // the tap — on a kiosk that reads as "it didn't take my touch". When a
  // short touch that barely moved ends on something tappable and the
  // browser didn't click it, it gets clicked. Not when the touch was
  // stopping a scroll still gliding, and not for what handles touch on its
  // own (number pad, slide-to-start, the photo zoom).
  useEffect(() => {
    if (!kioskActive) return
    const TAPPABLE = 'button, a[href], label, summary, [role="button"], input[type="checkbox"], input[type="radio"], .sf-modal-extra, .sf-payment-opt'
    const OWN = '.sf-splash-keypad-btn, [class*="slide-bar"], .sf-kzoom, input, textarea, select'
    let start: { x: number; y: number; t: number; el: HTMLElement; far: boolean } | null = null
    let lastScroll = 0
    let lastClick = 0
    const onScroll = () => { lastScroll = performance.now() }
    const onClick = () => { lastClick = performance.now() }
    const onStart = (e: TouchEvent) => {
      start = null
      if (e.touches.length !== 1) return
      const target = e.target as HTMLElement | null
      if (!target?.closest || target.closest(OWN)) return
      const el = target.closest(TAPPABLE) as HTMLElement | null
      if (!el || (el as HTMLButtonElement).disabled) return
      // a touch that stops a scroll still gliding is just that, not a tap
      if (performance.now() - lastScroll < 120) return
      const t = e.touches[0]
      start = { x: t.clientX, y: t.clientY, t: performance.now(), el, far: false }
    }
    const onMove = (e: TouchEvent) => {
      if (!start) return
      if (e.touches.length !== 1) { start = null; return }
      const t = e.touches[0]
      if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > 22) start.far = true
    }
    const onEnd = (e: TouchEvent) => {
      const s = start
      start = null
      if (!s || s.far || performance.now() - s.t > 420) return // a hold is not a tap (an option's hold shows its nutrition)
      const t = e.changedTouches[0]
      if (t && Math.hypot(t.clientX - s.x, t.clientY - s.y) > 22) return
      const endedAt = performance.now()
      // give the browser's own click its moment first
      setTimeout(() => {
        if (lastClick >= endedAt - 5 || !s.el.isConnected || (s.el as HTMLButtonElement).disabled) return
        s.el.click()
      }, 90)
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    document.addEventListener('click', onClick, true)
    document.addEventListener('touchstart', onStart, { capture: true, passive: true })
    document.addEventListener('touchmove', onMove, { capture: true, passive: true })
    document.addEventListener('touchend', onEnd, { capture: true, passive: true })
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true })
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('touchstart', onStart, { capture: true })
      document.removeEventListener('touchmove', onMove, { capture: true })
      document.removeEventListener('touchend', onEnd, { capture: true })
    }
  }, [kioskActive])
  const [installPrompt, setInstallPrompt] = useState<Event & { prompt(): void } | null>(null)
  const [showIosHint, setShowIosHint] = useState(false)
  const [isIos, setIsIos]   = useState(false)
  const [installed, setInstalled] = useState(false)
  const [activeCatId, setActiveCatId] = useState<string | null>(null)
  const [headerHeightMeasured, setHeaderHeightMeasured] = useState<number | null>(null)
  const [catNavHeightMeasured, setCatNavHeightMeasured] = useState<number | null>(null)
  const [menuOpen, setMenuOpen]       = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [headerSearchOpen, setHeaderSearchOpen] = useState(false)
  // A "buttons" content block can send the shopper to a single category's
  // own focused view instead of scrolling the full catalog.
  const [focusCategory, setFocusCategory] = useState<{ id: string; name: string } | null>(null)
  // "Deslizar" button style in content blocks — drag past ~82% to activate,
  // same mechanic as the splash screen's slide-to-reveal keypad bar.
  const [blockSlideProgress, setBlockSlideProgress] = useState<Record<string, number>>({})
  const [blockSliding, setBlockSliding] = useState<Record<string, boolean>>({})
  const blockSlideBarRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const blockSlideDraggingRef = useRef<Record<string, boolean>>({})
  const [selectedVariants, setSelectedVariants] = useState<Record<string, number>>({})
  // Which photo a catalog card is showing, for products with more than one
  // photo but no color variants to swipe between instead.
  const [selectedCardPhoto, setSelectedCardPhoto] = useState<Record<string, number>>({})

  // Product options modal
  const [modalProduct, setModalProduct]       = useState<Product | null>(null)
  // Kiosk: an open product fills the screen down to the category row, which
  // stays in view underneath (its height goes to --sf-kiosk-bottom)
  useEffect(() => {
    if (!kioskActive || !modalProduct) return
    const measure = () => {
      const row = document.querySelector('.sf-kiosk-dock')
      const top = row?.getBoundingClientRect().top
      document.documentElement.style.setProperty('--sf-kiosk-bottom', `${top ? Math.max(0, window.innerHeight - top) : 0}px`)
    }
    measure()
    window.addEventListener('resize', measure)
    // the dock grows or shrinks when the nutrition card takes the bar's place
    const dock = document.querySelector('.sf-kiosk-dock')
    const ro = dock ? new ResizeObserver(measure) : null
    if (dock) ro!.observe(dock)
    return () => { window.removeEventListener('resize', measure); ro?.disconnect() }
  }, [kioskActive, modalProduct, kioskCfg?.catSize])


  // Swipe from the left screen edge to pull the side menu open (when the
  // store shows the menu button), following the finger like the product
  // modal's edge swipe does in reverse. Only touches starting in the edge
  // strip count, so horizontal product carousels and photo swipes elsewhere
  // are unaffected; mostly-vertical drags are left to scroll the page.
  // While a product is open, the store behind it must not scroll — touches
  // on the photo/header (not themselves scrollable) or a drag that runs past
  // the end of the product's own content would otherwise scroll the page.
  useEffect(() => {
    if (!modalProduct) return
    const html = document.documentElement, body = document.body
    const prev = [html.style.overflow, body.style.overflow, body.style.overscrollBehavior]
    html.style.overflow = 'hidden'
    body.style.overflow = 'hidden'
    body.style.overscrollBehavior = 'none'
    return () => { [html.style.overflow, body.style.overflow, body.style.overscrollBehavior] = prev }
  }, [!!modalProduct])

  const menuSwipeEnabled = !!store.template_config?.showMenuButton && view === 'catalog' && !modalProduct && !menuOpen && !headerSearchOpen
  useEffect(() => {
    if (!menuSwipeEnabled) return
    let g: { x0: number; y0: number; lastX: number; lastT: number; v: number; locked: boolean; drawer: HTMLElement } | null = null
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0]
      const drawer = document.querySelector<HTMLElement>('.sf-drawer')
      if (e.touches.length !== 1 || t.clientX > EDGE_SWIPE_ZONE || !drawer) { g = null; return }
      g = { x0: t.clientX, y0: t.clientY, lastX: t.clientX, lastT: e.timeStamp, v: 0, locked: false, drawer }
    }
    const onMove = (e: TouchEvent) => {
      if (!g) return
      const t = e.touches[0]
      const dx = Math.max(0, t.clientX - g.x0)
      const dy = t.clientY - g.y0
      if (!g.locked) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
        if (Math.abs(dy) > Math.abs(dx)) { g = null; return }
        g.locked = true
        g.drawer.style.transition = 'none'
      }
      e.preventDefault()
      g.v = (t.clientX - g.lastX) / Math.max(1, e.timeStamp - g.lastT)
      g.lastX = t.clientX; g.lastT = e.timeStamp
      const w = g.drawer.offsetWidth
      g.drawer.style.transform = `translateX(${Math.min(0, dx - w)}px)`
    }
    const onEnd = () => {
      const cur = g
      g = null
      if (!cur?.locked) return
      const w = cur.drawer.offsetWidth
      const dx = Math.max(0, cur.lastX - cur.x0)
      const open = dx > w * 0.35 || cur.v > 0.5
      cur.drawer.style.transition = ''
      cur.drawer.style.transform = open ? 'translateX(0)' : 'translateX(-100%)'
      if (open) setMenuOpen(true)
      // Hand control back to the .sf-drawer-open class once it's settled.
      setTimeout(() => { cur.drawer.style.transform = '' }, 300)
    }
    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchmove', onMove, { passive: false })
    document.addEventListener('touchend', onEnd)
    document.addEventListener('touchcancel', onEnd)
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', onEnd)
    }
  }, [menuSwipeEnabled])
  const [modalVars, setModalVars]             = useState<Record<string, string[]>>({})
  // Tapping one more choice than a variable allows: that chip shakes and a
  // notice says the limit was reached (n restarts both on repeated taps)
  const [maxHit, setMaxHit] = useState<{ key: string; text: string; n: number } | null>(null)
  useEffect(() => {
    if (!maxHit) return
    const t = setTimeout(() => setMaxHit(null), 2400)
    return () => clearTimeout(t)
  }, [maxHit])
  const [modalColor, setModalColor]           = useState<string | undefined>()
  const [modalAdditionals, setModalAdditionals] = useState<Set<number>>(new Set())
  const [modalNotes, setModalNotes]           = useState('')
  const [modalQty, setModalQty]               = useState(1)
  // the cart line being edited from the checkout (the modal then saves over it instead of adding)
  const [editingKey, setEditingKey]           = useState<string | null>(null)
  // 2x1: the panel with every 2x1 product ('offer' right after adding one, 'browse' from the kiosk notice)
  const [promoPanel, setPromoPanel]           = useState<'offer' | 'browse' | null>(null)
  const [modalStep, setModalStep]             = useState(0)

  // Live nutrition totals + a slow "loading in" animation whenever they change
  // (toggling a variable/additional), instead of jumping straight to the new values.
  const modalNutritionEnabled = !!modalProduct?.options?.nutrition?.enabled
  const modalNutritionAdditionals = (modalProduct?.options?.additionals ?? []).filter((_, i) => modalAdditionals.has(i))
  const modalNutritionVariableChoices = modalProduct
    ? Object.entries(modalVars).flatMap(([label, values]) => {
        const group = modalProduct!.options?.variables?.find(g => g.label === label)
        return values.map(value => group?.choices.map(normalizeChoice).find(c => c.value === value) ?? null)
      }).filter((c): c is VariableChoice => !!c)
    : []
  const modalNutrition = modalNutritionEnabled
    ? {
        calories: (modalProduct!.options!.nutrition!.calories ?? 0) + modalNutritionAdditionals.reduce((s, a) => s + (a.calories ?? 0), 0) + modalNutritionVariableChoices.reduce((s, c) => s + (c.calories ?? 0), 0),
        fat:      (modalProduct!.options!.nutrition!.fat ?? 0)      + modalNutritionAdditionals.reduce((s, a) => s + (a.fat ?? 0), 0)      + modalNutritionVariableChoices.reduce((s, c) => s + (c.fat ?? 0), 0),
        protein:  (modalProduct!.options!.nutrition!.protein ?? 0)  + modalNutritionAdditionals.reduce((s, a) => s + (a.protein ?? 0), 0)  + modalNutritionVariableChoices.reduce((s, c) => s + (c.protein ?? 0), 0),
        carbs:    (modalProduct!.options!.nutrition!.carbs ?? 0)    + modalNutritionAdditionals.reduce((s, a) => s + (a.carbs ?? 0), 0)    + modalNutritionVariableChoices.reduce((s, c) => s + (c.carbs ?? 0), 0),
      }
    : null

  const [animNutrition, setAnimNutrition] = useState<{ calories: number; fat: number; protein: number; carbs: number } | null>(null)
  const animNutritionRaf = useRef<number | null>(null)
  useEffect(() => {
    if (animNutritionRaf.current) cancelAnimationFrame(animNutritionRaf.current)
    if (!modalNutrition) { setAnimNutrition(null); return }
    const target = modalNutrition
    const start = animNutrition ?? { calories: 0, fat: 0, protein: 0, carbs: 0 }
    const startTime = performance.now()
    const duration = 900
    const ease = (t: number) => 1 - Math.pow(1 - t, 3)
    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration)
      const e = ease(t)
      setAnimNutrition({
        calories: start.calories + (target.calories - start.calories) * e,
        fat:      start.fat      + (target.fat      - start.fat)      * e,
        protein:  start.protein  + (target.protein  - start.protein)  * e,
        carbs:    start.carbs    + (target.carbs    - start.carbs)    * e,
      })
      if (t < 1) animNutritionRaf.current = requestAnimationFrame(tick)
    }
    animNutritionRaf.current = requestAnimationFrame(tick)
    return () => { if (animNutritionRaf.current) cancelAnimationFrame(animNutritionRaf.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalNutrition?.calories, modalNutrition?.fat, modalNutrition?.protein, modalNutrition?.carbs])
  const modalNutritionDisplay = modalNutritionEnabled ? (animNutrition ?? { calories: 0, fat: 0, protein: 0, carbs: 0 }) : null

  const modalNutritionRadius = 34
  const modalNutritionCircumference = 2 * Math.PI * modalNutritionRadius
  const modalNutritionTotal = modalNutritionDisplay ? modalNutritionDisplay.fat + modalNutritionDisplay.protein + modalNutritionDisplay.carbs : 0
  const modalNutritionSegments: { key: string; color: string; len: number; dashOffset: number }[] = []
  if (modalNutritionDisplay && modalNutritionTotal > 0) {
    let segOffset = 0
    for (const s of [
      { key: 'fat', value: modalNutritionDisplay.fat, color: '#F59E0B' },
      { key: 'protein', value: modalNutritionDisplay.protein, color: 'var(--sf-accent-color, #7C3AED)' },
      { key: 'carbs', value: modalNutritionDisplay.carbs, color: '#10B981' },
    ]) {
      if (s.value <= 0) continue
      const len = (s.value / modalNutritionTotal) * modalNutritionCircumference
      modalNutritionSegments.push({ key: s.key, color: s.color, len, dashOffset: -segOffset })
      segOffset += len
    }
  }

  // The product's nutrition badge — the ring with the calories, the macros
  // with their dots, the diets — as on a phone: floating over the product
  // sheet there, and at a kiosk in the bottom dock in place of the category
  // bar (see the kiosk dock); it follows the picked options live.
  const renderNutritionBadge = (extraClass: string) => {
    if (!modalProduct || !modalNutritionEnabled || !modalNutritionDisplay) return null
    const d = modalNutritionDisplay
    // A picked option takes a diet away when it doesn't carry it. Only groups
    // whose choices have diets marked count, so a "Tamaño" group with no diet
    // info (or a store that only marks the product) never strips anything.
    const pickedTracked = Object.entries(modalVars).flatMap(([label, values]) => {
      const group = modalProduct.options?.variables?.find(g => g.label === label)
      const choices = (group?.choices ?? []).map(normalizeChoice)
      if (!choices.some(c => (c.diets?.length ?? 0) > 0)) return []
      return values.map(v => choices.find(c => c.value === v)).filter((c): c is VariableChoice => !!c)
    })
    const lostDiet = (code: string) => pickedTracked.some(c => !(c.diets ?? []).includes(code))
    return (
    <div className={`sf-modal-nutrition-badge ${extraClass}`}>
      <div className="sf-modal-nutrition-chart">
        <svg viewBox="0 0 80 80">
          <circle cx="40" cy="40" r={modalNutritionRadius} fill="none" stroke="rgba(15,23,42,0.08)" strokeWidth="10" />
          {modalNutritionSegments.map(s => (
            <circle
              key={s.key} cx="40" cy="40" r={modalNutritionRadius} fill="none"
              stroke={s.color} strokeWidth="10"
              strokeDasharray={`${s.len} ${modalNutritionCircumference - s.len}`}
              strokeDashoffset={s.dashOffset}
              strokeLinecap="round"
              transform="rotate(-90 40 40)"
            />
          ))}
        </svg>
        <div className="sf-modal-nutrition-kcal">
          <strong>{Math.round(d.calories)}</strong>
          <span>kcal</span>
        </div>
      </div>
      <div className="sf-modal-nutrition-legend">
        <div className="sf-modal-nutrition-legend-item">
          <span className="sf-modal-nutrition-dot" style={{ background: '#F59E0B' }} />
          Grasas <strong>{Math.round(d.fat)}g</strong>
        </div>
        <div className="sf-modal-nutrition-legend-item">
          <span className="sf-modal-nutrition-dot" style={{ background: 'var(--sf-accent-color, #7C3AED)' }} />
          Proteínas <strong>{Math.round(d.protein)}g</strong>
        </div>
        <div className="sf-modal-nutrition-legend-item">
          <span className="sf-modal-nutrition-dot" style={{ background: '#10B981' }} />
          Carbos <strong>{Math.round(d.carbs)}g</strong>
        </div>
      </div>
      {(modalProduct?.options?.nutrition?.diets ?? []).filter(d => DIET_LABELS[d]).length > 0 && (
        <div className="sf-modal-diets">
          {modalProduct!.options!.nutrition!.diets!.filter(d => DIET_LABELS[d]).map(d => (
            // (a kiosk spells each one out next to its circle)
            <span key={d} className={`sf-diet-item${lostDiet(d) ? ' lost' : ''}`}>
              <span className={`sf-diet sf-diet-${d}`} title={lostDiet(d) ? `Ya no es ${DIET_LABELS[d].toLowerCase()} con lo que elegiste` : DIET_LABELS[d]} aria-label={lostDiet(d) ? `No ${DIET_LABELS[d].toLowerCase()}` : DIET_LABELS[d]}>{d}</span>
              {kioskActive && <span className="sf-diet-name">{DIET_LABELS[d]}</span>}
            </span>
          ))}
        </div>
      )}
    </div>
    )
  }

  // Press-and-hold a variable chip to preview that specific choice's own
  // nutrition deltas before picking it — touch-only (mouse users just
  // click), so a customer on their phone can compare options by calories
  // without adding them all to the cart first. Held state lives in a ref,
  // not React state, so a quick tap never triggers a spurious render.
  const [chipNutritionPreview, setChipNutritionPreview] = useState<{ top: number; left: number; choice: VariableChoice } | null>(null)
  const chipLongPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const chipDidLongPress   = useRef(false)
  function choiceHasNutrition(c: VariableChoice) {
    return c.calories !== undefined || c.fat !== undefined || c.protein !== undefined || c.carbs !== undefined
  }
  function chipPressStart(e: React.PointerEvent<HTMLButtonElement>, c: VariableChoice) {
    if (e.pointerType !== 'touch' || !modalNutritionEnabled || !choiceHasNutrition(c)) return
    const target = e.currentTarget
    chipLongPressTimer.current = setTimeout(() => {
      chipDidLongPress.current = true
      const rect = target.getBoundingClientRect()
      setChipNutritionPreview({ top: rect.top, left: rect.left + rect.width / 2, choice: c })
      if (navigator.vibrate) navigator.vibrate(10)
    }, 450)
  }
  function chipPressEnd() {
    if (chipLongPressTimer.current) { clearTimeout(chipLongPressTimer.current); chipLongPressTimer.current = null }
    setChipNutritionPreview(null)
  }
  function chipClick(onSelect: () => void) {
    if (chipDidLongPress.current) { chipDidLongPress.current = false; return }
    onSelect()
  }

  const [lightbox, setLightbox] = useState<{ images: string[]; idx: number } | null>(null)
  const touchStartX             = useRef<number>(0)
  const swipedRef               = useRef<boolean>(false)
  // Kiosk: the product photo is zoomed / being pinched — the strip doesn't swipe
  const kioskZoomBusyRef        = useRef<boolean>(false)
  const dragStartIdxRef         = useRef<number>(0)
  const stripRefs               = useRef<Map<string, HTMLDivElement>>(new Map())
  const lightboxStripRef        = useRef<HTMLDivElement | null>(null)
  const lightboxDragStartIdxRef = useRef<number>(0)
  const [modalImgIdx, setModalImgIdx] = useState(0)
  const modalImgStripRef        = useRef<HTMLDivElement | null>(null)
  // Edge-swipe to close the product modal (like iOS "back"): only a touch
  // that starts within EDGE_SWIPE_ZONE px of the left screen edge counts,
  // so swiping the photo gallery (anywhere else) is never mistaken for it.
  const edgeSwipeRef = useRef<{ x0: number; y0: number; lastX: number; lastT: number; v: number; locked: boolean; wrap: HTMLElement; overlay: HTMLElement | null } | null>(null)
  useEffect(() => { setModalImgIdx(0) }, [modalProduct?.id, modalColor])

  const storeCurrency = (store.store_currency ?? 'USD') as 'USD' | 'EUR'
  const currencySymbol = storeCurrency === 'EUR' ? '€' : '$'

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [view])

  useEffect(() => {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !(window.navigator as Navigator & { standalone?: boolean }).standalone
    setIsIos(ios)
    // `display-mode` reflects the TOP-level browsing context per spec, so inside the
    // dashboard's preview iframe this can report "standalone" just because the dashboard
    // itself is installed/standalone — not because this storefront is. Skip it there.
    if (!isDashboardPreview && !isCheckoutPreview && window.matchMedia('(display-mode: standalone)').matches) { setInstalled(true); return }
    const handler = (e: Event) => { e.preventDefault(); setInstallPrompt(e as Event & { prompt(): void }) }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [isDashboardPreview, isCheckoutPreview])

  async function handleInstall() {
    if (isIos) { setShowIosHint(h => !h); return }
    if (!installPrompt) return
    installPrompt.prompt(); setInstallPrompt(null)
  }

  useEffect(() => {
    try {
      const saved = localStorage.getItem(`cart-${store.slug}`)
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string, CartItem>
        Object.values(parsed).forEach(item => { if (!item.extraPrice) item.extraPrice = 0 })
        setCart(parsed)
      }
    } catch {}
  }, [store.slug])

  useEffect(() => {
    // When the cedula-based customer system is on, identity must come only
    // from a real lookup for whatever cedula is entered — never from a
    // device-wide cache, or a different person on the same device would
    // see the last visitor's name/phone/address.
    const usesCedula = store.template_config?.homePage?.collectCustomerData !== false
      && store.template_config?.homePage?.enabled
    try {
      // A kiosk is one device for many customers: it never brings back the
      // last one's name/phone (and drops any left from before)
      const kioskDevice = !!store.template_config?.kiosk?.enabled && (
        new URLSearchParams(window.location.search).get('kiosko') === '1'
        || sessionStorage.getItem('lyte-kiosko') === '1'
        || (window.matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) >= 600))
      if (kioskDevice) localStorage.removeItem('lyte-customer')
      else if (!usesCedula) {
        const saved = localStorage.getItem('lyte-customer')
        if (saved) {
          const { name, phone } = JSON.parse(saved)
          if (name) setCustomerName(name)
          if (phone) setCustomerPhone(phone)
        }
      }
      // The cedula itself is intentionally never remembered on-device — it
      // must always be typed fresh so the right person's profile loads.
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    // Keyed by cedula when the cedula system is on (that's the actual
    // identity the shopper entered with), falling back to phone for
    // stores without it — never mixing the two, or two different
    // cedulas sharing a phone (common while testing) would see each
    // other's saved locations.
    const key = collectCustomerData && customerCedula.trim()
      ? `cedula-${customerCedula.trim()}`
      : customerPhone.replace(/\D/g, '')
    if (!key) { setSavedLocations([]); setShowNewLoc(true); return }
    try {
      const raw = localStorage.getItem(`lyte-locs-${key}`)
      const locs: SavedLocation[] = raw ? JSON.parse(raw) : []
      setSavedLocations(locs)
      setSelectedLocId(null)
      setShowNewLoc(locs.length === 0)
    } catch { setSavedLocations([]); setShowNewLoc(true) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerPhone, customerCedula])

  useEffect(() => {
    try { localStorage.setItem(`cart-${store.slug}`, JSON.stringify(cart)) } catch {}
  }, [cart, store.slug])

  // Clears the saved cart from this device immediately, rather than relying
  // on the effect above to catch up — several call sites clear the cart right
  // before navigating away (e.g. to the WhatsApp confirmation page), and that
  // effect's write can lose the race against the navigation, leaving the
  // customer's finished order sitting in localStorage to silently reappear
  // as their cart the next time they open the store.
  function clearSavedCart() {
    try { localStorage.removeItem(`cart-${store.slug}`) } catch {}
  }

  // ── Scroll-spy: highlight whichever category pill matches the section in view ──
  useEffect(() => {
    if (!catalogMounted) return
    const sections = Array.from(document.querySelectorAll<HTMLElement>('.sf-cat-section[id]'))
    if (sections.length === 0) return
    const observer = new IntersectionObserver(
      entries => {
        const visible = entries.filter(e => e.isIntersecting)
        if (visible.length === 0) return
        const topmost = visible.reduce((a, b) => (a.boundingClientRect.top < b.boundingClientRect.top ? a : b))
        const id = topmost.target.id
        setActiveCatId(id === 'cat-other' ? '__other' : id.replace(/^cat-/, ''))
      },
      { rootMargin: '-56px 0px -70% 0px', threshold: 0 }
    )
    sections.forEach(el => observer.observe(el))
    return () => observer.disconnect()
  }, [view])

  // Number of dots per horizontal category carousel — a "page" is however
  // many cards actually fit across the row at once (measured, since cards
  // are percentage-width), not one dot per product. Keyed by layoutKey.
  const [hcarouselPages, setHcarouselPages] = useState<Record<string, number>>({})

  // ── Horizontal category carousels: keep only the leading (start-snapped) card in focus,
  // light up the dot for whichever page it's in, and dismiss the "Desliza"
  // hint the first time each row is scrolled ──
  useEffect(() => {
    if (!catalogMounted) return
    const rows = Array.from(document.querySelectorAll<HTMLElement>('.sf-grid-horizontal'))
    if (rows.length === 0) return
    const cleanups: (() => void)[] = []
    rows.forEach(row => {
      const cards = Array.from(row.querySelectorAll<HTMLElement>('.sf-card'))
      if (cards.length === 0) return
      const layoutKey = row.dataset.layoutKey

      // How many cards fit across the row at once, from their actual
      // rendered width — cards are percentage-width (e.g. flex: 0 0 46%),
      // so this isn't a fixed constant across screen sizes.
      let perPage = 1
      let pageCount = 1
      const measure = () => {
        const cardWidth = cards[0].getBoundingClientRect().width
        if (cardWidth <= 0) return
        const styles = getComputedStyle(row)
        const rowWidth = row.clientWidth - (parseFloat(styles.paddingLeft) || 0) - (parseFloat(styles.paddingRight) || 0)
        const gapPx = parseFloat(styles.columnGap || styles.gap || '0') || 0
        perPage = Math.max(1, Math.round((rowWidth + gapPx) / (cardWidth + gapPx)))
        pageCount = Math.max(1, Math.ceil(cards.length / perPage))
        if (layoutKey) {
          setHcarouselPages(prev => prev[layoutKey] === pageCount ? prev : { ...prev, [layoutKey]: pageCount })
        }
      }
      measure()
      const resizeObserver = new ResizeObserver(measure)
      resizeObserver.observe(row)
      cleanups.push(() => resizeObserver.disconnect())

      // Driven by actual scroll position rather than per-card intersection —
      // at the end of the row the last card can't always reach a "start"
      // snap position (not enough content left to scroll to), so watching
      // intersection alone left the last page's dot never lighting up.
      // Clamping to the last dot once scrollLeft hits its max sidesteps that.
      const onScroll = () => {
        const maxScroll = row.scrollWidth - row.clientWidth
        let pageIdx = 0
        if (maxScroll > 0) {
          if (row.scrollLeft >= maxScroll - 2) {
            pageIdx = pageCount - 1
          } else {
            const step = (cards[1]?.offsetLeft ?? cards[0].offsetWidth) - cards[0].offsetLeft
            const cardIdx = step > 0 ? Math.round(row.scrollLeft / step) : 0
            pageIdx = Math.min(pageCount - 1, Math.floor(cardIdx / perPage))
          }
        }
        const dots = row.parentElement?.querySelectorAll<HTMLElement>('.sf-hcarousel-dot')
        dots?.forEach((dot, i) => dot.classList.toggle('on', i === pageIdx))
      }
      onScroll()
      row.addEventListener('scroll', onScroll, { passive: true })
      cleanups.push(() => row.removeEventListener('scroll', onScroll))

      const observer = new IntersectionObserver(
        entries => entries.forEach(entry => entry.target.classList.toggle('sf-carousel-focused', entry.isIntersecting)),
        { root: row, rootMargin: '0px -80% 0px 0px', threshold: 0 }
      )
      cards.forEach(card => observer.observe(card))
      cleanups.push(() => observer.disconnect())

      const hint = row.parentElement?.querySelector<HTMLElement>('.sf-hcarousel-hint')
      if (hint) {
        const dismiss = () => hint.classList.add('sf-hcarousel-hint-hidden')
        row.addEventListener('scroll', dismiss, { once: true, passive: true })
        cleanups.push(() => row.removeEventListener('scroll', dismiss))
      }
    })
    return () => cleanups.forEach(fn => fn())
  }, [view])

  const cartItems  = Object.values(cart).filter(i => i.quantity > 0)
  const cartCount  = cartItems.reduce((s, i) => s + i.quantity, 0)
  // 2x1: the current product settings decide (a cart saved earlier may carry old ones)
  const isPromoItem = (i: CartItem) => !!(products.find(p => p.id === (i.productId ?? i.id))?.options?.twoForOne ?? i.options?.twoForOne)
  const promoFree = twoForOneFree(cartItems.map(i => ({ id: i.id, unit: i.price + i.extraPrice, quantity: i.quantity, promo: isPromoItem(i) })))
  const promoDiscount = cartItems.reduce((s, i) => s + (promoFree[i.id] ?? 0) * (i.price + i.extraPrice), 0)
  const cartGross  = cartItems.reduce((s, i) => s + (i.price + i.extraPrice) * i.quantity, 0)
  const cartTotal  = cartGross - promoDiscount

  // ── Checkout settings ──
  const cs                   = store.checkout_settings ?? {}
  // Checkout's own accent, falling back to the store's general accent (and
  // finally the hardcoded default) when the merchant hasn't set one here —
  // used for the checkout-only inline styles below that can't reach the
  // --sf-checkout-accent-color custom property via a CSS class.
  const coAccent     = 'var(--sf-checkout-accent-color, var(--sf-accent-color, #7C3AED))'
  const coAccentTint = 'color-mix(in srgb, var(--sf-checkout-accent-color, var(--sf-accent-color, #7C3AED)) 12%, white)'
  const coAccentFaint = 'color-mix(in srgb, var(--sf-checkout-accent-color, var(--sf-accent-color, #7C3AED)) 20%, transparent)'
  const requirePaymentMethod = cs.requirePaymentMethod ?? false
  const requirePaymentProof  = cs.requirePaymentProof  ?? false
  const dtOn            = cs.deliveryTypes?.delivery !== false  // domicilio habilitado (default true)
  const puOn            = cs.deliveryTypes?.pickup === true     // retiro habilitado (default false)
  const natOn           = cs.deliveryTypes?.national === true   // envio nacional habilitado (default false)
  const shippingAgencies = cs.shippingAgencies ?? []
  const pickupLocations = cs.pickupLocations ?? []
  const enabledTypesCount = [dtOn, puOn, natOn].filter(Boolean).length
  const multiTypes      = enabledTypesCount > 1
  const zoneBasedFee   = deliveryZones.length > 0 && customerLat !== null ? (matchedZone?.fee ?? 0) : null
  const deliveryFeeAmt = dtOn && deliveryType === 'delivery' && cs.deliveryEnabled
    ? (zoneBasedFee !== null ? zoneBasedFee : cs.deliveryFee ? Number(cs.deliveryFee) : 0)
    : 0
  const orderTotal  = cartTotal + deliveryFeeAmt
  const showLocForm = savedLocations.length === 0 || showNewLoc
  // With delivery zones set, the delivery location has to be a point inside one of them
  const zoneRule = deliveryType === 'delivery' && cs.showLocationBox !== false && deliveryZones.length > 0
  const zoneProblem: string | null = !zoneRule ? null
    : customerLat === null ? 'Marca tu ubicación en el mapa o comparte tu GPS para confirmar que estás dentro de una zona de entrega'
    : matchedZone === null ? 'Tu ubicación está fuera de las zonas de entrega. Elige una ubicación dentro de la cobertura para continuar'
    : null

  function getProdQty(productId: string): number {
    return Object.values(cart).filter(i => (i.productId ?? i.id) === productId).reduce((s, i) => s + i.quantity, 0)
  }
  const allMethods = parsePaymentMethods(store.payment_methods)
  // A method set "solo retiro en tienda" (the point of sale) is offered only to pick up in the store
  // or at the kiosk; if the customer had picked it and then switches to delivery, it is no longer chosen
  const inStoreOrder = deliveryType === 'pickup' || kioskActive
  const enabledMethods = allMethods.filter(m => !m.pickupOnly || inStoreOrder)
  const selectedPayment = enabledMethods.some(m => m.type === pickedPayment) || !allMethods.some(m => m.type === pickedPayment) ? pickedPayment : ''
  // Payments the staff collects in person, so no receipt photo: the store's
  // point-of-sale terminal (anywhere — online it's charged at pickup or on
  // delivery), and, at a kiosk, cash too. The Caja screen lists them to
  // collect (calling someone over when a kiosk customer is waiting).
  const staffPayKind = (type: string, label: string): 'cash' | 'pos' | null => {
    const s = `${type} ${label}`
    if (/punto|\bpos\b/i.test(s)) return 'pos'
    if (kioskActive && /efectivo|cash/i.test(s)) return 'cash'
    return null
  }
  const selectedStaffPay = staffPayKind(selectedPayment, (enabledMethods.find(m => m.type === selectedPayment)?.label ?? '') || paymentFreeText)
  const showInstallBtn = !installed && (isIos || !!installPrompt)

  const VES_METHODS = new Set(['pago_movil', 'efectivo_bs', 'transferencia', 'punto_venta', 'debito_inmediato'])
  const selectedMethodIsVES = VES_METHODS.has(selectedPayment)
  const vesAmount = selectedMethodIsVES && bcvRate && cs.showBcvInSummary !== false ? orderTotal * bcvRate : null
  // the price in Bs under a product's price, when the store turned it on
  const bsLine = (amount: number) => bcvRate && cs.showBsOnProducts === true
    ? <span className="sf-bs-price">Bs {(amount * bcvRate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
    : null

  // ── Template config ──
  const FONT_MAP: Record<string, string> = {
    geist:        'var(--font-geist-sans), system-ui, sans-serif',
    simple:       'system-ui, Arial, sans-serif',
    poppins:      'var(--font-poppins), Poppins, sans-serif',
    montserrat:   'var(--font-montserrat), Montserrat, sans-serif',
    raleway:      'var(--font-raleway), Raleway, sans-serif',
    lato:         'var(--font-lato), Lato, sans-serif',
    nunito:       'var(--font-nunito), Nunito, sans-serif',
    oswald:       'var(--font-oswald), Oswald, sans-serif',
    fraunces:     'var(--font-fraunces), Georgia, serif',
    playfair:     'var(--font-playfair), "Playfair Display", serif',
    merriweather: 'var(--font-merriweather), Merriweather, serif',
    cormorant:    'var(--font-cormorant), "Cormorant Garamond", serif',
    inter:        'var(--font-inter), Inter, sans-serif',
    roboto:       'var(--font-roboto), Roboto, sans-serif',
    dmsans:       'var(--font-dm-sans), "DM Sans", sans-serif',
    worksans:     'var(--font-work-sans), "Work Sans", sans-serif',
    manrope:      'var(--font-manrope), Manrope, sans-serif',
    outfit:       'var(--font-outfit), Outfit, sans-serif',
    spacegrotesk: 'var(--font-space-grotesk), "Space Grotesk", sans-serif',
    quicksand:    'var(--font-quicksand), Quicksand, sans-serif',
    josefin:      'var(--font-josefin-sans), "Josefin Sans", sans-serif',
    bebas:        'var(--font-bebas-neue), "Bebas Neue", sans-serif',
    librebask:    'var(--font-libre-baskerville), "Libre Baskerville", serif',
    caveat:       'var(--font-caveat), Caveat, cursive',
    abril:        'var(--font-abril-fatface), "Abril Fatface", serif',
    fredoka:      'var(--font-fredoka), Fredoka, sans-serif',
  }
  const cfg          = store.template_config ?? {}
  // Fonts the merchant uploaded in Vitrina (template_config.customFonts):
  // each gets a family of its own, loaded with @font-face below.
  const customFonts = (Array.isArray((cfg as { customFonts?: unknown }).customFonts)
    ? (cfg as { customFonts: { id: string; name: string; url: string }[] }).customFonts : []).filter(f => f && f.id && f.url)
  for (const f of customFonts) FONT_MAP[f.id] = `'LyteFont-${f.id}', system-ui, sans-serif`
  const customFontCSS = customFonts.map(f => {
    const ext = f.url.split('?')[0].split('.').pop()?.toLowerCase() ?? ''
    const fmt = ({ ttf: 'truetype', otf: 'opentype', woff: 'woff', woff2: 'woff2' } as Record<string, string>)[ext]
    return `@font-face{font-family:'LyteFont-${f.id}';src:url('${f.url}')${fmt ? ` format('${fmt}')` : ''};font-display:swap}`
  }).join('')
  useEffect(() => {
    if (!customFontCSS) return
    let el = document.getElementById('sf-custom-fonts') as HTMLStyleElement | null
    if (!el) { el = document.createElement('style'); el.id = 'sf-custom-fonts'; document.head.appendChild(el) }
    el.textContent = customFontCSS
  }, [customFontCSS])
  const cfgFontFamily  = cfg.pageFont ? FONT_MAP[cfg.pageFont] : undefined
  const cfgFontSize    = cfg.fontSize ?? 'medium'
  const cfgFontSizePx  = cfg.fontSizePx ?? (cfg.fontSize === 'small' ? 13 : cfg.fontSize === 'large' ? 18 : undefined)
  const cfgTextAlign   = cfg.textAlign ?? 'left'
  const cfgPhotoShape  = cfg.photoShape ?? 'square'
  const cfgPhotoSize   = cfg.photoSize  ?? 'medium'
  const cfgPriceColor      = cfg.priceColor ?? '#7C3AED'
  const cfgPriceFontFamily = cfg.priceFont ? FONT_MAP[cfg.priceFont] : undefined
  const cfgPriceSize       = cfg.priceSize ?? 'medium'
  const cfgCategoryShapes  = cfg.categoryPhotoShapes ?? {}
  const cfgCategoryLayouts = cfg.categoryLayouts ?? {}
  const cfgCatNavStyle     = cfg.categoryNavStyle ?? 'pills'
  const cfgStickyCatNav    = cfg.stickyCatNav !== false
  const cfgVariantShape    = cfg.variantShape ?? 'pill'
  const cfgVariantSize     = cfg.variantSize ?? 'medium'
  const cfgExtraShape      = cfg.extraShape ?? 'rounded'
  const cfgLogoShape   = cfg.logoShape ?? 'rounded'
  const cfgLogoSizePx  = cfg.logoSizePx ?? (cfg.logoSize === 'small' ? 26 : cfg.logoSize === 'large' ? 46 : 34)
  const cfgLogoPosition: 'left' | 'center' | 'right' | 'none' =
    cfg.logoPosition ?? (
      cfg.headerLayout === 'solo-nombre' ? 'none' :
      cfg.headerLayout === 'centrado'    ? 'center' : 'left'
    )
  const cfgNamePosition: 'left' | 'center' | 'right' | 'none' =
    cfg.namePosition ?? (
      cfg.headerLayout === 'solo-logo' ? 'none' :
      cfg.headerLayout === 'centrado'  ? 'center' : 'left'
    )
  const cfgHeaderOverBanner = !!cfg.headerOverBanner && !!store.banner_url && store.template !== 'vitrina' && store.template !== 'catalogo'
  const cfgCatNavOverBanner = !!cfg.catNavOverBanner && !!store.banner_url && store.template !== 'vitrina' && store.template !== 'catalogo'
  // "Anclar encabezado" always keeps the header at the top while scrolling,
  // in either mode — sticky in normal flow, or fixed (instead of absolute)
  // when it floats over the banner. No scroll-position dependency: it's
  // anchored from the very start, not only once you've scrolled some amount.
  const cfgHeaderSticky = !!cfg.headerSticky
  // (floating over the banner already is transparent, in its own frosted way)
  const cfgHeaderTransparent = !!cfg.headerTransparent && !cfgHeaderOverBanner
  // headerHeightPx only sets a *minimum* height on the header — real content
  // (a tall logo, a wrapping name) can render taller than that. Measuring the
  // actual element avoids the category bar landing under/over the header by
  // however many pixels the configured value was off by.
  const cfgStickyOffsetPx = (cfgHeaderSticky ? (headerHeightMeasured ?? cfg.headerHeightPx ?? 56) : 0) + topScreenAdHeight + headerAdHeight
  // Where the category nav's bottom edge actually lands once it's stuck —
  // cfgStickyOffsetPx is exactly its own stuck top edge (that's what its
  // sticky "top" is set to), so adding its own height gives the bottom
  // edge a "debajo de la barra de categorias" ad should anchor to,
  // regardless of current scroll position.
  const adBarCatNavBottom = cfgStickyOffsetPx + catNavOwnHeight
  const cfgModalWizard = !!cfg.modalWizard
  const cfgHideVariableCount = !!cfg.hideVariableCount
  const cfgShowMinHint = !!cfg.showMinHint
  // A product can set its own (Productos → Cómo se abre en la tienda)
  const modalSizeNow = modalProduct?.options?.modalSize ?? cfg.modalSize
  const cfgModalHalf = modalSizeNow === 'half'
  // Explicit "full" is a real full-screen takeover — distinct from the
  // unset/legacy default, which keeps today's ~90vh sheet look unchanged.
  const cfgModalFull = modalSizeNow === 'full'
  // Product modal background (Vitrina → Modal del producto); a dark one
  // switches the modal's own text to light
  const cfgModalBg = typeof (cfg as { modalBg?: unknown }).modalBg === 'string' ? (cfg as { modalBg?: string }).modalBg! : ''
  // Header background (Vitrina → Encabezado); a dark one turns the store name
  // and default icons light
  const cfgHeaderBg = typeof (cfg as { headerBg?: unknown }).headerBg === 'string' ? (cfg as { headerBg?: string }).headerBg! : ''
  const headerBgDark = (() => {
    const m = /^#?([0-9a-f]{6})$/i.exec(cfgHeaderBg)
    if (!m) return false
    const n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.55
  })()
  // The footer sits on the page background, so it needs light text when that's dark
  // a transparent header that is anchored gets the page's color once the page scrolls under it
  const [headerScrolled, setHeaderScrolled] = useState(false)
  useEffect(() => {
    if (!cfgHeaderTransparent || !cfgHeaderSticky) { setHeaderScrolled(false); return }
    const onScroll = () => setHeaderScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [cfgHeaderTransparent, cfgHeaderSticky])
  const pageBgDark = (() => {
    const m = /^#?([0-9a-f]{6})$/i.exec(typeof cfg.pageBg === 'string' ? cfg.pageBg : '')
    if (!m) return false
    const n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.55
  })()
  // Variable chip colors (Vitrina → Modal del producto); text picks light or
  // dark for contrast. Exposed as --sf-chip-* on the modal.
  const isDarkHex = (hex: string) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex)
    if (!m) return false
    const n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.55
  }
  const chipBg = typeof (cfg as { variantBg?: unknown }).variantBg === 'string' ? (cfg as { variantBg?: string }).variantBg! : ''
  const chipSelBg = typeof (cfg as { variantSelBg?: unknown }).variantSelBg === 'string' ? (cfg as { variantSelBg?: string }).variantSelBg! : ''
  const chipVars: Record<string, string> = {
    ...(chipBg ? {
      '--sf-chip-bg': chipBg,
      '--sf-chip-text': isDarkHex(chipBg) ? '#F8FAFC' : '#1E293B',
      '--sf-chip-border': isDarkHex(chipBg) ? 'rgba(255,255,255,0.18)' : 'rgba(15,23,42,0.12)',
      '--sf-chip-hover-text': isDarkHex(chipBg) ? '#FFFFFF' : '#0F172A',
    } : {}),
    ...(chipSelBg ? { '--sf-chip-sel-bg': chipSelBg, '--sf-chip-sel-text': isDarkHex(chipSelBg) ? '#FFFFFF' : '#0F172A' } : {}),
  }
  const cfgModalDark = (() => {
    const m = /^#?([0-9a-f]{6})$/i.exec(cfgModalBg)
    if (!m) return false
    const n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.55
  })()
  // A full-page product modal is otherwise a fixed inset:0 overlay, which
  // hides the store's own header behind it — pin the header above the
  // overlay and start the overlay right below it instead, so it stays
  // visible. Only makes sense over the catalog (checkout has no header).
  const headerPxNow = headerHeightMeasured ?? cfg.headerHeightPx ?? 56
  const showHeaderAboveModal = cfgModalFull && view === 'catalog' && !!modalProduct
  // headerPxNow is only a real measurement for sticky/over-banner headers —
  // otherwise it's the configured minimum, often shorter than the header
  // actually renders (big logo) and not counting a top ad bar above it, so
  // the modal's top (and its close X) slid under the header. Measure where
  // the header really ends whenever a full-page product opens.
  const [modalTopPx, setModalTopPx] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!showHeaderAboveModal) return
    const header = document.querySelector<HTMLElement>('.sf-topbar')
    if (header) setModalTopPx(Math.max(0, Math.round(header.getBoundingClientRect().bottom)))
  }, [showHeaderAboveModal])
  const modalTop = modalTopPx ?? headerPxNow

  // ── iOS Safari reveals <body>'s own background during the rubber-band
  // overscroll bounce past the top/bottom of the page. The app shell's
  // global body background follows the visitor's OS dark-mode setting
  // (near-black in dark mode), which has nothing to do with this store's
  // colors — sync it to match so the bounce doesn't flash a mismatched
  // color behind the header/banner. Reset on unmount so it doesn't leak
  // onto other pages after a client-side navigation away from the store. ──
  useEffect(() => {
    const bg = cfg.pageBg || '#FAFAF9'
    document.body.style.background = bg
    return () => { document.body.style.background = '' }
  }, [cfg.pageBg])

  // ── Measure the header's real rendered height (see cfgStickyOffsetPx, and
  // the focused-category view's top padding when the header floats over the
  // banner and would otherwise sit on top of the "Volver" button) ──
  useEffect(() => {
    if (!catalogMounted || (!cfgHeaderSticky && !cfgHeaderOverBanner)) { setHeaderHeightMeasured(null); return }
    const header = document.querySelector<HTMLElement>('.sf-topbar')
    if (!header) return
    const update = () => setHeaderHeightMeasured(header.getBoundingClientRect().height)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(header)
    return () => ro.disconnect()
  }, [view, cfgHeaderSticky, cfgHeaderOverBanner])

  // ── "Categorias sobre el banner": rather than a JS-triggered jump from
  // "floating over the banner" to "pinned below the header" (which visibly
  // passed the category bar behind the header for a frame or two on the way),
  // this is now native position:sticky the whole time — it drags continuously
  // with the scroll from the exact moment it touches the header, with zero
  // jump, because the browser does it directly instead of a class toggle
  // reacting to scroll position after the fact. A negative margin-top pulls
  // its natural (unstuck) position up to sit over the banner's bottom edge;
  // measuring its own height keeps that overlap exact regardless of font
  // size / button padding. ──
  useEffect(() => {
    if (!catalogMounted || !cfgCatNavOverBanner) { setCatNavHeightMeasured(null); return }
    const el = document.querySelector<HTMLElement>('.sf-cat-nav-glass')
    if (!el) return
    const update = () => setCatNavHeightMeasured(el.getBoundingClientRect().height)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [view, cfgCatNavOverBanner])

  const pageStyle: React.CSSProperties = {
    ...(cfg.pageBg ? { background: cfg.pageBg } : {}),
    ...(cfgFontFamily ? { fontFamily: cfgFontFamily } : {}),
    ...(cfgFontSizePx ? { fontSize: `${cfgFontSizePx}px` } : {}),
    '--sf-price-color': cfgPriceColor,
    ...(cfgPriceFontFamily ? { '--sf-price-font': cfgPriceFontFamily } : {}),
    ...(cfg.cardBg      ? { '--sf-card-bg':     cfg.cardBg      } : {}),
    ...(cfg.accentColor ? { '--sf-accent-color': cfg.accentColor } : {}),
    '--sf-loader-color': storeLoaderColor(store),
    ...(cs.accentColor ? { '--sf-checkout-accent-color': cs.accentColor } : {}),
    ...(cfg.pageBg      ? { '--sf-page-bg':      cfg.pageBg      } : {}),
    ...(cfg.catTitleColor ? { '--sf-cat-title-color': cfg.catTitleColor } : {}),
    ...(cfg.textColor ? { '--sf-text-color': cfg.textColor } : {}),
    ...(cfg.categorySpacing !== undefined ? { '--sf-cat-spacing': `${cfg.categorySpacing}px` } : {}),
    ...(cfg.headerHeightPx !== undefined ? { '--sf-header-height': `${cfg.headerHeightPx}px` } : {}),
    ...(cfg.headerIconColor ? { '--sf-header-icon-color': cfg.headerIconColor } : {}),
    '--sf-sticky-offset': `${cfgStickyOffsetPx}px`,
    '--sf-catnav-overlap': `-${catNavHeightMeasured ?? 52}px`,
    '--sf-ad-bar-offset': `${topScreenAdHeight}px`,
    ...(cfg.catTitleFont && FONT_MAP[cfg.catTitleFont] ? { '--sf-cat-title-font': FONT_MAP[cfg.catTitleFont] } : {}),
    ...(cfg.productNameFont && FONT_MAP[cfg.productNameFont] ? { '--sf-product-name-font': FONT_MAP[cfg.productNameFont] } : {}),
  } as React.CSSProperties
  // A screen-anchored ad's header push-down only makes sense in the catalog
  // view (the only place that ad renders) — pageStyle itself is shared with
  // the splash and checkout views too, so this extra padding is applied
  // separately, only where it's actually needed.
  const catalogPageStyle: React.CSSProperties = {
    ...pageStyle,
    ...(topScreenAdHeight > 0 ? { paddingTop: topScreenAdHeight } : {}),
  }

  const responsiveSizeCSS =
    buildResponsiveSizeCSS(cfg.responsiveSizes?.tablet, 768) +
    buildResponsiveSizeCSS(cfg.responsiveSizes?.desktop, 1024) +
    buildBlockSizeCSS(cfg.contentBlocks, 'tablet', 768) +
    buildBlockSizeCSS(cfg.contentBlocks, 'desktop', 1024)

  function blockSlideUpdate(btnId: string, clientX: number) {
    const bar = blockSlideBarRefs.current.get(btnId)
    if (!bar) return
    const rect = bar.getBoundingClientRect()
    // Measure the actual thumb instead of assuming one fixed size, since
    // buttonSize (sm/md/lg) changes the thumb/bar dimensions via CSS.
    const thumbEl = bar.querySelector('.sf-block-slide-thumb') as HTMLElement | null
    const thumbSize = thumbEl?.getBoundingClientRect().width || 48
    const pad = Math.max(2, (rect.height - thumbSize) / 2)
    const travel = rect.width - thumbSize - pad * 2
    const raw = travel > 0 ? (clientX - rect.left - pad - thumbSize / 2) / travel : 0
    setBlockSlideProgress(prev => ({ ...prev, [btnId]: Math.min(1, Math.max(0, raw)) }))
  }
  function blockSlidePointerDown(btnId: string, e: React.PointerEvent) {
    blockSlideDraggingRef.current[btnId] = true
    setBlockSliding(prev => ({ ...prev, [btnId]: true }))
    e.currentTarget.setPointerCapture(e.pointerId)
    blockSlideUpdate(btnId, e.clientX)
  }
  function blockSlidePointerMove(btnId: string, e: React.PointerEvent) {
    if (!blockSlideDraggingRef.current[btnId]) return
    blockSlideUpdate(btnId, e.clientX)
  }
  function blockSlidePointerUp(btnId: string, onActivate: () => void) {
    if (!blockSlideDraggingRef.current[btnId]) return
    blockSlideDraggingRef.current[btnId] = false
    setBlockSliding(prev => ({ ...prev, [btnId]: false }))
    setBlockSlideProgress(prev => {
      const p = prev[btnId] ?? 0
      if (p >= 0.82) {
        setTimeout(() => {
          onActivate()
          setBlockSlideProgress(p2 => ({ ...p2, [btnId]: 0 }))
        }, 200)
        return { ...prev, [btnId]: 1 }
      }
      return { ...prev, [btnId]: 0 }
    })
  }
  function blockSlideCancel(btnId: string) {
    if (!blockSlideDraggingRef.current[btnId]) return
    blockSlideDraggingRef.current[btnId] = false
    setBlockSliding(prev => ({ ...prev, [btnId]: false }))
    setBlockSlideProgress(prev => ({ ...prev, [btnId]: 0 }))
  }

  function renderSingleBlock(block: ContentBlock, extraStyle?: React.CSSProperties, inRow?: boolean) {
    const bm = buttonSizeMetrics(block.buttonSize)
    return (
      <div key={block.id} id={`sf-cb-${block.id}`} className="sf-content-block" style={{ margin: `${block.spacing ?? 0}px 0`, ...extraStyle }}>
        {block.type === 'text' && (() => {
          const { fontWeight, strokeWidth } = textWeightStyle(block.fontWeight)
          return (
            <div
              className="sf-block-text"
              style={{
                fontSize: block.fontSize ? `${block.fontSize}px` : undefined,
                fontWeight,
                color: block.color || undefined,
                textAlign: block.align || undefined,
                fontFamily: block.font && FONT_MAP[block.font] ? FONT_MAP[block.font] : undefined,
                WebkitTextStroke: strokeWidth > 0 ? `${strokeWidth}px currentColor` : undefined,
              }}
            >
              {block.content}
            </div>
          )
        })()}
        {block.type === 'image' && block.content && (() => {
          const isCategoryLink = block.linkTarget === 'category' && !!block.linkCategoryId
          const isProductLink = block.linkTarget === 'product' && !!block.linkProductId
          const isUrlLink = (block.linkTarget ?? 'url') === 'url' && !!block.linkUrl?.trim()
          // A short clip picked from an iPhone's photo library for a "GIF" block
          // often comes through as an actual video file (.mov/.mp4), not a real
          // animated GIF — Safari quietly plays those through an <img> tag but
          // Chrome does not, so it must render as a real muted looping <video>.
          const isVideoFile = /\.(mov|mp4|webm|m4v)(\?.*)?$/i.test(block.content)
          const sharedStyle: React.CSSProperties = {
            maxWidth: `${block.imageSize ?? 100}%`,
            margin: (block.imageSize ?? 100) < 100 ? '0 auto' : undefined,
            borderRadius: PRODUCT_PHOTO_RADIUS[cfgPhotoShape] ?? undefined,
            display: 'block',
            cursor: (isCategoryLink || isProductLink || isUrlLink) ? 'pointer' : undefined,
          }
          const onClickHandler = isCategoryLink ? () => {
            const cat = categories.find(c => c.id === block.linkCategoryId)
            if (cat) openFocusCategory(cat)
          } : isProductLink ? () => {
            const p = products.find(pr => pr.id === block.linkProductId)
            if (p) openProductModal(p)
          } : undefined
          const img = isVideoFile ? (
            <CachedVideo
              src={block.content}
              className="sf-block-img"
              style={sharedStyle}
              onClick={onClickHandler}
              autoPlay
              muted
              loop
              playsInline
            />
          ) : (
            <img
              src={resizedImg(block.content, 1200)}
              srcSet={imgSrcSet(block.content, [600, 900, 1200, 1800, 2400])}
              sizes={`${block.imageSize ?? 100}vw`}
              alt=""
              className="sf-block-img"
              style={sharedStyle}
              onClick={onClickHandler}
            />
          )
          return isUrlLink
            ? <a href={block.linkUrl} target="_blank" rel="noopener noreferrer">{img}</a>
            : img
        })()}
        {block.type === 'video' && block.content && (
          <div className="sf-block-video-wrap">
            {block.content.includes('youtu') || block.content.includes('vimeo') ? (
              <iframe
                src={toEmbedUrl(block.content)}
                className="sf-block-iframe"
                allow="autoplay; fullscreen"
                allowFullScreen
              />
            ) : (
              <CachedVideo src={block.content} controls playsInline preload="metadata" className="sf-block-video-el" />
            )}
          </div>
        )}
        {block.type === 'buttons' && block.content && (
          <div className={`sf-block-buttons${block.buttonStyle === 'slide' ? ' sf-block-buttons-slide' : ''}`}>
            {(() => {
              let items: BlockButtonItem[] = []
              try { items = JSON.parse(block.content) } catch {}
              const valid = items.filter(b => b.label?.trim() && b.targetId)
              const activate = (b: BlockButtonItem) => {
                if (b.target === 'product') {
                  const p = products.find(pr => pr.id === b.targetId)
                  if (p) openProductModal(p)
                } else {
                  const cat = categories.find(c => c.id === b.targetId)
                  if (cat) openFocusCategory(cat)
                }
              }
              if (block.buttonStyle === 'slide') {
                return valid.map(b => (
                  <div
                    key={b.id}
                    ref={el => { if (el) blockSlideBarRefs.current.set(b.id, el); else blockSlideBarRefs.current.delete(b.id) }}
                    className={`sf-block-slide-bar${blockSliding[b.id] ? ' sliding' : ''}`}
                    style={{
                      '--sf-slide-progress': blockSlideProgress[b.id] ?? 0,
                      '--sf-slide-thumb': `${bm.thumb}px`,
                      '--sf-slide-pad': `${bm.pad}px`,
                      height: `${bm.height}px`,
                      width: block.buttonWidth ? `${block.buttonWidth}px` : (inRow ? `${bm.rowWidth}px` : undefined),
                    } as React.CSSProperties}
                    onPointerDown={e => blockSlidePointerDown(b.id, e)}
                    onPointerMove={e => blockSlidePointerMove(b.id, e)}
                    onPointerUp={() => blockSlidePointerUp(b.id, () => activate(b))}
                    onPointerCancel={() => blockSlideCancel(b.id)}
                  >
                    <div className="sf-block-slide-fill" />
                    <span className="sf-block-slide-label" style={{ fontSize: `${Math.max(10, bm.fontSize - 2)}px` }}>{b.label}</span>
                    <div className="sf-block-slide-thumb">
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width={Math.round(bm.thumb * 0.4)} height={Math.round(bm.thumb * 0.4)}>
                        <path d="M7 4l6 6-6 6" />
                      </svg>
                    </div>
                  </div>
                ))
              }
              return valid.map(b => (
                <button
                  key={b.id}
                  type="button"
                  className={`sf-block-btn${block.buttonStyle === 'outline' ? ' sf-block-btn-outline' : ''}`}
                  style={{
                    fontSize: `${bm.fontSize}px`,
                    padding: `${bm.padV}px ${bm.padH}px`,
                    ...(block.buttonWidth ? { width: `${block.buttonWidth}px`, overflow: 'hidden', textOverflow: 'ellipsis' } : {}),
                  }}
                  onClick={() => activate(b)}
                >
                  {b.label}
                </button>
              ))
            })()}
          </div>
        )}
      </div>
    )
  }

  // Renders one group's wrapper + members, then recurses into any groups
  // nested inside it (one level deep — a sub-group can't itself have a
  // sub-group, enforced in the editor) so two groups can share a row.
  function renderBlockGroup(groupMeta: BlockGroup, allBlocks: ContentBlock[], allGroups: BlockGroup[], extraStyle?: React.CSSProperties) {
    const members = allBlocks.filter(m => m.groupId === groupMeta.id)
    const isRow = groupMeta.direction === 'row'
    const subGroups = allGroups.filter(g => g.parentGroupId === groupMeta.id)
    return (
      <div
        key={groupMeta.id}
        id={`sf-bg-${groupMeta.id}`}
        className="sf-block-group"
        style={{
          background: groupMeta.background || undefined,
          borderRadius: groupMeta.borderRadius !== undefined ? `${groupMeta.borderRadius}px` : undefined,
          padding: groupMeta.padding !== undefined ? `${groupMeta.padding}px` : undefined,
          display: 'flex',
          flexDirection: isRow ? 'row' : 'column',
          flexWrap: isRow ? 'wrap' : undefined,
          gap: `${groupMeta.gap ?? 12}px`,
          ...extraStyle,
        }}
      >
        {/* Members inside a group share one gap control instead of stacking their own individual spacing.
            In a row, text/buttons hug their own content so they sit right next to their neighbor instead
            of each being stretched into an equal-width column (which left dead space around short text) —
            image/video still take an equal share since their box needs a real width to size from. */}
        {members.map(m => renderSingleBlock(m, isRow
          ? (m.type === 'image' || m.type === 'video'
              ? { flex: '1 1 0', minWidth: 0, padding: 0 }
              : { flex: '0 0 auto', padding: 0 })
          : { padding: 0 }, isRow))}
        {/* A nested sub-group shares the row equally by default, same as
            image/video members — it's the "two groups sharing a space"
            case, so an equal split is the most useful starting point. */}
        {subGroups.map(sub => renderBlockGroup(sub, allBlocks, allGroups, isRow ? { flex: '1 1 0', minWidth: 0 } : undefined))}
      </div>
    )
  }

  // Resolves a flat list of matching blocks into the units that actually
  // get rendered — a lone block, or (once, for the whole group) a group of
  // blocks sharing a groupId — each tagged with a stable key so callers
  // that need to wrap individual units (the grid interleaving below) can.
  function renderBlockUnits(matching: ContentBlock[]): { key: string; node: React.ReactNode }[] {
    const groups = (cfg.blockGroups ?? []) as BlockGroup[]
    const allBlocks = (cfg.contentBlocks ?? []) as ContentBlock[]
    const renderedGroups = new Set<string>()
    const units: { key: string; node: React.ReactNode }[] = []
    matching.forEach(block => {
      if (block.groupId) {
        const groupMeta = groups.find(g => g.id === block.groupId)
        // Nested inside another group — rendered by that group instead.
        if (groupMeta?.parentGroupId) return
        if (renderedGroups.has(block.groupId)) return
        renderedGroups.add(block.groupId)
        units.push({ key: block.groupId, node: groupMeta ? renderBlockGroup(groupMeta, allBlocks, groups) : renderSingleBlock(block) })
        return
      }
      units.push({ key: block.id, node: renderSingleBlock(block) })
    })
    return units
  }
  function renderBlockList(matching: ContentBlock[]) {
    const units = renderBlockUnits(matching)
    if (units.length === 0) return null
    return <>{units.map(u => <Fragment key={u.key}>{u.node}</Fragment>)}</>
  }
  // catPos defaults to 'after' — the pre-existing, only-ever-had behavior
  // for a block whose afterId is a category: rendered once, after that
  // category's whole product grid. 'before' and a numeric position (see
  // renderCategoryItems) are additive, opt-in placements within it.
  function renderContentBlocks(afterId: string, catPos: 'before' | 'after' | number = 'after') {
    const blocks = (cfg.contentBlocks ?? []) as ContentBlock[]
    return renderBlockList(blocks.filter(b => b.afterId === afterId && (b.catPosition ?? 'after') === catPos))
  }
  // Renders a category's products with any numeric-position blocks spliced
  // in at their requested spot (clamped to the actual item count, so a
  // position beyond the last product just lands at the end instead of
  // vanishing). `wrap` supplies the surrounding list/grid container, kept
  // identical to what each template already used before this existed.
  function renderCategoryItems(catId: string, items: Product[], renderItem: (item: Product) => React.ReactNode, wrap: (children: React.ReactNode[]) => React.ReactNode) {
    const blocks = (cfg.contentBlocks ?? []) as ContentBlock[]
    const numeric = blocks.filter(b => b.afterId === catId && typeof b.catPosition === 'number')
    if (numeric.length === 0) return wrap(items.map(renderItem))
    const byPos = new Map<number, ContentBlock[]>()
    numeric.forEach(b => {
      const pinned = b.afterProductId ? items.findIndex(it => it.id === b.afterProductId) : -1
      const pos = pinned >= 0 ? pinned + 1 : Math.max(0, Math.min(items.length, Math.round(b.catPosition as number)))
      byPos.set(pos, [...(byPos.get(pos) ?? []), b])
    })
    const nodes: React.ReactNode[] = []
    const flush = (pos: number) => {
      const list = byPos.get(pos)
      if (!list) return
      renderBlockUnits(list).forEach(u => nodes.push(<div key={`cb-${u.key}`} className="sf-grid-block">{u.node}</div>))
    }
    flush(0)
    items.forEach((item, i) => {
      nodes.push(renderItem(item))
      flush(i + 1)
    })
    return wrap(nodes)
  }

  function renderAdButton(ad: Ad, bm: ReturnType<typeof buttonSizeMetrics>) {
    if (!ad.buttonLabel?.trim()) return null
    if (ad.buttonStyle === 'slide') {
      return (
        <div
          ref={el => { if (el) blockSlideBarRefs.current.set(ad.id, el); else blockSlideBarRefs.current.delete(ad.id) }}
          className={`sf-block-slide-bar${blockSliding[ad.id] ? ' sliding' : ''}`}
          style={{
            '--sf-slide-progress': blockSlideProgress[ad.id] ?? 0,
            '--sf-slide-thumb': `${bm.thumb}px`,
            '--sf-slide-pad': `${bm.pad}px`,
            height: `${bm.height}px`,
          } as React.CSSProperties}
          onPointerDown={e => blockSlidePointerDown(ad.id, e)}
          onPointerMove={e => blockSlidePointerMove(ad.id, e)}
          onPointerUp={() => blockSlidePointerUp(ad.id, () => activateAd(ad))}
          onPointerCancel={() => blockSlideCancel(ad.id)}
        >
          <div className="sf-block-slide-fill" />
          <span className="sf-block-slide-label" style={{ fontSize: `${Math.max(10, bm.fontSize - 2)}px` }}>{ad.buttonLabel}</span>
          <div className="sf-block-slide-thumb">
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width={Math.round(bm.thumb * 0.4)} height={Math.round(bm.thumb * 0.4)}>
              <path d="M7 4l6 6-6 6" />
            </svg>
          </div>
        </div>
      )
    }
    return (
      <button
        type="button"
        className={`sf-ad-btn${ad.buttonStyle === 'outline' ? ' sf-ad-btn-outline' : ''}`}
        style={{ fontSize: `${bm.fontSize}px`, padding: `${bm.padV}px ${bm.padH}px` }}
        onClick={() => activateAd(ad)}
      >
        {ad.buttonLabel}
      </button>
    )
  }

  function renderAd(ad: Ad) {
    if (!adVisible[ad.id]) return null
    if (ad.categoryId && activeCatId !== ad.categoryId) return null
    const bm = buttonSizeMetrics(ad.buttonSize)
    const { fontWeight, strokeWidth } = textWeightStyle(ad.fontWeight)
    const titleStyle: React.CSSProperties = {
      fontSize: ad.fontSize ? `${ad.fontSize}px` : undefined,
      fontWeight,
      color: ad.color || undefined,
      fontFamily: ad.font && FONT_MAP[ad.font] ? FONT_MAP[ad.font] : undefined,
      WebkitTextStroke: strokeWidth > 0 ? `${strokeWidth}px currentColor` : undefined,
    }
    const accentVars = (ad.buttonColor ? { '--sf-accent-color': ad.buttonColor } : {}) as React.CSSProperties

    if (ad.placement === 'float') {
      const pos = ad.position ?? 'right'
      return (
        <div
          key={ad.id}
          className={`sf-ad-float sf-ad-float-pos-${pos}${ad.imageUrl ? ' has-img' : ''}`}
          style={{
            '--sf-ad-scale': (ad.scale ?? 100) / 100,
            ...(ad.inset !== undefined ? { '--sf-ad-inset': `${ad.inset}px` } : {}),
            ...accentVars,
          } as React.CSSProperties}
        >
          {ad.imageUrl && <img src={resizedImg(ad.imageUrl, 900)} alt="" className="sf-ad-float-img" />}
          {ad.title && <div className="sf-ad-title sf-ad-float-title" style={titleStyle}>{ad.title}</div>}
          <div className="sf-ad-float-actions">
            {renderAdButton(ad, bm)}
            <button type="button" className="sf-ad-close" onClick={() => closeAd(ad)} aria-label="Cerrar">
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14"><path strokeLinecap="round" d="M15 5L5 15M5 5l10 10"/></svg>
            </button>
          </div>
        </div>
      )
    }

    if (ad.placement === 'popup') {
      return (
        <div key={ad.id} className="sf-ad-popup-overlay" onClick={() => closeAd(ad)}>
          <div className="sf-ad-popup-card" style={accentVars} onClick={e => e.stopPropagation()}>
            <button type="button" className="sf-ad-popup-close" onClick={() => closeAd(ad)} aria-label="Cerrar">
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16"><path strokeLinecap="round" d="M15 5L5 15M5 5l10 10"/></svg>
            </button>
            {ad.imageUrl && <img src={resizedImg(ad.imageUrl, 900)} alt="" className="sf-ad-popup-img" />}
            <div className="sf-ad-popup-body">
              {ad.title && <div className="sf-ad-title" style={titleStyle}>{ad.title}</div>}
              {renderAdButton(ad, bm)}
            </div>
          </div>
        </div>
      )
    }

    const barSide = ad.placement === 'bar-top' ? 'top' : 'bottom'
    const barStyleKind = ad.barStyle ?? 'static'
    const barPositionVars: React.CSSProperties = barSide === 'top' && ad.topAnchor === 'header'
      ? { top: `${adBarHeaderBottom}px` }
      // "catnav" renders as a real sticky sibling right after the nav (see
      // renderCatNavAnchoredBars) instead of a fixed overlay, so it's
      // correctly positioned before scrolling too, not just once stuck.
      : barSide === 'top' && ad.topAnchor === 'catnav'
      ? { position: 'sticky', top: `${adBarCatNavBottom}px` }
      : {}
    // Drop behind the product modal's dark/blur overlay (z-index 200) or the
    // side menu drawer (z-index 260) while either is open, instead of
    // floating above them unaffected — same treatment the rest of the page
    // gets.
    if (modalProduct || menuOpen) barPositionVars.zIndex = 150
    // Marks a "debajo del encabezado" bar so its rendered height can be
    // measured and fed into the category nav's own sticky offset — without
    // that, the nav would stick right below the header too, landing on top
    // of (covering) this ad instead of the ad staying visible above it.
    const headerBarProps = barSide === 'top' && ad.topAnchor === 'header' ? { 'data-sf-ad-header-bar': '1' }
      : barSide === 'top' && (ad.topAnchor ?? 'screen') === 'screen' ? { 'data-sf-ad-screen-bar': '1' } : {}

    if (barStyleKind === 'marquee') {
      return (
        <div key={ad.id} className={`sf-ad-bar sf-ad-bar-${barSide} sf-ad-bar-marquee`} style={{ ...accentVars, ...barPositionVars }} {...headerBarProps}>
          <div className="sf-ad-bar-marquee-viewport">
            <div className="sf-ad-bar-marquee-track" style={{ animationDuration: `${ad.marqueeSeconds && ad.marqueeSeconds > 0 ? ad.marqueeSeconds : 12}s` }}>
              <span className="sf-ad-title sf-ad-bar-title" style={titleStyle}>{ad.title}</span>
              <span className="sf-ad-title sf-ad-bar-title" style={titleStyle} aria-hidden="true">{ad.title}</span>
            </div>
          </div>
          {renderAdButton(ad, bm)}
        </div>
      )
    }

    if (barStyleKind === 'rotate') {
      const msgs = (ad.messages ?? []).filter(m => m.trim())
      const idx = adMsgIndex[ad.id] ?? 0
      const text = msgs.length > 0 ? msgs[idx % msgs.length] : ad.title
      return (
        <div key={ad.id} className={`sf-ad-bar sf-ad-bar-${barSide}`} style={{ ...accentVars, ...barPositionVars }} {...headerBarProps}>
          {text && <div key={idx} className="sf-ad-title sf-ad-bar-title sf-ad-bar-rotate-msg" style={titleStyle}>{text}</div>}
          {renderAdButton(ad, bm)}
          <button type="button" className="sf-ad-close" onClick={() => closeAd(ad)} aria-label="Cerrar">
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14"><path strokeLinecap="round" d="M15 5L5 15M5 5l10 10"/></svg>
          </button>
        </div>
      )
    }

    return (
      <div key={ad.id} className={`sf-ad-bar sf-ad-bar-${barSide}`} style={{ ...accentVars, ...barPositionVars }} {...headerBarProps}>
        {ad.title && <div className="sf-ad-title sf-ad-bar-title" style={titleStyle}>{ad.title}</div>}
        {renderAdButton(ad, bm)}
        <button type="button" className="sf-ad-close" onClick={() => closeAd(ad)} aria-label="Cerrar">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14"><path strokeLinecap="round" d="M15 5L5 15M5 5l10 10"/></svg>
        </button>
      </div>
    )
  }

  // "Debajo de la barra de categorias" ads render right after the category
  // nav in the JSX (see renderCatNavAnchoredBars), as real sticky siblings
  // instead of a fixed overlay positioned by a coordinate computed for its
  // eventual stuck state — that coordinate was only correct once actually
  // scrolled there, so before scrolling the ad floated wherever the math
  // said, cutting across the banner instead of sitting under the nav.
  // Excluded here to avoid rendering them twice.
  function renderAds() {
    const ads = (cfg.ads ?? []).filter(a =>
      a.enabled !== false && !(a.placement === 'bar-top' && a.topAnchor === 'catnav')
    )
    if (ads.length === 0) return null
    return <>{ads.map(renderAd)}</>
  }

  function renderCatNavAnchoredBars() {
    const ads = (cfg.ads ?? []).filter(a => a.enabled !== false && a.placement === 'bar-top' && a.topAnchor === 'catnav')
    if (ads.length === 0) return null
    return <>{ads.map(renderAd)}</>
  }

  function renderProductGrid(items: Product[], layoutKey: string) {
    if (cfgCategoryLayouts[layoutKey] !== 'horizontal') {
      return renderCategoryItems(layoutKey, items, renderCard, children => <div className="sf-grid">{children}</div>)
    }
    // Interleaved blocks aren't supported in the horizontal-carousel layout
    // — a full-width "break" tile doesn't fit a single-row side-scroller —
    // so they're silently skipped here rather than rendered somewhere odd.
    // Falls back to one dot per item until the row's been measured (first
    // effect pass right after mount) — corrects itself a frame later.
    const pageCount = Math.min(hcarouselPages[layoutKey] ?? items.length, items.length)
    return (
      <div className="sf-hcarousel-wrap">
        <div className="sf-grid-horizontal" data-layout-key={layoutKey}>{items.map(renderCard)}</div>
        <div className="sf-hcarousel-hint" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="14" height="14">
            <path d="M13 5l7 7-7 7M4 12h15" />
          </svg>
          Desliza
        </div>
        {items.length > 1 && (
          <div className="sf-hcarousel-dots">
            {Array.from({ length: pageCount }, (_, i) => (
              <div key={i} className={`sf-hcarousel-dot${i === 0 ? ' on' : ''}`} />
            ))}
          </div>
        )}
      </div>
    )
  }

  // 2x1: every 2x1 product on offer (a partner right after adding one, or browsing from the kiosk notice)
  function renderPromoPanel() {
    if (!promoPanel) return null
    const hidden = new Set(cfg.hiddenCategoryIds ?? [])
    const list = products.filter(p => {
      if (!p.options?.twoForOne) return false
      const ids = p.category_ids ?? (p.category_id ? [p.category_id] : [])
      return ids.length === 0 || ids.some(id => !hidden.has(id))
    })
    if (list.length === 0) return null
    const offer = promoPanel === 'offer'
    return (
      <div className="sf-promo-overlay" onClick={() => setPromoPanel(null)}>
        <div className="sf-promo-card" role="dialog" aria-modal="true" aria-label="Promoción 2x1" onClick={e => e.stopPropagation()}>
          <span className="sf-promo-pill big">2x1</span>
          <div className="sf-promo-title">{offer ? '¡Agrega otro con el 2x1!' : 'Promoción 2x1'}</div>
          <div className="sf-promo-sub">{offer ? 'Elige tu segundo producto con la misma promo: el más barato de la pareja sale gratis.' : 'Combina dos productos con la etiqueta 2x1: el más barato de la pareja sale gratis.'}</div>
          <div className="sf-promo-list">
            {list.map(p => (
              <button key={p.id} type="button" className="sf-promo-item" onClick={() => { setPromoPanel(null); openProductModal(p) }}>
                <span className="sf-promo-item-img">
                  {p.image_url && !isVideoUrl(p.image_url)
                    ? <img src={resizedImg(p.image_url, 240)} alt="" />
                    : <span>{p.name.trim().charAt(0).toUpperCase()}</span>}
                </span>
                <span className="sf-promo-item-name">{p.name}</span>
                <span className="sf-promo-item-price">{currencySymbol}{Number(p.price).toFixed(2)}</span>
              </button>
            ))}
          </div>
          <button type="button" className="sf-promo-close" onClick={() => setPromoPanel(null)}>{offer ? 'Ahora no' : 'Cerrar'}</button>
        </div>
      </div>
    )
  }

  function renderProductModal(kTheme?: KioskCategoryTheme | null) {
    if (!modalProduct) return null
    // Kiosk, themed category: the sheet takes that category's colors
    const mBg = kTheme?.cardBg || kTheme?.pageBg || cfgModalBg
    const mDark = kTheme?.cardBg || kTheme?.pageBg ? isDarkHex(mBg) : cfgModalDark
    // Kiosk: the open product's name, description and quantity in the store's
    // (or the category's) text color — as long as it reads on the sheet;
    // otherwise they keep the sheet's own colors
    const mTextRaw = kTheme?.textColor || cfg.textColor
    const mText = kioskActive && mTextRaw && /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(mTextRaw) && isLightColor(mTextRaw) === mDark ? mTextRaw : ''
    const mThemedBg = !!(kTheme?.cardBg || kTheme?.pageBg)
    const mInk = mText || (mDark ? '#F1F5F9' : '#0F172A')
    const mChipVars = {
      ...chipVars,
      ...(mThemedBg ? {
        '--sf-mt': mInk,
        '--sf-chip-bg': `color-mix(in srgb, ${mInk} 10%, transparent)`,
        '--sf-chip-text': mInk,
        '--sf-chip-border': `color-mix(in srgb, ${mInk} 22%, transparent)`,
        '--sf-chip-hover-text': mInk,
      } : {}),
      ...(kTheme?.accentColor ? { '--sf-chip-sel-bg': kTheme.accentColor, '--sf-chip-sel-text': isDarkHex(kTheme.accentColor) ? '#FFFFFF' : '#0F172A' } : {}),
    }
    // Kiosk: a product always opens big — full screen, large photo (beside
    // the details on a landscape tablet), bigger text and buttons
    const modalFull = cfgModalFull || kioskActive
    return (
      <div className="sf-modal-overlay" style={showHeaderAboveModal ? { top: modalTop } : undefined} onClick={() => setModalProduct(null)}>
        {kioskActive && (
          // Kiosk: the logo loading screen over the product until its photo
          // is in at full resolution (no blurry stand-in)
          <div className={`sf-co-transition sf-kiosk-loader sf-photo-loader${kioskPhotoWait ? '' : ' done'}`}
            aria-hidden="true" onClick={e => e.stopPropagation()}>
            {store.logo_url
              ? <img src={resizedImg(store.logo_url, 400)} alt="" className={`sf-co-transition-logo sf-nav-logo-${cfgLogoShape}`} />
              : <div className="sf-co-transition-name">{store.name}</div>}
            <div className="sf-co-transition-bar"><span /></div>
          </div>
        )}
        {maxHit && (
          <div key={maxHit.n} className="sf-max-toast" role="alert" onClick={e => { e.stopPropagation(); setMaxHit(null) }}>
            <span className="sf-max-toast-icon">!</span>
            <span>{maxHit.text}<small>Quita una para elegir otra</small></span>
          </div>
        )}
        {chipNutritionPreview && (
          <div
            className="sf-chip-nutrition-tip"
            style={{ top: chipNutritionPreview.top, left: chipNutritionPreview.left }}
          >
            <div className="sf-chip-nutrition-tip-item"><strong>{Math.round(chipNutritionPreview.choice.calories ?? 0)}</strong><span>kcal</span></div>
            <div className="sf-chip-nutrition-tip-item"><strong>{Math.round(chipNutritionPreview.choice.fat ?? 0)}g</strong><span>grasa</span></div>
            <div className="sf-chip-nutrition-tip-item"><strong>{Math.round(chipNutritionPreview.choice.protein ?? 0)}g</strong><span>prot</span></div>
            <div className="sf-chip-nutrition-tip-item"><strong>{Math.round(chipNutritionPreview.choice.carbs ?? 0)}g</strong><span>carbs</span></div>
          </div>
        )}
        <div className={`sf-modal-wrap${modalFull ? ' sf-modal-wrap-fullpage' : ''}`}>
          {!kioskActive && renderNutritionBadge('sf-modal-nutrition-badge-float')}
        <div
          className={`sf-modal${cfgModalHalf ? ' sf-modal-half' : ''}${modalFull ? ' sf-modal-fullpage' : ''}${kioskActive ? ' sf-modal-kiosk' : ''}${mDark ? ' sf-modal-dark' : ''}${mThemedBg ? ' sf-modal-themed' : ''}`}
          style={{
            ...(showHeaderAboveModal ? { height: `calc(100dvh - ${modalTop}px)`, maxHeight: `calc(100dvh - ${modalTop}px)` } : {}),
            ...(mBg ? { background: mBg } : {}),
            ...(mText ? { '--sf-kmodal-text': mText } : {}),
            ...mChipVars,
          } as React.CSSProperties}
          onClick={e => e.stopPropagation()}
          onTouchStartCapture={e => {
            const t = e.touches[0]
            if (e.touches.length !== 1 || t.clientX > EDGE_SWIPE_ZONE) { edgeSwipeRef.current = null; return }
            const wrap = e.currentTarget.parentElement as HTMLElement
            edgeSwipeRef.current = { x0: t.clientX, y0: t.clientY, lastX: t.clientX, lastT: e.timeStamp, v: 0, locked: false, wrap, overlay: wrap.closest('.sf-modal-overlay') }
            // Keep the photo gallery's own swipe handlers out of this gesture.
            e.stopPropagation()
          }}
          onTouchMoveCapture={e => {
            const g = edgeSwipeRef.current
            if (!g) return
            e.stopPropagation()
            const t = e.touches[0]
            const dx = Math.max(0, t.clientX - g.x0)
            const dy = t.clientY - g.y0
            if (!g.locked) {
              if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
              // Mostly vertical → it's a scroll, not a back swipe.
              if (Math.abs(dy) > Math.abs(dx)) { edgeSwipeRef.current = null; return }
              g.locked = true
              g.wrap.style.transition = 'none'
              if (g.overlay) g.overlay.style.transition = 'none'
            }
            const dt = Math.max(1, e.timeStamp - g.lastT)
            g.v = (t.clientX - g.lastX) / dt
            g.lastX = t.clientX; g.lastT = e.timeStamp
            g.wrap.style.transform = `translateX(${dx}px)`
            if (g.overlay) g.overlay.style.backgroundColor = `rgba(15,23,42,${0.55 * (1 - Math.min(1, dx / window.innerWidth))})`
          }}
          onTouchEndCapture={e => {
            const g = edgeSwipeRef.current
            edgeSwipeRef.current = null
            if (!g) return
            e.stopPropagation()
            if (!g.locked) return
            const dx = Math.max(0, g.lastX - g.x0)
            const close = dx > window.innerWidth * 0.33 || g.v > 0.5
            const ease = 'cubic-bezier(0.25, 0.46, 0.45, 0.94)'
            g.wrap.style.transition = `transform 0.22s ${ease}`
            if (g.overlay) g.overlay.style.transition = `background-color 0.22s ${ease}`
            if (close) {
              g.wrap.style.transform = 'translateX(100%)'
              if (g.overlay) g.overlay.style.backgroundColor = 'rgba(15,23,42,0)'
              setTimeout(() => setModalProduct(null), 220)
            } else {
              g.wrap.style.transform = ''
              if (g.overlay) g.overlay.style.backgroundColor = ''
            }
          }}
          onTouchCancelCapture={() => {
            const g = edgeSwipeRef.current
            edgeSwipeRef.current = null
            if (g?.locked) { g.wrap.style.transform = ''; if (g.overlay) g.overlay.style.backgroundColor = '' }
          }}
        >
          {/* Full-page mode also closes by swiping from the left edge; its X
              sits over the photo, so it gets a dark translucent style. */}
          <button
            className={`sf-modal-close${modalFull ? ' sf-modal-close-full' : ''}`}
            onClick={() => setModalProduct(null)}
            aria-label="Cerrar"
          >
            {modalFull ? (
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M15 5L5 15M5 5l10 10" /></svg>
            ) : '×'}
          </button>

          <div className={`sf-modal-product-head${modalFull ? ' sf-modal-product-head-hero' : ''}`}>
            {!modalDisplayImage && kioskActive && (
              // kiosk: no photo still gets the big picture area (its initial), like the cards
              <div className="sf-modal-img-wrap sf-modal-kiosk-ph" aria-hidden="true">
                <span>{modalProduct.name.trim().charAt(0).toUpperCase()}</span>
              </div>
            )}
            {modalDisplayImage && (() => {
              // Gallery for whatever is currently shown: the selected
              // color's own photos, or the product's own photos when no
              // color is picked (colors are switched via the swatches
              // below). When there's more than one photo, dragging a
              // finger over the image itself swipes between them.
              const cvs = modalProduct.options?.colorVariants
              const selectedVariant = modalColor && cvs?.length ? cvs.find(v => v.label === modalColor) : null
              const imgs = (selectedVariant
                ? [selectedVariant.imageUrl, ...(selectedVariant.imageUrls ?? [])]
                : [modalProduct.image_url, ...(modalProduct.options?.images ?? [])]
              ).filter(Boolean) as string[]
              const swipeable = imgs.length > 1
              const curIdx = Math.min(modalImgIdx, imgs.length - 1)
              const openLightbox = () => setLightbox({ images: imgs.length > 0 ? imgs : [modalDisplayImage!], idx: curIdx })
              // kiosk: each photo zooms inside its own box
              const inZoom = (node: React.ReactNode, active: boolean, key?: string | null) => kioskActive
                ? <KioskZoom key={key ?? undefined} active={active} busyRef={kioskZoomBusyRef}>{node}</KioskZoom>
                : node
              return (
                <div
                  className="sf-modal-img-wrap"
                  style={swipeable ? { touchAction: 'pan-y' } : undefined}
                  onTouchStart={swipeable ? e => {
                    touchStartX.current = e.touches[0].clientX
                    swipedRef.current = false
                    dragStartIdxRef.current = curIdx
                    if (modalImgStripRef.current) modalImgStripRef.current.classList.add('dragging')
                  } : undefined}
                  onTouchMove={swipeable ? e => {
                    if (kioskZoomBusyRef.current) return
                    const dx = e.touches[0].clientX - touchStartX.current
                    if (Math.abs(dx) > 5) {
                      e.stopPropagation()
                      const strip = modalImgStripRef.current
                      if (strip) {
                        const n = imgs.length
                        const fw = strip.offsetWidth / n
                        const pct = (Math.max(0, Math.min((n - 1) * fw, dragStartIdxRef.current * fw - dx)) / (n * fw)) * 100
                        strip.style.transform = `translateX(-${pct}%)`
                      }
                    }
                  } : undefined}
                  onTouchEnd={swipeable ? e => {
                    const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current
                    const strip = modalImgStripRef.current
                    if (strip) strip.classList.remove('dragging')
                    if (kioskZoomBusyRef.current) {
                      // the gesture was a zoom, not a swipe: stay on this photo
                      if (e.touches.length === 0) kioskZoomBusyRef.current = false
                      swipedRef.current = true
                      if (strip) strip.style.transform = `translateX(-${dragStartIdxRef.current * (100 / imgs.length)}%)`
                      setModalImgIdx(dragStartIdxRef.current)
                      return
                    }
                    if (Math.abs(dx) > 40) {
                      swipedRef.current = true
                      const next = dx < 0 ? Math.min(imgs.length - 1, dragStartIdxRef.current + 1) : Math.max(0, dragStartIdxRef.current - 1)
                      setModalImgIdx(next)
                    } else {
                      setModalImgIdx(dragStartIdxRef.current)
                    }
                  } : undefined}
                  // kiosk: the photo zooms right where it is instead of opening over everything
                  onClick={() => { if (swipedRef.current) { swipedRef.current = false } else if (!kioskActive) { openLightbox() } }}
                >
                  {swipeable ? (
                    <div
                      className="sf-modal-img-strip"
                      ref={modalImgStripRef}
                      style={{ width: `${imgs.length * 100}%`, transform: `translateX(-${curIdx * (100 / imgs.length)}%)` }}
                    >
                      {imgs.map((img, i) => (
                        <div key={i} className="sf-modal-img-frame" style={{ width: `${100 / imgs.length}%` }}>
                          {inZoom(isVideoUrl(img)
                            ? <video src={img} autoPlay muted loop playsInline className="sf-modal-img sf-modal-img-zoom" />
                            : <ProgressiveImg key={img} src={img} alt={modalProduct.name} className="sf-modal-img sf-modal-img-zoom" original={kioskActive}
                                onWait={kioskActive && i === curIdx ? setKioskPhotoWait : undefined} />, i === curIdx)}
                        </div>
                      ))}
                    </div>
                  ) : (
                    inZoom(isVideoUrl(modalDisplayImage)
                      ? <video src={modalDisplayImage} autoPlay muted loop playsInline className="sf-modal-img sf-modal-img-zoom" />
                      : <ProgressiveImg key={modalDisplayImage ?? ''} src={modalDisplayImage ?? ''} alt={modalProduct.name} original={kioskActive} onWait={kioskActive ? setKioskPhotoWait : undefined} className="sf-modal-img sf-modal-img-zoom" />, true, modalDisplayImage)
                  )}
                  {imgs.length > 1 && (
                    <div className="sf-slide-dots sf-modal-img-dots">
                      {imgs.map((_, i) => <div key={i} className={`sf-slide-dot${i === curIdx ? ' on' : ''}`} />)}
                    </div>
                  )}
                </div>
              )
            })()}
            <div className="sf-modal-product-info">
              <div className="sf-modal-name">{modalProduct.name}</div>
              {modalProduct.description && <div className="sf-modal-desc">{modalProduct.description}</div>}
              <div className="sf-modal-base-price">
                {currencySymbol}{(modalProduct.price + modalExtraPrice).toFixed(2)}
                {bsLine(modalProduct.price + modalExtraPrice)}
                {productSale(modalProduct)
                  ? <>
                      <span className="sf-modal-base-price-was">{currencySymbol}{(productSale(modalProduct)!.was + modalExtraPrice).toFixed(2)}</span>
                      <span className="sf-sale-pill" style={productSale(modalProduct)!.style}>{productSale(modalProduct)!.badge}</span>
                    </>
                  : modalExtraPrice > 0 && <span className="sf-modal-base-price-was">{currencySymbol}{Number(modalProduct.price).toFixed(2)}</span>}
              </div>
              {modalProduct.options?.twoForOne && (
                <div className="sf-modal-promo"><span className="sf-promo-pill">2x1</span>Combínalo con otro producto 2x1: el más barato sale gratis</div>
              )}
            </div>
          </div>

          {modalWizardActive && modalWizardStep ? (
            <div key={modalStep} ref={wizardBodyRef} className="sf-modal-body sf-modal-wizard">
              <div className="sf-modal-wizard-progress">
                {modalWizardSteps.map((_, i) => (
                  <div key={i} className={`sf-modal-wizard-dot${i === modalStep ? ' active' : ''}${i < modalStep ? ' done' : ''}`} />
                ))}
              </div>
              <div className="sf-modal-wizard-question">
                {modalWizardStep.kind === 'variable' ? modalWizardStep.group.label : 'Color'}
                {modalWizardStep.kind === 'variable' && !cfgHideVariableCount && (
                  <span className={`sf-modal-count${wizardVarMinMax.min > 0 && wizardVarCount < wizardVarMinMax.min ? '' : ' complete'}`}>{wizardVarCount}/{wizardVarMinMax.max}</span>
                )}
                {modalWizardStep.kind === 'variable' && wizardVarMinMax.min > 0 && !cfgHideVariableCount && (
                  <span className="sf-modal-wizard-hint">Elige {wizardVarMinMax.min === wizardVarMinMax.max ? wizardVarMinMax.min : `${wizardVarMinMax.min}-${wizardVarMinMax.max}`}</span>
                )}
              </div>
              {modalWizardStep.kind === 'variable' ? (
                <div className="sf-modal-chips sf-modal-wizard-chips">
                  {modalWizardStep.group.choices.map(normalizeChoice).map(c => (
                    <button
                      key={maxHit?.key === `${modalWizardStep.group.label}::${c.value}` ? `${c.value}-${maxHit.n}` : c.value}
                      className={`sf-modal-chip${c.imageUrl ? ' sf-chip-photo' : ''}${(modalVars[modalWizardStep.group.label] ?? []).includes(c.value) ? ' selected' : ''}${maxHit?.key === `${modalWizardStep.group.label}::${c.value}` ? ' sf-chip-shake' : ''}`}
                      style={c.imageUrl ? { backgroundImage: `linear-gradient(to top, rgba(0,0,0,0.7), rgba(0,0,0,0.05) 75%), url(${resizedImg(c.imageUrl, 400)})` } : undefined}
                      onClick={() => chipClick(() => {
                        toggleModalVar(modalWizardStep.group, c.value)
                        if (wizardVarMinMax.max <= 1) advanceModalWizard()
                      })}
                      onPointerDown={e => chipPressStart(e, c)}
                      onPointerUp={chipPressEnd}
                      onPointerLeave={chipPressEnd}
                      onPointerCancel={chipPressEnd}
                      onContextMenu={e => e.preventDefault()}
                    >
                      {c.value}
                      {modalNutritionEnabled && choiceHasNutrition(c) && <span className="sf-modal-chip-nutrition-dot" />}
                      {modalNutritionEnabled && (c.diets ?? []).some(d => DIET_LABELS[d]) && (
                        <span className="sf-chip-diets">
                          {c.diets!.filter(d => DIET_LABELS[d]).map(d => <span key={d} className={`sf-diet sf-diet-${d}`} title={DIET_LABELS[d]}>{d}</span>)}
                        </span>
                      )}
                      {c.price > 0 && <span className="sf-modal-chip-price">+{currencySymbol}{c.price.toFixed(2)}</span>}
                    </button>
                  ))}
                </div>
              ) : (modalProduct.options?.colorVariants?.length ?? 0) > 0 ? (
                <div className="sf-modal-color-swatches sf-modal-wizard-swatches">
                  {modalProduct.options!.colorVariants!.map((v, i) => (
                    <button
                      key={i}
                      className={`sf-modal-color-swatch${modalColor === v.label ? ' selected' : ''}`}
                      style={{ background: v.color }}
                      title={v.label}
                      onClick={() => {
                        setModalColor(v.label)
                        setSelectedVariants(p => ({ ...p, [modalProduct!.id]: i }))
                        advanceModalWizard()
                      }}
                    />
                  ))}
                </div>
              ) : (
                <div className="sf-modal-chips sf-modal-wizard-chips">
                  {modalProduct.options!.colors!.map(c => (
                    <button
                      key={c}
                      className={`sf-modal-chip${modalColor === c ? ' selected' : ''}`}
                      onClick={() => {
                        setModalColor(c)
                        advanceModalWizard()
                      }}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
              <div className="sf-modal-wizard-actions">
                {modalStep > 0 && (
                  <button className="sf-modal-wizard-back" onClick={() => setModalStep(s => Math.max(0, s - 1))}>
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" width="1.1em" height="1.1em"><path d="M12 15l-5-5 5-5" /></svg>
                    Atrás
                  </button>
                )}
                {/* "Siguiente" is the main action (filled); "Omitir" stays outlined */}
                <button
                  className={`sf-modal-wizard-skip${wizardVarMinMax.min > 0 || wizardVarCount > 0 ? ' next' : ''}`}
                  disabled={!wizardVarSatisfied}
                  onClick={() => setModalStep(s => s + 1)}
                >
                  {wizardVarMinMax.min > 0 || wizardVarCount > 0 ? 'Siguiente' : 'Omitir'}
                  {(wizardVarMinMax.min > 0 || wizardVarCount > 0) && (
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" width="1.1em" height="1.1em"><path d="M8 5l5 5-5 5" /></svg>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div className="sf-modal-body">
              {!cfgModalWizard && modalProduct.options?.variables?.filter(g => g.choices.length > 0).map((g, gi) => {
                const { min, max } = groupMinMax(g)
                const count = (modalVars[g.label] ?? []).length
                return (
                  <div key={gi} className="sf-modal-section">
                    <div className="sf-modal-section-title">
                      {g.label}
                      {!cfgHideVariableCount && <span className={`sf-modal-count${min > 0 && count < min ? '' : ' complete'}`}>{count}/{max}</span>}
                      {min > 0
                        ? <span className="sf-required">requerido{max > 1 && !cfgHideVariableCount ? ` · elige ${min === max ? min : `${min}-${max}`}` : ''}</span>
                        : max > 1 && !cfgHideVariableCount && <span className="sf-optional">opcional · hasta {max}</span>}
                    </div>
                    <div className="sf-modal-chips">
                      {g.choices.map(normalizeChoice).map(c => (
                        <button
                          key={maxHit?.key === `${g.label}::${c.value}` ? `${c.value}-${maxHit.n}` : c.value}
                          className={`sf-modal-chip${c.imageUrl ? ' sf-chip-photo' : ''}${(modalVars[g.label] ?? []).includes(c.value) ? ' selected' : ''}${maxHit?.key === `${g.label}::${c.value}` ? ' sf-chip-shake' : ''}`}
                          style={c.imageUrl ? { backgroundImage: `linear-gradient(to top, rgba(0,0,0,0.7), rgba(0,0,0,0.05) 75%), url(${resizedImg(c.imageUrl, 400)})` } : undefined}
                          onClick={() => chipClick(() => toggleModalVar(g, c.value))}
                          onPointerDown={e => chipPressStart(e, c)}
                          onPointerUp={chipPressEnd}
                          onPointerLeave={chipPressEnd}
                          onPointerCancel={chipPressEnd}
                          onContextMenu={e => e.preventDefault()}
                        >
                          {c.value}
                          {modalNutritionEnabled && choiceHasNutrition(c) && <span className="sf-modal-chip-nutrition-dot" />}
                      {modalNutritionEnabled && (c.diets ?? []).some(d => DIET_LABELS[d]) && (
                        <span className="sf-chip-diets">
                          {c.diets!.filter(d => DIET_LABELS[d]).map(d => <span key={d} className={`sf-diet sf-diet-${d}`} title={DIET_LABELS[d]}>{d}</span>)}
                        </span>
                      )}
                          {c.price > 0 && <span className="sf-modal-chip-price">+{currencySymbol}{c.price.toFixed(2)}</span>}
                        </button>
                      ))}
                    </div>
                    {min > 0 && count < min && cfgShowMinHint && <div className="sf-modal-section-hint">Elige al menos {min}</div>}
                  </div>
                )
              })}

              {!cfgModalWizard && ((modalProduct.options?.colorVariants?.length ?? 0) > 0 ? (
                <div className="sf-modal-section">
                  <div className="sf-modal-section-title">Color</div>
                  <div className="sf-modal-color-swatches">
                    {modalProduct.options!.colorVariants!.map((v, i) => (
                      <button
                        key={i}
                        className={`sf-modal-color-swatch${modalColor === v.label ? ' selected' : ''}`}
                        style={{ background: v.color }}
                        title={v.label}
                        onClick={() => {
                          const next = modalColor === v.label ? undefined : v.label
                          setModalColor(next)
                          if (next) setSelectedVariants(p => ({ ...p, [modalProduct!.id]: i }))
                        }}
                      />
                    ))}
                  </div>
                </div>
              ) : (modalProduct.options?.colors?.length ?? 0) > 0 ? (
                <div className="sf-modal-section">
                  <div className="sf-modal-section-title">Color</div>
                  <div className="sf-modal-chips">
                    {modalProduct.options!.colors!.map(c => (
                      <button
                        key={c}
                        className={`sf-modal-chip${modalColor === c ? ' selected' : ''}`}
                        onClick={() => setModalColor(prev => prev === c ? undefined : c)}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null)}

              {(modalProduct.options?.additionals?.length ?? 0) > 0 && (
                <div className="sf-modal-section">
                  <div className="sf-modal-section-title">Adicionales</div>
                  {modalProduct.options!.additionals!.map((a, i) => (
                    <div
                      key={i}
                      className={`sf-modal-extra${modalAdditionals.has(i) ? ' selected' : ''}`}
                      onClick={() => setModalAdditionals(prev => {
                        const next = new Set(prev)
                        next.has(i) ? next.delete(i) : next.add(i)
                        return next
                      })}
                    >
                      <div className={`sf-modal-extra-check${modalAdditionals.has(i) ? ' on' : ''}`} />
                      <span className="sf-modal-extra-name">{a.name}</span>
                      {a.price > 0 && <span className="sf-modal-extra-price">+{currencySymbol}{a.price.toFixed(2)}</span>}
                    </div>
                  ))}
                </div>
              )}

              {modalProduct.options?.allowNotes && (
                <div className="sf-modal-section">
                  <div className="sf-modal-section-title">Notas <span className="sf-optional">opcional</span></div>
                  <textarea
                    className="sf-modal-notes"
                    placeholder="Instrucciones especiales..."
                    value={modalNotes}
                    onChange={e => setModalNotes(e.target.value)}
                    rows={2}
                  />
                </div>
              )}
            </div>
          )}

          {!modalWizardActive && (
            <div className="sf-modal-footer">
              <div className="sf-modal-qty">
                <button onClick={() => setModalQty(q => Math.max(1, q - 1))}>−</button>
                <span>{modalQty}</span>
                <button onClick={() => setModalQty(q => q + 1)}>+</button>
              </div>
              <button className="sf-modal-confirm" onClick={confirmModal} disabled={!modalVariablesOk}>
                {editingKey ? 'Guardar cambios' : 'Agregar'} · {currencySymbol}{((modalProduct.price + modalExtraPrice) * modalQty).toFixed(2)}
              </button>
            </div>
          )}
        </div>
        </div>
      </div>
    )
  }

  // ── Modal helpers ──
  // Below a group's max, tapping a choice toggles it into the selection
  // (or, for a max-1 group, replaces it — same as the old single-select).
  function toggleModalVar(group: VariableGroup, value: string) {
    const { max } = groupMinMax(group)
    const picked = modalVars[group.label] ?? []
    if (max > 1 && !picked.includes(value) && picked.length >= max) {
      setMaxHit({
        key: `${group.label}::${value}`,
        text: `Ya alcanzaste el máximo de ${group.label} permitido (${max})`,
        n: (maxHit?.n ?? 0) + 1,
      })
      try { navigator.vibrate?.(80) } catch {}
      return
    }
    setModalVars(v => {
      const current = v[group.label] ?? []
      if (max <= 1) return { ...v, [group.label]: current[0] === value ? [] : [value] }
      if (current.includes(value)) return { ...v, [group.label]: current.filter(x => x !== value) }
      if (current.length >= max) return v
      return { ...v, [group.label]: [...current, value] }
    })
  }
  function openProductModal(p: Product) {
    setModalProduct(p)
    setEditingKey(null)
    setModalVars({})
    let initialColor: string | undefined
    if (p.options?.colorVariants?.length) {
      initialColor = p.options.colorVariants[0]?.label
    }
    setModalColor(initialColor)
    setModalAdditionals(new Set())
    setModalNotes('')
    setModalQty(1)
    setModalStep(0)
  }

  function itemEditable(item: CartItem): boolean {
    const o = products.find(p => p.id === item.productId)?.options ?? item.options
    return !!item.productId && !!o && (
      (o.variables ?? []).some(g => g.choices.length > 0) || !!o.colors?.length || !!o.colorVariants?.length || !!o.additionals?.length || !!o.allowNotes
    )
  }
  function openEditItem(item: CartItem) {
    const p = products.find(x => x.id === item.productId)
    const prod: Product = p ?? { id: item.productId ?? '', name: item.name, description: null, price: item.price, image_url: item.image_url, options: item.options }
    const so = item.selectedOptions
    setModalProduct(prod)
    setEditingKey(item.id)
    setModalVars(Object.fromEntries(Object.entries(so?.variables ?? {}).map(([k, v]) => [k, variableValues(v)])))
    setModalColor(so?.color ?? (prod.options?.colorVariants?.length ? prod.options.colorVariants[0]?.label : undefined))
    const adds = prod.options?.additionals ?? []
    setModalAdditionals(new Set(adds.flatMap((a, i) => (so?.additionals ?? []).some(x => x.name === a.name) ? [i] : [])))
    setModalNotes(so?.notes ?? '')
    setModalQty(item.quantity)
    setModalStep(999) // every option on one screen, not the step-by-step wizard
  }

  function confirmModal() {
    if (!modalProduct || !modalVariablesOk) return
    const selectedAdds = (modalProduct.options?.additionals ?? []).filter((_, i) => modalAdditionals.has(i))
    const extraPrice   = selectedAdds.reduce((s, a) => s + a.price, 0) + modalVariablePrice
    const variantImage = modalColor && modalProduct.options?.colorVariants?.length
      ? (modalProduct.options.colorVariants.find(v => v.label === modalColor)?.imageUrl ?? null)
      : null
    const modalVarsClean = Object.fromEntries(Object.entries(modalVars).filter(([, values]) => values.length > 0))
    const newKey = buildCartKey(modalProduct.id, modalColor, Object.keys(modalVarsClean).length ? modalVarsClean : undefined)
    setCart(prev => {
      const next = { ...prev }
      if (editingKey) delete next[editingKey]
      const baseQty = next[newKey]?.quantity ?? 0
      next[newKey] = {
        id: newKey, productId: modalProduct.id, name: modalProduct.name,
        price: modalProduct.price, extraPrice,
        image_url: variantImage ?? modalProduct.image_url, quantity: baseQty + modalQty,
        options: modalProduct.options ?? undefined,
        selectedOptions: {
          variables:   Object.keys(modalVarsClean).length ? modalVarsClean : undefined,
          color:       modalColor,
          additionals: selectedAdds.length ? selectedAdds : undefined,
          notes:       modalNotes.trim() || undefined,
        },
      }
      return next
    })
    setEditingKey(null)
    setModalProduct(null)
    // 2x1: a lone promo unit is offered a partner
    if (modalProduct.options?.twoForOne) {
      const units = Object.values(cart).filter(i => i.id !== editingKey && isPromoItem(i)).reduce((s, i) => s + i.quantity, 0) + modalQty
      if (units % 2 === 1) setPromoPanel('offer')
    }
  }

  function clearCart() { setCart({}); clearSavedCart() }

  // Checkout suggestions (Checkout → Sugerencias): products of the chosen
  // categories (drinks, say), offered under the cart. One with nothing to
  // choose goes straight in; one with choices (sizes, flavors…) opens so
  // they can be picked.
  function suggestionNeedsChoice(p: Product) {
    const o = p.options
    return !!(o?.colorVariants?.length || o?.colors?.length || (o?.variables ?? []).some(g => g.choices.length > 0 && groupMinMax(g).min > 0))
  }
  function addSuggestion(p: Product) {
    if (suggestionNeedsChoice(p)) {
      // back to the store with the product open; the cart stays as it is
      setView('catalog')
      openProductModal(p)
      return
    }
    const key = buildCartKey(p.id)
    setCart(prev => ({
      ...prev,
      [key]: {
        id: key, productId: p.id, name: p.name, price: p.price, extraPrice: 0,
        image_url: p.image_url, quantity: (prev[key]?.quantity ?? 0) + 1,
        options: p.options ?? undefined, selectedOptions: {},
      },
    }))
  }

  function updateQty(id: string, delta: number) {
    setCart(prev => {
      const next = (prev[id]?.quantity ?? 0) + delta
      if (next <= 0) { const { [id]: _, ...rest } = prev; return rest }
      return { ...prev, [id]: { ...prev[id], quantity: next } }
    })
  }

  // What to tell the customer when sharing the location didn't work
  function locationMessage(): string {
    if (locationState !== 'denied') return locationNote
    const app = inAppBrowserName()
    const orMap = mapboxToken ? ', o márcala en el mapa' : ''
    return app
      ? `${app} no deja compartir la ubicación. Abre esta tienda en Chrome o Safari (menú ⋯ → "Abrir en el navegador")${orMap}.`
      : `La ubicación está bloqueada. Toca el candado junto a la dirección del sitio (o ve a los ajustes del teléfono → Ubicación), permite el acceso y vuelve a intentar${orMap}.`
  }

  function requestLocation() {
    setLocationNote('')
    const orMap = mapboxToken ? ', o márcala en el mapa' : ''
    if (!navigator.geolocation) {
      setLocationState('idle')
      const app = inAppBrowserName()
      setLocationNote(app
        ? `${app} no deja compartir la ubicación desde su navegador. Abre esta tienda en Chrome o Safari (menú ⋯ → "Abrir en el navegador")${orMap}.`
        : `Tu navegador no permite compartir la ubicación. Prueba con otro navegador${orMap}.`)
      return
    }
    setLocationState('requesting')
    const granted = (pos: GeolocationPosition) => {
      setCustomerLat(pos.coords.latitude)
      setCustomerLng(pos.coords.longitude)
      setLocationState('granted')
    }
    const failed = (err: GeolocationPositionError) => {
      // code 1 = permission denied; 2 = unavailable; 3 = timeout
      if (err.code === 1) { setLocationState('denied'); return }
      setLocationState('idle')
      setLocationNote(err.code === 3
        ? `Tu dispositivo tardó demasiado en dar la ubicación. Activa el GPS y vuelve a intentar${orMap}.`
        : `No pudimos detectar tu ubicación. Revisa que el GPS esté encendido y vuelve a intentar${orMap}.`)
    }
    navigator.geolocation.getCurrentPosition(
      granted,
      (err) => {
        if (err.code === 1) { failed(err); return }
        // precise GPS didn't answer in time (a laptop, indoors): settle for an
        // approximate fix, but only one good enough to place the customer in a zone
        navigator.geolocation.getCurrentPosition(
          pos => {
            if (pos.coords.accuracy <= 1000) { granted(pos); return }
            setLocationState('idle')
            setLocationNote(`Tu ubicación salió muy aproximada para confirmar tu zona. Activa el GPS y vuelve a intentar${orMap}.`)
          },
          failed,
          { enableHighAccuracy: false, timeout: 15000, maximumAge: 120000 },
        )
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    )
  }

  // Compress the proof photo as soon as it's picked (while the customer is
  // still filling out the rest of checkout), so by the time they submit the
  // file is already small and the upload is near-instant.
  function handleProofFile(f: File) {
    setPaymentProofPreview(URL.createObjectURL(f))
    setPaymentProofFile(f)
    compressImage(f)
      .then(compressed => { if (compressed.size < f.size) setPaymentProofFile(compressed) })
      .catch(() => {})
  }

  // ── Order submit ──
  // What's still missing before the order can go out — all of it, or just
  // one kiosk checkout step's part. Same checks, same order as always.
  function checkoutProblem(only?: CoStep): string | null {
    if (closedNow) return closedText
    const is = (k: CoStep) => !only || only === k
    if (only === 'cart' && cartItems.length === 0) return 'Tu pedido esta vacio'
    if (is('info') && (!customerName.trim() || !customerPhone.trim())) return t('store.error.required')
    if (is('delivery')) {
      if (deliveryType === 'delivery' && cs.showLocationBox !== false && !customerLat && !customerAddress.trim())
        return 'Ingresa tu direccion o comparte tu ubicacion GPS para continuar'
      if (zoneProblem) return zoneProblem
      if (deliveryType === 'national' && (!shippingName.trim() || !shippingCedula.trim() || !shippingPhone.trim() || !customerCity.trim() || !customerState.trim()))
        return 'Completa los datos del envio para continuar'
      if (deliveryType === 'national' && shippingAgencies.length > 0 && !selectedAgencyId) return 'Selecciona la agencia de envio'
      if (deliveryType === 'national' && selectedAgencyId && !agencyAddress.trim()) return 'Ingresa la direccion de la agencia'
    }
    if (is('service') && askServiceType && !serviceType) {
      setServiceMissing(true)
      return 'Elige si tu pedido es para comer aquí o para llevar'
    }
    if (is('delivery') && deliveryType === 'pickup' && serviceType !== 'dine_in' && pickupLocations.length > 0 && !selectedPickupLocationId)
      return 'Selecciona la tienda donde vas a retirar tu pedido'
    if (is('pay')) {
      if (requirePaymentMethod && !selectedPayment && !paymentFreeText.trim()) return 'Debes seleccionar un metodo de pago para continuar'
      if (requirePaymentProof && !selectedStaffPay && selectedPayment !== 'debito_inmediato' && (selectedPayment || paymentFreeText.trim()) && !paymentProofFile) return 'Debes subir el comprobante de pago para continuar'
    }
    return null
  }

  async function handleSubmit() {
    // The dashboard's checkout preview lands here with a pre-filled cart so
    // the owner can see their real checkout rendering — but it must never
    // actually place an order.
    if (isCheckoutPreview) { setError('Esto es una vista previa — los pedidos no se envian aqui.'); return }
    if (isDemo) { setError('Esta es una tienda de ejemplo, el pedido no se envía. Crea la tuya gratis en lyte-app.com'); return }
    const problem = checkoutProblem()
    if (problem) { setError(problem); return }
    // a delivery goes exactly to the point marked: it is checked on a map before the order goes out
    if (deliveryType === 'delivery' && cs.showLocationBox !== false && locKey && locConfirmedKey.current !== locKey) {
      setLocMapFailed(false); setLocConfirm(true)
      return
    }
    setSubmitting(true); setError('')
    const paymentLabel = selectedPayment
      ? (enabledMethods.find(m => m.type === selectedPayment)?.label ?? selectedPayment)
      : paymentFreeText
    const isPickup = deliveryType === 'pickup'
    const isNational = deliveryType === 'national'
    // Kiosk + cash: the customer waits at the kiosk to pay, the Caja screen
    // alerts the staff to come collect it and bring change
    const staffPay = selectedStaffPay

    try {
      const newOrderId = crypto.randomUUID()

      let proofUrl: string | null = null
      if (paymentProofFile) {
        const ext = paymentProofFile.name.split('.').pop() ?? 'jpg'
        const path = `orders/proofs/${store.id}/${newOrderId}.${ext}`
        const { error: upErr } = await supabase.storage
          .from('store-assets')
          .upload(path, paymentProofFile, { upsert: true })
        if (!upErr) {
          const { data: urlData } = supabase.storage.from('store-assets').getPublicUrl(path)
          proofUrl = urlData.publicUrl
        }
      }

      // Goes through our own server instead of straight from the customer's
      // connection to Supabase — one hop the customer's (often mobile, often
      // slower) network doesn't have to make, and it also creates order_items
      // server-side in the same request instead of a second client call.
      const orderRes = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: newOrderId, store_id: store.id,
          customer_name: customerName.trim(), customer_phone: customerPhone.trim(),
          customer_notes: customerNotes.trim() || null,
          customer_lat: customerLat, customer_lng: customerLng, zone_check: true,
          payment_method: paymentLabel || null, total: orderTotal,
          delivery_type: isPickup ? 'pickup' : isNational ? 'national' : 'delivery',
          service_type: askServiceType ? serviceType : null,
          payment_proof_url: proofUrl,
          kiosk_cash: !!staffPay,
          from_kiosk: kioskActive,
          items: cartItems.flatMap(i => {
            // 2x1: the free units are their own line, at no charge
            const free = promoFree[i.id] ?? 0
            const paid = i.quantity - free
            const base = { product_id: i.productId ?? i.id, product_name: i.name }
            return [
              ...(paid > 0 ? [{ ...base, product_price: i.price, quantity: paid, subtotal: +((i.price + i.extraPrice) * paid).toFixed(2), selected_options: i.selectedOptions ?? null }] : []),
              ...(free > 0 ? [{ ...base, product_price: 0, quantity: free, subtotal: 0, selected_options: { ...(i.selectedOptions ?? {}), promo: '2x1' } }] : []),
            ]
          }),
        }),
      })
      if (!orderRes.ok) {
        const { error: orderErrMsg } = await orderRes.json().catch(() => ({ error: 'No se pudo crear el pedido' }))
        throw new Error(orderErrMsg)
      }
      const { order_number: orderNumber } = await orderRes.json().catch(() => ({ order_number: null })) as { order_number: number | null }

      // Débito inmediato: pay it now, before the order goes anywhere. Giving
      // up cancels the order (the sheet does that) and leaves the cart as is.
      let debitNote = ''
      if (selectedPayment === 'debito_inmediato') {
        const r = await new Promise<BankDebitResult>(resolve => {
          bankDebitDone.current = resolve
          setBankDebit({ orderId: newOrderId, phone: customerPhone.trim() })
        })
        bankDebitDone.current = null
        setBankDebit(null)
        if (r.outcome === 'cancelled') {
          setSubmitting(false)
          setError('El pago no se completó y el pedido no se envió. Puedes intentarlo de nuevo o elegir otro método de pago.')
          return
        }
        debitNote = r.outcome === 'paid' ? ` (PAGADO${r.reference ? ` · Ref ${r.reference}` : ''})` : ' (pago en verificación)'
      }

      if (!collectCustomerData && !kioskActive) {
        try { localStorage.setItem('lyte-customer', JSON.stringify({ name: customerName.trim(), phone: customerPhone.trim() })) } catch {}
      }

      if (collectCustomerData && customerCedula.trim()) {
        fetch('/api/customer-lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            store_id: store.id, cedula: customerCedula.trim(),
            name: customerFields.name ? customerName.trim() : null,
            phone: customerFields.phone ? customerPhone.trim() : null,
            address: customerFields.address ? (customerAddress.trim() || null) : null,
          }),
        }).catch(() => {})
      }

      // Comanda lines
      const newDeliveryId = deliveryType === 'delivery' ? crypto.randomUUID() : null
      if (newDeliveryId) setDeliveryTrackId(newDeliveryId)

      const lines: string[] = [
        `*${cs.orderTitle?.trim() || 'Comanda'} #${orderNumber ?? newOrderId.slice(0, 8).toUpperCase()}*`,
        new Date().toLocaleString('es-VE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
        '', `*Nombre:* ${customerName}`, `*Telefono:* ${customerPhone}`,
        ...(askServiceType && serviceType ? [`*Servicio:* ${serviceType === 'dine_in' ? 'PARA COMER AQUÍ' : 'PARA LLEVAR'}`] : []),
        ...(multiTypes && serviceType !== 'dine_in' ? [`*Tipo:* ${isPickup ? 'Retiro en tienda' : isNational ? 'Envio nacional' : 'Domicilio'}`] : []),
        ...(deliveryType === 'delivery' && customerAddress.trim() ? [`*Direccion:* ${customerAddress.trim()}`] : []),
        ...(deliveryType === 'delivery' && cs.showLocationLink && customerLat !== null && customerLng !== null
          ? [`*Ubicacion GPS:* https://www.google.com/maps?q=${customerLat},${customerLng}`] : []),
        ...(isPickup && selectedPickupLocationId ? (() => {
          const loc = pickupLocations.find(p => p.id === selectedPickupLocationId)
          return loc ? [`*Tienda de retiro:* ${loc.name}${loc.address ? ` — ${loc.address}` : ''}`] : []
        })() : []),
        ...(isNational && shippingName.trim() ? [`*Nombre de quien recibe:* ${shippingName.trim()}`] : []),
        ...(isNational && shippingCedula.trim() ? [`*Cedula:* ${shippingCedula.trim()}`] : []),
        ...(isNational && shippingPhone.trim() ? [`*Telefono de quien recibe:* ${shippingPhone.trim()}`] : []),
        ...(isNational && customerCity.trim() ? [`*Ciudad:* ${customerCity.trim()}`] : []),
        ...(isNational && customerState.trim() ? [`*Estado:* ${customerState.trim()}`] : []),
        ...(isNational && selectedAgencyId ? [`*Agencia:* ${shippingAgencies.find(a => a.id === selectedAgencyId)?.name ?? ''}`] : []),
        ...(isNational && agencyAddress.trim() ? [`*Direccion de la agencia:* ${agencyAddress.trim()}`] : []),
        ...(paymentLabel ? [`*Pago:* ${paymentLabel}${debitNote}`] : []),
        '', '*Productos:*',
        ...cartItems.flatMap(i => {
          const free = promoFree[i.id] ?? 0
          const unitTotal = (i.price + i.extraPrice) * (i.quantity - free)
          const rows = [`  - ${i.quantity}x ${i.name}  ${currencySymbol}${unitTotal.toFixed(2)}${free > 0 ? `  (2x1: ${free} gratis)` : ''}`]
          const so = i.selectedOptions
          if (so?.variables) Object.values(so.variables).forEach(v => rows.push(`    ${variableValueLabel(v)}`))
          if (so?.color)     rows.push(`    Color: ${so.color}`)
          if (so?.additionals?.length) rows.push(`    Extras: ${so.additionals.map(a => a.name).join(', ')}`)
          if (so?.notes)     rows.push(`    Nota: ${so.notes}`)
          return rows
        }),
        '', `*Subtotal: ${currencySymbol}${cartTotal.toFixed(2)}*`,
        ...(deliveryFeeAmt > 0 ? [`*Envio: ${currencySymbol}${deliveryFeeAmt.toFixed(2)}${matchedZone ? ` (${matchedZone.name})` : ''}*`] : []),
        `*Total: ${currencySymbol}${orderTotal.toFixed(2)}*`,
        ...(vesAmount ? [`*Total Bs: ${vesAmount.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}*`] : []),
        ...(proofUrl && cs.showProofLink !== false ? ['', `*Comprobante:* ${proofUrl}`] : []),
        ...(customerNotes ? ['', `*Notas:* ${customerNotes}`] : []),
        ...(showTrackLinks && newDeliveryId ? ['', '━━━━━━━━━━━━', '📍 *RASTREA TU PEDIDO EN TIEMPO REAL* 📍', `👉 https://lyte-app.com/delivery/${newDeliveryId}`] : []),
        ...(showTrackLinks && isPickup ? ['', '━━━━━━━━━━━━', '📍 *SIGUE EL ESTADO DE TU PEDIDO* 📍', `👉 https://lyte-app.com/order/${newOrderId}`] : []),
      ]

      // Create delivery record only for domicilio (local courier) — not
      // awaited, same reasoning as order_items above: the tracking link
      // works as soon as this lands, well before the customer would tap it.
      // Pickup and national shipments have no courier record to make.
      if (newDeliveryId) {
        fetch('/api/delivery', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: newDeliveryId,
            store_id: store.id,
            order_id: newOrderId,
            customer_name: customerName.trim(),
            customer_phone: customerPhone.trim(),
            delivery_address: customerAddress.trim(),
            customer_lat: customerLat,
            customer_lng: customerLng,
          }),
        }).catch(() => {})
      }

      const shortId = newOrderId.slice(0, 8).toUpperCase()
      // waits for the payment: a kiosk customer (cash / terminal), or an online
      // customer who pays by terminal at the counter (not delivery: that one
      // is charged at the door) — the order is confirmed once Caja collects
      const waitPay = !!staffPay && (kioskActive || deliveryType !== 'delivery')
      setKioskCash(waitPay ? { id: newOrderId, total: orderTotal, ves: vesAmount, number: orderNumber ?? null, paid: false, kind: staffPay } : null)
      setOrderId(shortId); setCart({}); clearSavedCart()
      if (isPickup) setPickupTrackId(newOrderId)
      else setPickupTrackId('')

      // (a kiosk always confirms on its own screen: never off to WhatsApp)
      if (store.whatsapp && !kioskActive && !(staffPay && deliveryType !== 'delivery')) {
        const num = store.whatsapp.replace(/\D/g, '')
        // National shipments have no live tracking (no local courier, and the
        // pickup status page doesn't apply) — leave both params out so the
        // confirmation page's "track" button stays hidden for them.
        const trackParam = isPickup
          ? `pickup=${newOrderId}`
          : newDeliveryId ? `delivery=${newDeliveryId}` : ''
        // Pass already-loaded settings along so the confirmation page can render
        // instantly instead of re-fetching the store row it just came from.
        const csAny = (store.checkout_settings ?? {}) as Record<string, unknown>
        const mapUrlAny = (store as unknown as { map_url?: string | null }).map_url ?? ''
        const returnTimeout = hp.orderReturnTimeout
        const settingsParams =
          `&swa=${csAny.showWhatsappBtn === false ? 0 : 1}` +
          `&st=${csAny.showTrackBtn === false ? 0 : 1}` +
          `&sm=${csAny.showMapBtn ? 1 : 0}` +
          `&mu=${encodeURIComponent(mapUrlAny)}` +
          `&qb=${queueBoardEnabled ? 1 : 0}` +
          (returnTimeout?.enabled && returnTimeout.seconds ? `&ret=${returnTimeout.seconds}` : '')
        router.push(`/${store.slug}/pedido?id=${shortId}${trackParam ? `&${trackParam}` : ''}&wa=${encodeURIComponent(`https://wa.me/${num}?text=${encodeURIComponent(lines.join('\n'))}`)}${settingsParams}`)
      } else {
        setView('confirmed')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('store.error.generic'))
    }
    setSubmitting(false)
  }

  // ── SPLASH (home page) ──
  const hp = store.template_config?.homePage ?? {}
  const transitionId = hp.transition || 'slide'
  const collectCustomerData = !!hp.enabled && hp.collectCustomerData !== false
  // The welcome page can have its own logo (Pagina de inicio)
  const splashLogo = hp.logoUrl || store.logo_url
  // Welcome page button size (Pagina de inicio), on the same scale as its other sizes
  const splashBtnPx = hp.elementSizes?.button ? hp.elementSizes.button * splashScale : 0
  // the slide bar (280px wide) grows with it, but never past the screen's edges
  const splashBtnScale = splashBtnPx ? Math.min(splashBtnPx / 15, (380 * splashScale - 32) / 280) : 1
  const askServiceType = !!hp.enabled && !!hp.askServiceType
  // With the public queue on, the customer follows the order on its board
  // (a QR on the confirmation) instead of a tracking link of their own.
  const queueBoardEnabled = Boolean(
    (store.template_config as unknown as { trackingConfig?: { queueBoard?: { enabled?: boolean } } })
      ?.trackingConfig?.queueBoard?.enabled
  )
  const showTrackLinks = cs.showTrackBtn !== false && !queueBoardEnabled
  const customerFields = {
    name: hp.customerFields?.name !== false,
    phone: hp.customerFields?.phone !== false,
    address: hp.customerFields?.address !== false,
  }
  // The question comes after these fields, and someone eating in has no
  // address to give: the checkout asks for it if the order is delivered.
  const askAddressOnSplash = customerFields.address && !askServiceType

  // Eating in needs no delivery at all. Taking away leaves the checkout's
  // usual choices, starting on store pickup when the store offers it.
  function chooseService(next: 'dine_in' | 'takeout') {
    setServiceType(next); setServiceMissing(false); setError('')
    setDeliveryType(next === 'dine_in' || puOn ? 'pickup' : dtOn ? 'delivery' : natOn ? 'national' : 'delivery')
  }

  // The welcome page's button: straight in, or on to the question first
  function afterWelcome() {
    if (askServiceType) { servicePicked.current = false; setSplashStep('service'); return }
    proceedToTransition()
  }

  function pickServiceAndEnter(next: 'dine_in' | 'takeout') {
    if (servicePicked.current) return // a double tap must not enter twice
    servicePicked.current = true
    chooseService(next)
    proceedToTransition()
  }

  // Kiosk-style reset: clears the session and sends the screen back to the
  // home page (or the catalog, if this store doesn't use one), ready for
  // the next customer. Used by both the inactivity and post-order timers.
  function resetToHome() {
    setCart({}); clearSavedCart()
    setCustomerName(''); setCustomerPhone(''); setCustomerAddress(''); setCustomerNotes('')
    setCustomerCity(''); setCustomerState('')
    setShippingName(''); setShippingCedula(''); setShippingPhone('')
    setSelectedAgencyId(null); setAgencyAddress('')
    setSelectedPickupLocationId(null)
    setCustomerCedula(''); setCedulaStatus('idle')
    setSelectedPayment(''); setPaymentFreeText('')
    setDeliveryTrackId(''); setPickupTrackId('')
    setLocationState('idle'); setCustomerLat(null); setCustomerLng(null); setLocationLabel('')
    setPaymentProofFile(null); setPaymentProofPreview(null)
    setOrderId(''); setError(''); setSplashError('')
    setSplashLeaving(false); setCatalogEnter(false)
    setServiceType(null); setServiceMissing(false); resetWelcomeSteps()
    // The next customer must never see, or repeat, the last one's order
    setLastOrder(null); setShowReorder(false); reorderCheckedRef.current = false
    setShowHeaderReorderHint(false); setHeaderReorderEmpty(false); headerReorderHintShownRef.current = false
    setKioskCatId(null); setCoStep('cart'); setProofCamOpen(false); setKioskHomeAsk(false); setKioskCash(null)
    setDietFilter([]); setDietPanel(false)
    // The welcome overlay sits at the top of the document over the store.
    if (hp.enabled) window.scrollTo(0, 0)
    setView(hp.enabled ? 'splash' : 'catalog')
  }

  // Clicking the header logo takes the customer back to the home page (or
  // the catalog, if this store doesn't use one) — unlike resetToHome, it
  // keeps their cart and any in-progress checkout info intact.
  // Back to the welcome page's first screen: its button (or the slide to
  // enter the cedula) again — not the keypad / question it was left on
  function resetWelcomeSteps() {
    setSplashStep('welcome'); servicePicked.current = false
    setKeypadRevealed(false); setCedulaSlideProgress(0); setCedulaSliding(false); setNewStepIdx(0)
    cedulaSlideDraggingRef.current = false
  }

  function goHome() {
    // Kiosk: going back to the start is the next customer's turn — nothing
    // of this one's stays (asks first when there's an order in the cart)
    if (kioskActive) {
      if (cartCount > 0) { setKioskHomeAsk(true); return }
      setModalProduct(null)
      resetToHome()
      return
    }
    if (focusCategory && !hp.enabled) { closeFocusCategory(); return }
    setModalProduct(null)
    setMenuOpen(false)
    setFocusCategory(null)
    if (hp.enabled) {
      setSplashLeaving(false); setCatalogEnter(false); resetWelcomeSteps()
      window.scrollTo(0, 0)
    }
    setView(hp.enabled ? 'splash' : 'catalog')
  }

  // Reset after N minutes of no interaction (tap/click/scroll/key), so the
  // screen frees up for the next customer if someone walks away mid-browse.
  useEffect(() => {
    const cfg = hp.inactivityTimeout
    if (!cfg?.enabled || !cfg.minutes || view === 'splash') return
    let timer: ReturnType<typeof setTimeout>
    const bump = () => {
      clearTimeout(timer)
      timer = setTimeout(() => resetToHome(), cfg.minutes! * 60000)
    }
    const events: (keyof WindowEventMap)[] = ['mousedown', 'touchstart', 'keydown', 'scroll']
    events.forEach(ev => window.addEventListener(ev, bump))
    bump()
    return () => { clearTimeout(timer); events.forEach(ev => window.removeEventListener(ev, bump)) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, hp.inactivityTimeout?.enabled, hp.inactivityTimeout?.minutes])

  // Reset N seconds after an order is confirmed, so a kiosk hands itself
  // back to the home page instead of sitting on the confirmation screen.
  // A kiosk has no "Seguir comprando" button, so it always does this: after
  // the store's own time, or KIOSK_RETURN_SECS when none is set.
  // (a kiosk customer waiting to pay cash isn't sent away: only after 5
  // minutes, in case they left — the countdown starts once it's collected)
  const waitingPay = !!kioskCash && !kioskCash.paid
  const waitingCash = kioskActive && waitingPay
  const orderReturnSecs = waitingCash ? 300
    : waitingPay ? 0 // (online, waiting to pay at the counter: stays put)
    : hp.orderReturnTimeout?.enabled && hp.orderReturnTimeout.seconds
    ? hp.orderReturnTimeout.seconds
    : kioskActive ? KIOSK_RETURN_SECS : 0

  // Kiosk + cash: checks every few seconds whether the staff marked it
  // collected (Caja), to tell the customer and hand the screen on
  const cashOrderId = waitingPay && view === 'confirmed' ? kioskCash!.id : null
  useEffect(() => {
    if (!cashOrderId) return
    let gone = false
    const check = () => fetch(`/api/orders/payment?id=${cashOrderId}`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(j => { if (!gone && j?.paid) setKioskCash(k => (k && k.id === cashOrderId ? { ...k, paid: true } : k)) })
      .catch(() => {})
    const t = setInterval(check, 3000)
    return () => { gone = true; clearInterval(t) }
  }, [cashOrderId])
  useEffect(() => {
    if (view !== 'confirmed' || !orderReturnSecs) return
    const t = setTimeout(() => resetToHome(), orderReturnSecs * 1000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, orderReturnSecs])

  // Visible countdown for the timer above — purely cosmetic, the actual
  // reset is driven by the setTimeout in the effect above. State updates are
  // deferred via setTimeout(fn, 0) rather than called synchronously in the
  // effect body, same pattern as the reveal-screen timers.
  const [returnCountdown, setReturnCountdown] = useState<number | null>(null)
  useEffect(() => {
    if (view !== 'confirmed' || !orderReturnSecs) {
      const t = setTimeout(() => setReturnCountdown(null), 0)
      return () => clearTimeout(t)
    }
    const seconds = orderReturnSecs
    const t0 = setTimeout(() => setReturnCountdown(seconds), 0)
    const interval = setInterval(() => {
      setReturnCountdown(s => (s !== null && s > 0 ? s - 1 : s))
    }, 1000)
    return () => { clearTimeout(t0); clearInterval(interval) }
  }, [view, orderReturnSecs])

  type CedulaLookupResult = {
    status: 'found' | 'new' | 'error'
    customer?: { name?: string | null; phone?: string | null; address?: string | null }
  }

  async function lookupCedula(cedula: string): Promise<CedulaLookupResult> {
    if (!cedula) return { status: 'error' }
    setCedulaStatus('checking')
    try {
      const res = await fetch(`/api/customer-lookup?store_id=${store.id}&cedula=${encodeURIComponent(cedula)}`)
      const json = await res.json()
      if (!res.ok || json.error) {
        console.error('customer-lookup failed:', json.error)
        setCedulaStatus('idle')
        setSplashError('No pudimos verificar tu cedula, intenta de nuevo')
        return { status: 'error' }
      }
      if (json.found && json.customer) {
        if (customerFields.name && json.customer.name)       setCustomerName(json.customer.name)
        if (customerFields.phone && json.customer.phone)     setCustomerPhone(json.customer.phone)
        if (customerFields.address && json.customer.address) setCustomerAddress(json.customer.address)
        setCedulaStatus('found')
        return { status: 'found', customer: json.customer }
      } else {
        setCedulaStatus('new'); setNewStepIdx(0)
        return { status: 'new' }
      }
    } catch (err) {
      console.error('customer-lookup network error:', err)
      setCedulaStatus('idle')
      setSplashError('No pudimos verificar tu cedula, intenta de nuevo')
      return { status: 'error' }
    }
  }

  // ── Circular number pad for the cedula field (instead of the OS keyboard) ──
  // Lookup only runs when "Empezar" is pressed (handleSplashStart) — the
  // found/new hint and name/phone/address fields must not pop in while typing.
  function resetCedulaDependents() {
    setCedulaStatus('idle')
    setCustomerName(''); setCustomerPhone(''); setCustomerAddress('')
    setCustomerCity(''); setCustomerState('')
    setShippingName(''); setShippingCedula(''); setShippingPhone('')
    setSelectedAgencyId(null); setAgencyAddress('')
    setSelectedPickupLocationId(null)
    setLocationState('idle'); setCustomerLat(null); setCustomerLng(null); setLocationLabel('')
  }
  function pressCedulaDigit(d: string) {
    resetCedulaDependents()
    setCustomerCedula(prev => (prev + d).slice(0, 12))
  }
  function pressCedulaBackspace() {
    resetCedulaDependents()
    setCustomerCedula(prev => prev.slice(0, -1))
  }

  // ── "Slide to reveal" bar that unlocks the number pad ──
  function cedulaSlideUpdate(clientX: number) {
    const bar = cedulaSlideBarRef.current
    if (!bar) return
    const rect = bar.getBoundingClientRect()
    const thumbSize = 56, pad = 6
    const travel = rect.width - thumbSize - pad * 2
    const raw = travel > 0 ? (clientX - rect.left - pad - thumbSize / 2) / travel : 0
    setCedulaSlideProgress(Math.min(1, Math.max(0, raw)))
  }
  function cedulaSlidePointerDown(e: React.PointerEvent) {
    cedulaSlideDraggingRef.current = true
    setCedulaSliding(true)
    e.currentTarget.setPointerCapture(e.pointerId)
    cedulaSlideUpdate(e.clientX)
  }
  function cedulaSlidePointerMove(e: React.PointerEvent) {
    if (!cedulaSlideDraggingRef.current) return
    cedulaSlideUpdate(e.clientX)
  }
  function cedulaSlidePointerUp() {
    if (!cedulaSlideDraggingRef.current) return
    cedulaSlideDraggingRef.current = false
    setCedulaSliding(false)
    setCedulaSlideProgress(prev => {
      if (prev >= 0.82) { setTimeout(() => setKeypadRevealed(true), 200); return 1 }
      return 0
    })
  }

  // The splash only leaves once the storefront mounted underneath it has
  // settled: every image and video in its first ~1.5 screens has loaded
  // (videos: enough to play), fonts are ready, and two frames have passed
  // for measured positions to apply. Capped so a slow network still gets
  // in; the button shows a spinner if it has to wait at all.
  const [splashWaiting, setSplashWaiting] = useState(false)
  function storefrontReady(): boolean {
    const page = document.querySelector('.sf-page')
    // The page is clipped to one screen under the welcome overlay, so lazy
    // media below that wouldn't start loading — wait on the first screen.
    return !!page && onScreenMediaReady(page, 1)
  }
  function proceedToTransition() {
    if (splashWaiting) return
    let finished = false
    const go = () => {
      if (finished) return
      finished = true
      setSplashWaiting(false)
      requestAnimationFrame(() => requestAnimationFrame(runSplashTransition))
    }
    const started = Date.now()
    const check = () => {
      if (finished) return
      if (storefrontReady()) { (document.fonts?.ready ?? Promise.resolve()).then(go); return }
      if (Date.now() - started > 6000) { go(); return }
      setTimeout(check, 100)
    }
    check()
    setTimeout(() => { if (!finished) setSplashWaiting(true) }, 150)
  }

  function runSplashTransition() {
    if (transitionId === 'logo-morph' && splashLogoRef.current) {
      const r = splashLogoRef.current.getBoundingClientRect()
      setLogoMorphStart({ top: r.top, left: r.left, width: r.width, height: r.height })
      setSplashLeaving(true)
      setTimeout(() => { setCatalogEnter(true); setView('catalog') }, 300)
      return
    }
    if (transitionId === 'reveal') {
      setSplashLeaving(true)
      setTimeout(() => setView('reveal'), 350)
      return
    }
    setSplashLeaving(true)
    setTimeout(() => { setCatalogEnter(true); setView('catalog') }, 550)
  }

  function finishReveal() {
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current)
    setCatalogEnter(true)
    setView('catalog')
  }

  function enterStore(status: 'found' | 'new', foundCustomer?: CedulaLookupResult['customer']) {
    const cedula = customerCedula.trim()

    if (status === 'new') {
      if (customerFields.name && !customerName.trim())   { setSplashError('Ingresa tu nombre para continuar'); return }
      if (customerFields.phone && !customerPhone.trim()) { setSplashError('Ingresa tu telefono para continuar'); return }
      if (askAddressOnSplash && !customerAddress.trim() && customerLat === null) {
        setSplashError('Comparte tu ubicacion o ingresa tu direccion para continuar'); return
      }
    }

    // For a just-recognized cedula, use the freshly-fetched values directly
    // rather than customerName/Phone/Address state, which may not have
    // finished updating yet if this runs right after the lookup resolved.
    const nameToSave    = foundCustomer ? (foundCustomer.name ?? '')    : customerName.trim()
    const phoneToSave   = foundCustomer ? (foundCustomer.phone ?? '')   : customerPhone.trim()
    const addressToSave = foundCustomer ? (foundCustomer.address ?? '') : customerAddress.trim()

    fetch('/api/customer-lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        store_id: store.id, cedula,
        name: customerFields.name ? nameToSave : null,
        phone: customerFields.phone ? phoneToSave : null,
        address: customerFields.address ? (addressToSave || null) : null,
      }),
    }).catch(() => {})

    if (customerFields.address && customerLat !== null) {
      const locKey = cedula ? `cedula-${cedula}` : customerPhone.replace(/\D/g, '')
      if (locKey) {
        try {
          const raw = localStorage.getItem(`lyte-locs-${locKey}`)
          const existing: SavedLocation[] = raw ? JSON.parse(raw) : []
          const loc: SavedLocation = {
            id: crypto.randomUUID(),
            label: locationLabel.trim() || customerAddress.trim() || 'Mi ubicacion',
            address: customerAddress,
            lat: customerLat, lng: customerLng,
          }
          const updated = [...existing, loc]
          localStorage.setItem(`lyte-locs-${locKey}`, JSON.stringify(updated))
          setSavedLocations(updated)
          setSelectedLocId(loc.id)
        } catch {}
      }
    }
    afterWelcome()
  }

  async function handleSplashStart() {
    setSplashError('')
    const cedula = customerCedula.trim()

    if (!collectCustomerData) { afterWelcome(); return }

    if (!cedula) { setSplashError('Ingresa tu cedula para continuar'); return }
    if (cedulaStatus === 'found' || cedulaStatus === 'new') { enterStore(cedulaStatus); return }
    const result = await lookupCedula(cedula)
    if (result.status === 'error') return
    // Kiosk: a new customer now goes through their details one step at a
    // time (the steps' last button comes back here) — not straight in
    if (result.status === 'new' && kioskActive && (customerFields.name || customerFields.phone || askAddressOnSplash)) return
    enterStore(result.status, result.customer)
  }

  const logoShapeRadius: Record<string, string> = { circle: '50%', rounded: '8px', square: '0px' }

  function renderLogoMorphOverlay() {
    if (!logoMorphStart || !(store.template_config?.homePage?.logoUrl || store.logo_url)) return null
    const rect = logoMorphFlying && logoMorphEnd ? logoMorphEnd : logoMorphStart
    return (
      <img
        src={store.template_config?.homePage?.logoUrl || store.logo_url!}
        alt=""
        className={`sf-logo-morph${logoMorphFlying ? ' flying' : ''}`}
        style={{
          top: rect.top, left: rect.left, width: rect.width, height: rect.height,
          borderRadius: logoMorphFlying ? (logoShapeRadius[cfgLogoShape] ?? '8px') : '0px',
        }}
        onTransitionEnd={() => {
          if (logoMorphFlying) { setLogoMorphStart(null); setLogoMorphEnd(null); setLogoMorphFlying(false) }
        }}
      />
    )
  }

  // The welcome screens (splash, and the name "reveal" after it) render as
  // an overlay on top of the storefront instead of replacing it: the store
  // underneath mounts right away, so its images, videos and measured
  // positions are all loaded and settled by the time the overlay leaves.
  let welcomeOverlay: React.ReactNode = null
  // Kiosk step-by-step: a step with many options is fitted into the space
  // there is — its buttons get a level tighter (up to 3) until the whole
  // step, "Siguiente" included, shows without scrolling. A step with few
  // keeps the big ones. Set on the element itself (data-fit), measured
  // before it's painted.
  const wizardBodyRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const el = wizardBodyRef.current
    if (!kioskActive || !el) return
    const fit = () => {
      el.dataset.fit = '0'
      for (let lvl = 1; lvl <= 3 && el.scrollHeight > el.clientHeight + 1; lvl++) el.dataset.fit = String(lvl)
    }
    fit()
    // the space settles a moment later (the category row below is measured
    // after), and changes when the screen turns: fitted again each time
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [kioskActive, modalStep, modalProduct, modalColor, cfgModalWizard])

  if (view === 'splash') {
    const splashPoweredColors = poweredByColors(!hp.imageUrl && isLightColor(hp.bgColor || '#0F172A'))
    // The slide-to-enter bar and the Empezar button: under the text, or
    // (Pagina de inicio > posicion del boton) at the bottom of the screen
    const btnBottom = hp.buttonPosition === 'bottom'
    // Kiosk, new customer: their details one step at a time, like the
    // kiosk checkout — a big field per step, the phone on the big keypad
    const newSteps: ('name' | 'phone' | 'address')[] = kioskActive && collectCustomerData && keypadRevealed && cedulaStatus === 'new' && splashStep !== 'service'
      ? [
          ...(customerFields.name ? ['name' as const] : []),
          ...(customerFields.phone ? ['phone' as const] : []),
          ...(askAddressOnSplash ? ['address' as const] : []),
        ]
      : []
    const kioskNewSteps = newSteps.length > 0
    const nsIdx = Math.min(newStepIdx, Math.max(0, newSteps.length - 1))
    const nsCur = newSteps[nsIdx]
    const nsLast = nsIdx === newSteps.length - 1
    const nsNext = () => {
      if (nsCur === 'name' && !customerName.trim()) { setSplashError('Ingresa tu nombre para continuar'); return }
      if (nsCur === 'phone' && !customerPhone.trim()) { setSplashError('Ingresa tu telefono para continuar'); return }
      if (nsCur === 'address' && !customerAddress.trim() && customerLat === null) {
        setSplashError('Comparte tu ubicacion o ingresa tu direccion para continuar'); return
      }
      setSplashError('')
      if (nsLast) handleSplashStart()
      else setNewStepIdx(nsIdx + 1)
    }
    const nsBack = () => {
      setSplashError('')
      if (nsIdx === 0) setCedulaStatus('idle') // back to the cedula, to fix it
      else setNewStepIdx(nsIdx - 1)
    }
    const NS_TITLES = { name: '¿Cómo te llamas?', phone: '¿Cuál es tu teléfono?', address: '¿Dónde te lo llevamos?' }
    // optional colored box around the steps (Pagina de inicio > Datos del cliente)
    const nsBox = hp.newStepsBox?.enabled ? (hp.newStepsBox.color || hp.buttonColor || cfg.accentColor || '#7C3AED') : null
    const nsTheme = nsBox ? boxTheme(nsBox) : null
    const slideBarEl = (
      <div
        ref={cedulaSlideBarRef}
        className={`sf-splash-slide-bar${cedulaSliding ? ' sliding' : ' sf-splash-slide-hint'}`}
        style={{
          '--sf-slide-progress': cedulaSlideProgress,
          ...(hp.buttonColor ? { background: hp.buttonColor } : {}),
          ...(splashBtnScale !== 1 ? {
            transform: `scale(${splashBtnScale})`,
            marginTop: 6 + 34 * (splashBtnScale - 1), marginBottom: 34 * (splashBtnScale - 1),
          } : {}),
        } as React.CSSProperties}
        onPointerDown={cedulaSlidePointerDown}
        onPointerMove={cedulaSlidePointerMove}
        onPointerUp={cedulaSlidePointerUp}
        onPointerCancel={cedulaSlidePointerUp}
      >
        <div className="sf-splash-slide-fill" />
        <span className="sf-splash-slide-label">Desliza para ingresar tu cedula</span>
        <div className="sf-splash-slide-thumb">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="22" height="22">
            <path d="M7 4l6 6-6 6" />
          </svg>
        </div>
      </div>
    )
    const startBtnEl = (
      <button
        className={`sf-splash-btn${collectCustomerData ? ' sf-splash-btn-in' : ''}`}
        style={{
          ...(hp.buttonColor ? { background: hp.buttonColor } : {}),
          ...(splashBtnPx ? { fontSize: splashBtnPx, padding: `${splashBtnPx}px ${splashBtnPx * 2.67}px` } : {}),
        }}
        disabled={cedulaStatus === 'checking' || splashWaiting}
        onClick={handleSplashStart}
      >
        <span>{cedulaStatus === 'checking' ? 'Buscando...' : (hp.buttonLabel || 'Empezar')}</span>
        {splashWaiting && <span className="sf-splash-btn-spinner" aria-label="Cargando" />}
        {cedulaStatus !== 'checking' && !splashWaiting && (
          <svg className="sf-splash-btn-arrow" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" width={splashBtnPx ? splashBtnPx * 1.07 : 16} height={splashBtnPx ? splashBtnPx * 1.07 : 16}>
            <path d="M4 10h12M12 5l5 5-5 5" />
          </svg>
        )}
      </button>
    )
    welcomeOverlay = (
      <>
      <div
        ref={splashScreenRef}
        className={`sf-splash-screen sf-trans-${transitionId}${splashLeaving ? ' sf-splash-leaving' : ''}${btnBottom && splashStep !== 'service' && !kioskNewSteps ? ' sf-splash-btn-bottom' : ''}${kioskActive ? ' sf-splash-kiosk' : ''}`}
        style={{ ...pageStyle, background: 'transparent', ...(btnBottom ? { '--sf-splash-cta-h': `${68 * splashBtnScale}px` } : {}) } as React.CSSProperties}
      >
        {/* A plain <img> instead of a CSS background, absolutely positioned
            within .sf-splash-screen — same normal-document-flow sizing as
            .sf-page (proven to reach the true screen edges on the real
            device already), instead of position:fixed (which on this
            device/iOS combo does NOT size against the true viewport the
            same way normal flow does — that mismatch, not a height or
            overscroll issue, was the actual cause of the blank strip). */}
        {hp.imageUrl && isVideoUrl(hp.imageUrl) ? (
          <CachedVideo src={hp.imageUrl} autoPlay muted loop playsInline preload="auto" alwaysPlay sync={kioskActive} className="sf-splash-bg-img" />
        ) : hp.imageUrl ? (
          <img src={resizedImg(hp.imageUrl, 1400)} srcSet={imgSrcSet(hp.imageUrl, [800, 1400, 2000, 2400])} sizes="100vw" alt="" className="sf-splash-bg-img" />
        ) : (
          <div className="sf-splash-bg-img" style={{ background: hp.bgColor || '#0F172A' }} />
        )}
        {hp.imageUrl && <div className="sf-splash-bg-tint" />}
        {kioskActive && hp.imageUrl && isVideoUrl(hp.imageUrl) && (
          // Kiosk: an invisible spot in the top-left corner — a tap puts this
          // screen's video right in step with the other kiosks again (it
          // keeps itself in step anyway; this is for the staff, on the spot)
          <button type="button" className={`sf-splash-sync${videoSynced ? ' done' : ''}`} aria-label="Sincronizar video"
            onClick={e => {
              e.stopPropagation()
              resyncVideos().then(() => {
                setVideoSynced(true)
                setTimeout(() => setVideoSynced(false), 1600)
              })
            }}>
            <span>Video sincronizado</span>
          </button>
        )}
        {hp.images && hp.images.length > 0 && (
          <div className="sf-splash-images-layer">
            {hp.images.map(img => (
              <img
                key={img.id} src={img.url} alt=""
                className="sf-splash-photo"
                style={{
                  left: splashOffsetX + img.x * splashScale, top: img.y * splashScale,
                  width: img.width * splashScale, height: img.height * splashScale,
                  transform: img.flipped ? 'scaleX(-1)' : undefined,
                }}
              />
            ))}
          </div>
        )}
        <div className="sf-splash-content">
          {splashLogo && hp.showLogo !== false && (
            <img
              ref={splashLogoRef} src={splashLogo} alt={store.name}
              className={`sf-splash-logo${logoMorphStart ? ' sf-splash-logo-hidden' : ''}`}
              style={hp.elementSizes?.logo ? { width: hp.elementSizes.logo * splashScale, height: hp.elementSizes.logo * splashScale } : undefined}
            />
          )}
          {kioskNewSteps && nsCur ? (
            <div
              className={`sf-splash-newsteps${nsTheme ? ' boxed' : ''}`}
              key={nsCur}
              style={nsBox && nsTheme ? {
                background: nsBox,
                '--sf-splash-input-color': nsTheme.text,
                '--sf-splash-input-bg': nsTheme.text,
                '--sf-ns-text': nsTheme.text,
                '--sf-ns-line': nsTheme.line,
              } as React.CSSProperties : {
                '--sf-splash-input-color': hp.inputTextColor || '#FFFFFF',
                '--sf-splash-input-bg': hp.inputBgColor || '#FFFFFF',
                '--sf-splash-ns-accent': hp.buttonColor || 'var(--sf-accent-color, #7C3AED)',
              } as React.CSSProperties}
            >
              <div className="sf-splash-ns-count">Eres nuevo por aquí · Paso {nsIdx + 1} de {newSteps.length}</div>
              <h1 className="sf-splash-ns-title">{NS_TITLES[nsCur]}</h1>
              <div className="sf-splash-ns-bar" aria-hidden="true">
                {newSteps.map((st, i) => <span key={st} className={i <= nsIdx ? 'on' : ''} />)}
              </div>
              {nsCur === 'name' && (
                <input
                  className="sf-splash-cedula sf-splash-ns-input" type="text" autoFocus autoComplete="name"
                  placeholder="Tu nombre y apellido"
                  value={customerName} onChange={e => { setSplashError(''); setCustomerName(e.target.value) }}
                  onKeyDown={e => { if (e.key === 'Enter') nsNext() }}
                />
              )}
              {nsCur === 'phone' && (
                <>
                  <div className="sf-splash-cedula sf-splash-ns-input sf-splash-ns-phone" aria-live="polite">
                    {customerPhone || <span className="sf-splash-ns-ph">Tu teléfono</span>}
                  </div>
                  <div className="sf-splash-keypad sf-splash-keypad-in">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                      <button key={d} type="button" className="sf-splash-keypad-btn" {...keyPress(() => { setSplashError(''); setCustomerPhone(p => (p + d).slice(0, 15)) })}>{d}</button>
                    ))}
                    <div className="sf-splash-keypad-spacer" />
                    <button type="button" className="sf-splash-keypad-btn" {...keyPress(() => { setSplashError(''); setCustomerPhone(p => (p + '0').slice(0, 15)) })}>0</button>
                    <button type="button" className="sf-splash-keypad-btn sf-splash-keypad-back" aria-label="Borrar"
                      disabled={!customerPhone} {...keyPress(() => setCustomerPhone(p => p.slice(0, -1)))}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="20" height="20">
                        <path d="M21 4H8l-7 8 7 8h13a2 2 0 002-2V6a2 2 0 00-2-2z" />
                        <path d="M15 9l-4 6M11 9l4 6" />
                      </svg>
                    </button>
                  </div>
                </>
              )}
              {nsCur === 'address' && (
                <>
                  {locationState !== 'granted' ? (
                    <button type="button" onClick={requestLocation} className="sf-splash-cedula sf-splash-location-btn">
                      {locationState === 'requesting' ? 'Obteniendo ubicacion...' : 'Compartir mi ubicacion'}
                    </button>
                  ) : (
                    <div className="sf-splash-cedula-hint found">Ubicacion compartida</div>
                  )}
                  {locationState !== 'granted' && locationMessage() && (
                    <div className="sf-splash-cedula-hint error">{locationMessage()}</div>
                  )}
                  <input
                    className="sf-splash-cedula sf-splash-ns-input" type="text" placeholder="Tu direccion" style={{ marginTop: 12 }}
                    value={customerAddress} onChange={e => { setSplashError(''); setCustomerAddress(e.target.value) }}
                    onKeyDown={e => { if (e.key === 'Enter') nsNext() }}
                  />
                </>
              )}
              {splashError && <div className="sf-splash-cedula-hint error">{splashError}</div>}
              <div className="sf-splash-ns-nav">
                <button type="button" className="sf-splash-ns-back" onClick={nsBack} disabled={splashWaiting}>Atrás</button>
                <button
                  type="button" className="sf-splash-btn sf-splash-ns-next" onClick={nsNext} disabled={splashWaiting}
                  style={nsTheme ? { background: nsTheme.nextBg, color: nsTheme.nextText } : hp.buttonColor ? { background: hp.buttonColor } : undefined}
                >
                  <span>{nsLast ? (hp.buttonLabel || 'Empezar') : 'Siguiente'}</span>
                  {splashWaiting
                    ? <span className="sf-splash-btn-spinner" aria-label="Cargando" />
                    : <svg className="sf-splash-btn-arrow" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" width="18" height="18"><path d="M4 10h12M12 5l5 5-5 5" /></svg>}
                </button>
              </div>
            </div>
          ) : splashStep === 'service' ? (
            <div
              className="sf-splash-service"
              style={{
                '--sf-splash-input-color': hp.inputTextColor || '#FFFFFF',
                '--sf-splash-input-bg': hp.inputBgColor || '#FFFFFF',
                '--sf-splash-service-on': hp.buttonColor || 'var(--sf-accent-color, #7C3AED)',
              } as React.CSSProperties}
            >
              <h1 className="sf-splash-service-q">¿Para comer aquí o para llevar?</h1>
              <div className="sf-splash-service-row">
                {SERVICE_OPTIONS.map(o => (
                  <button
                    key={o.id} type="button" aria-pressed={serviceType === o.id}
                    className={`sf-splash-service-btn${serviceType === o.id ? ' on' : ''}`}
                    onClick={() => pickServiceAndEnter(o.id)}
                  >
                    {splashWaiting && serviceType === o.id
                      ? <span className="sf-splash-btn-spinner" aria-label="Cargando" />
                      : <ServiceIcon id={o.id} size={34} />}
                    <span>{o.label}</span>
                  </button>
                ))}
              </div>
              <button type="button" className="sf-splash-service-back" disabled={splashWaiting} onClick={() => { servicePicked.current = false; setSplashStep('welcome') }}>
                Atrás
              </button>
            </div>
          ) : (<>
          {hp.title && <h1 className="sf-splash-title" style={hp.elementSizes?.title ? { fontSize: hp.elementSizes.title * splashScale } : undefined}>{hp.title}</h1>}
          {hp.subtitle && <p className="sf-splash-sub" style={hp.elementSizes?.subtitle ? { fontSize: hp.elementSizes.subtitle * splashScale } : undefined}>{hp.subtitle}</p>}

          {collectCustomerData && (
            <div
              className={`sf-splash-cedula-wrap sf-splash-shape-${hp.inputShape || 'pill'}`}
              style={{
                '--sf-splash-input-color': hp.inputTextColor || '#FFFFFF',
                '--sf-splash-input-bg': hp.inputBgColor || '#FFFFFF',
                '--sf-splash-input-size': `${hp.elementSizes?.fields || 14}px`,
              } as React.CSSProperties}
            >
              {keypadRevealed && (
                <div className="sf-splash-cedula-field">
                  <input
                    className="sf-splash-cedula"
                    type="text"
                    inputMode="none"
                    readOnly
                    placeholder="Tu cedula de identidad"
                    value={customerCedula}
                  />
                  {cedulaStatus === 'new' && (
                    <button
                      type="button"
                      className="sf-splash-cedula-edit"
                      onClick={() => setCedulaStatus('idle')}
                      aria-label="Editar cedula"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="15" height="15">
                        <path d="M12 20h9" />
                        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
                      </svg>
                    </button>
                  )}
                </div>
              )}
              {!keypadRevealed ? (
                btnBottom ? null : slideBarEl
              ) : cedulaStatus !== 'new' && (
                <div className="sf-splash-keypad sf-splash-keypad-in">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                    <button key={d} type="button" className="sf-splash-keypad-btn" {...keyPress(() => pressCedulaDigit(d))}>{d}</button>
                  ))}
                  <div className="sf-splash-keypad-spacer" />
                  <button type="button" className="sf-splash-keypad-btn" {...keyPress(() => pressCedulaDigit('0'))}>0</button>
                  <button
                    type="button"
                    className="sf-splash-keypad-btn sf-splash-keypad-back"
                    {...keyPress(pressCedulaBackspace)}
                    disabled={!customerCedula}
                    aria-label="Borrar"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="20" height="20">
                      <path d="M21 4H8l-7 8 7 8h13a2 2 0 002-2V6a2 2 0 00-2-2z" />
                      <path d="M15 9l-4 6M11 9l4 6" />
                    </svg>
                  </button>
                </div>
              )}
              {keypadRevealed && cedulaStatus === 'found' && <div className="sf-splash-cedula-hint found">Te reconocimos{customerName ? `, ${customerName.split(' ')[0]}` : ''}</div>}
              {keypadRevealed && cedulaStatus === 'new' && <div className="sf-splash-cedula-hint">Eres nuevo por aqui, completa tus datos</div>}

              {keypadRevealed && cedulaStatus === 'new' && customerFields.name && (
                <input
                  className="sf-splash-cedula" type="text" placeholder="Tu nombre completo"
                  style={{ marginTop: 10 }}
                  value={customerName} onChange={e => setCustomerName(e.target.value)}
                />
              )}
              {keypadRevealed && cedulaStatus === 'new' && customerFields.phone && (
                <input
                  className="sf-splash-cedula" type="tel" placeholder="Tu telefono"
                  style={{ marginTop: 10 }}
                  value={customerPhone} onChange={e => setCustomerPhone(e.target.value)}
                />
              )}
              {keypadRevealed && cedulaStatus === 'new' && askAddressOnSplash && (
                <>
                  {locationState !== 'granted' && (
                    <button
                      type="button"
                      onClick={requestLocation}
                      className="sf-splash-cedula sf-splash-location-btn"
                      style={{ marginTop: 10 }}
                    >
                      <svg viewBox="0 0 20 20" fill="currentColor" width="14" height="14">
                        <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
                      </svg>
                      {locationState === 'requesting' ? 'Obteniendo ubicacion...' : 'Compartir mi ubicacion'}
                    </button>
                  )}
                  {locationState !== 'granted' && locationMessage() && (
                    <div className="sf-splash-cedula-hint error">{locationMessage()}</div>
                  )}
                  {locationState === 'granted' && (
                    <>
                      <div className="sf-splash-cedula-hint found">Ubicacion compartida</div>
                      <input
                        className="sf-splash-cedula" type="text" placeholder="Nombra esta ubicacion (Casa, Trabajo...)"
                        style={{ marginTop: 10 }}
                        value={locationLabel} onChange={e => setLocationLabel(e.target.value)}
                      />
                    </>
                  )}
                  <input
                    className="sf-splash-cedula" type="text" placeholder="Tu direccion"
                    style={{ marginTop: 10 }}
                    value={customerAddress} onChange={e => setCustomerAddress(e.target.value)}
                  />
                </>
              )}
              {splashError && <div className="sf-splash-cedula-hint error">{splashError}</div>}
            </div>
          )}

          {(!collectCustomerData || keypadRevealed) && !btnBottom && startBtnEl}

          {(hp.pills ?? []).filter(p => p.label?.trim() && p.url?.trim()).length > 0 && (
            <div className="sf-splash-pills">
              {(hp.pills ?? []).filter(p => p.label?.trim() && p.url?.trim()).map(pill => (
                <a
                  key={pill.id}
                  href={pill.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sf-splash-pill"
                  style={{ borderColor: pill.color || '#7C3AED' }}
                >
                  {pill.label}
                </a>
              ))}
            </div>
          )}
          </>)}
        </div>
        {btnBottom && splashStep !== 'service' && !kioskNewSteps && (
          <div className="sf-splash-bottom">
            {collectCustomerData && !keypadRevealed ? slideBarEl : startBtnEl}
          </div>
        )}
        {hp.whatsappBtn && store.whatsapp && !kioskActive && (
          <a
            className="sf-splash-wa"
            href={`https://wa.me/${store.whatsapp.replace(/\D/g, '')}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Escribir por WhatsApp"
            onClick={e => e.stopPropagation()}
          >
            {WA_ICON}
          </a>
        )}
        {/* in a kiosk the Lyte mark stays, but must not take anyone out of the store */}
        {kioskActive ? (
        <div className="sf-powered-by" style={{ color: splashPoweredColors.text }}>
          <span>Powered by</span>
          <span className="sf-powered-by-logo" role="img" aria-label="Lyte app" style={{ color: splashPoweredColors.strong }} />
        </div>
        ) : (
        <a className="sf-powered-by" href="https://lyte-app.com" target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ color: splashPoweredColors.text }}>
          <span>Powered by</span>
          <span className="sf-powered-by-logo" role="img" aria-label="Lyte app" style={{ color: splashPoweredColors.strong }} />
        </a>
        )}
      </div>
      </>
    )
  }

  // ── REVEAL (animated name welcome, "reveal" transition only) ──
  if (view === 'reveal') {
    const revealName = customerName.trim().split(' ')[0] || ''
    const revealLetters = revealName.split('').map((char, i) => ({
      char: char === ' ' ? ' ' : char,
      delay: 0.35 + i * 0.045,
    }))
    const revealBaseDelay = 0.35 + revealLetters.length * 0.045
    const rv = hp.reveal ?? {}
    const revealShowSkip = rv.showSkip !== false
    const revealFont = revealFontStack(rv.fontFamily)
    const revealPoweredColors = poweredByColors(isLightColor(rv.bgColor || '#111111'))
    welcomeOverlay = (
      <div
        className="sf-reveal-screen"
        style={{
          '--sf-reveal-bg': rv.bgColor || '#111111',
          '--sf-reveal-name-color': rv.nameColor || '#FAF9F7',
          '--sf-reveal-accent-color': rv.accentColor || '#A8A196',
          ...(revealFont ? { '--sf-reveal-font': revealFont } : {}),
        } as React.CSSProperties}
      >
        <div className="sf-reveal-content">
          <div className="sf-reveal-greeting">{rv.greeting || 'Bienvenido'}</div>
          {revealLetters.length > 0 && (
            <div className="sf-reveal-letters">
              {revealLetters.map((l, i) => (
                <span key={i} className="sf-reveal-letter" style={{ animationDelay: `${l.delay}s` }}>{l.char}</span>
              ))}
            </div>
          )}
          <div className="sf-reveal-line" style={{ animationDelay: `${revealBaseDelay + 0.15}s` }} />
          {rv.logoInsteadOfText && splashLogo ? (
            <img
              src={splashLogo} alt={store.name} className="sf-reveal-logo"
              style={{ animationDelay: `${revealBaseDelay + 0.35}s` }}
            />
          ) : (
            <div className="sf-reveal-sub" style={{ animationDelay: `${revealBaseDelay + 0.35}s` }}>{rv.subtitlePrefix || 'a'} {store.name}</div>
          )}
        </div>
        {revealShowSkip && (
          <button className="sf-reveal-skip" onClick={finishReveal}>{rv.skipLabel || 'Saltar →'}</button>
        )}
        {/* in a kiosk the Lyte mark stays, but must not take anyone out of the store */}
        {kioskActive ? (
        <div className="sf-powered-by" style={{ color: revealPoweredColors.text }}>
          <span>Powered by</span>
          <span className="sf-powered-by-logo" role="img" aria-label="Lyte app" style={{ color: revealPoweredColors.strong }} />
        </div>
        ) : (
        <a className="sf-powered-by" href="https://lyte-app.com" target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ color: revealPoweredColors.text }}>
          <span>Powered by</span>
          <span className="sf-powered-by-logo" role="img" aria-label="Lyte app" style={{ color: revealPoweredColors.strong }} />
        </a>
        )}
      </div>
    )
  }

  // ── CONFIRMED ──
  if (view === 'confirmed') return (
    <>
    {installed && <div className="sf-statusbar-strip" />}
    <div className="sf-confirm-screen">
      {kioskActive && <div className="sf-kiosk-powered sf-kiosk-powered-fixed"><span>Powered by</span><span className="sf-powered-by-logo" role="img" aria-label="Lyte app" /></div>}
      <div className="sf-confirm-card">
        {kioskCash && !kioskActive ? (
          // Online, paying by terminal at the counter: the order isn't
          // confirmed until Caja collects it — then "¡Pago recibido!"
          !kioskCash.paid ? (
            <>
              <div className="sf-confirm-check sf-cash-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ width: 34, height: 34 }}>
                  <rect x="5" y="2.5" width="14" height="19" rx="2.5" /><rect x="8" y="5.5" width="8" height="5" rx="1" /><path d="M8.5 14h1M11.5 14h1M14.5 14h1M8.5 17h1M11.5 17h1M14.5 17h1" />
                </svg>
              </div>
              <h1 className="sf-confirm-title">Acércate a la caja a pagar</h1>
              <p className="sf-confirm-sub">Paga con tarjeta en el punto de venta. Tu pedido se confirma en cuanto la caja registre el pago.</p>
              <div className="sf-cash-total">
                <span>Total a pagar</span>
                {kioskCash.ves
                  ? <><strong>Bs {kioskCash.ves.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong><b>{currencySymbol}{kioskCash.total.toFixed(2)}</b></>
                  : <strong>{currencySymbol}{kioskCash.total.toFixed(2)}</strong>}
                <em>Pedido {kioskCash.number != null ? `#${kioskCash.number}` : orderId}</em>
              </div>
              <div className="sf-cash-waiting"><i /><i /><i /> Esperando el pago</div>
            </>
          ) : (
            <>
              <div className="sf-confirm-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 32, height: 32 }}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg></div>
              <h1 className="sf-confirm-title">¡Pago recibido!</h1>
              <p className="sf-confirm-sub">Tu pedido {kioskCash.number != null ? `#${kioskCash.number}` : orderId} está confirmado.</p>
            </>
          )
        ) : kioskActive && kioskCash ? (
          // Kiosk, paying cash: the customer waits here for the staff (alerted
          // on the Caja screen) — then "¡Pago recibido!"
          !kioskCash.paid ? (
            <>
              <div className="sf-confirm-check sf-cash-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ width: 34, height: 34 }}>
                  {kioskCash.kind === 'pos'
                    ? <><rect x="5" y="2.5" width="14" height="19" rx="2.5" /><rect x="8" y="5.5" width="8" height="5" rx="1" /><path d="M8.5 14h1M11.5 14h1M14.5 14h1M8.5 17h1M11.5 17h1M14.5 17h1" /></>
                    : <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.6" /><path d="M6 9.5v5M18 9.5v5" /></>}
                </svg>
              </div>
              <h1 className="sf-confirm-title">{kioskCash.kind === 'pos' ? 'Paga con punto de venta aquí' : 'Paga en efectivo aquí'}</h1>
              <p className="sf-confirm-sub">
                {kioskCash.kind === 'pos'
                  ? 'Ya avisamos al personal: alguien viene con el punto de venta a cobrarte. Espera aquí, por favor.'
                  : 'Ya avisamos al personal: alguien viene a cobrarte y darte el cambio. Espera aquí, por favor.'}
              </p>
              <div className="sf-cash-total">
                <span>Total a pagar</span>
                {kioskCash.ves
                  ? <><strong>Bs {kioskCash.ves.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong><b>{currencySymbol}{kioskCash.total.toFixed(2)}</b></>
                  : <strong>{currencySymbol}{kioskCash.total.toFixed(2)}</strong>}
                <em>Pedido {kioskCash.number != null ? `#${kioskCash.number}` : orderId}</em>
              </div>
              <div className="sf-cash-waiting"><i /><i /><i /> Esperando al personal</div>
            </>
          ) : (
            <>
              <div className="sf-confirm-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 32, height: 32 }}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg></div>
              <h1 className="sf-confirm-title">¡Pago recibido!</h1>
              <p className="sf-confirm-sub">Gracias. Tu pedido {kioskCash.number != null ? `#${kioskCash.number}` : orderId} ya está en preparación.</p>
            </>
          )
        ) : (
          <>
            <div className="sf-confirm-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 32, height: 32 }}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg></div>
            <h1 className="sf-confirm-title">{t('store.confirmed.title')}</h1>
            <p className="sf-confirm-sub">{t('store.confirmed.sub', { id: orderId })}</p>
          </>
        )}
        {returnCountdown !== null && !waitingPay && (
          <div className="sf-confirm-countdown">Volviendo al inicio en {returnCountdown}s</div>
        )}
        {/* (not while a kiosk customer waits for someone to collect the payment) */}
        {queueBoardEnabled && !(kioskActive && waitingPay) && <QueueQr url={`${window.location.origin}/${store.slug}/estado`} />}
        {showTrackLinks && deliveryTrackId && (
          <a
            href={`/delivery/${deliveryTrackId}`}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center',
              background: '#7C3AED', color: 'white', borderRadius: 12, padding: '13px 20px',
              textDecoration: 'none', fontWeight: 600, fontSize: 14, marginBottom: 12,
            }}
          >
            <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
              <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
            </svg>
            Rastrear mi pedido
          </a>
        )}
        {showTrackLinks && pickupTrackId && (
          <a
            href={`/order/${pickupTrackId}`}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center',
              background: '#7C3AED', color: 'white', borderRadius: 12, padding: '13px 20px',
              textDecoration: 'none', fontWeight: 600, fontSize: 14, marginBottom: 12,
            }}
          >
            <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
              <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
            </svg>
            Rastrear mi pedido
          </a>
        )}
        {kioskActive && !waitingPay && (
          // Kiosk: hand the screen to the next customer right away, without
          // waiting for the countdown — back to the welcome page, clean (not
          // while this customer waits for someone to collect the payment)
          <button type="button" className="sf-confirm-btn sf-confirm-next"
            style={cfg.accentColor ? { background: cfg.accentColor } : undefined}
            onClick={() => resetToHome()}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            Nuevo pedido
          </button>
        )}
        {!kioskActive && (
        <button className="sf-confirm-btn" onClick={() => { setView('catalog'); setCustomerName(''); setCustomerPhone(''); setCustomerNotes(''); setSelectedPayment(''); setPaymentFreeText(''); setDeliveryTrackId(''); setPickupTrackId(''); setLocationState('idle') }}>
          {t('store.confirmed.continue')}
        </button>
        )}
        {!kioskActive && <Link href="/" className="sf-confirm-link">{t('store.confirmed.link')}</Link>}
      </div>
    </div>
    </>
  )

  // Product modal extra price (for footer price display)
  const modalVariablePrice = modalProduct
    ? Object.entries(modalVars).reduce((sum, [label, values]) => {
        const group = modalProduct!.options?.variables?.find(g => g.label === label)
        return sum + values.reduce((s, value) => {
          const choice = group?.choices.map(normalizeChoice).find(c => c.value === value)
          return s + (choice?.price ?? 0)
        }, 0)
      }, 0)
    : 0

  const modalExtraPrice = modalProduct
    ? (modalProduct.options?.additionals ?? []).filter((_, i) => modalAdditionals.has(i)).reduce((s, a) => s + a.price, 0) + modalVariablePrice
    : 0

  // Required (min > 0) variable groups must have enough picks before "Agregar" is allowed
  const modalVariablesOk = !modalProduct || (modalProduct.options?.variables ?? []).every(g => {
    const { min } = groupMinMax(g)
    return min <= 0 || (modalVars[g.label] ?? []).length >= min
  })

  const modalDisplayImage = modalProduct
    ? (modalProduct.options?.colorVariants?.length && modalColor
        ? (modalProduct.options.colorVariants.find(v => v.label === modalColor)?.imageUrl ?? modalProduct.image_url)
        : modalProduct.image_url)
    : null

  // "Paso a paso": ask one variable/color question at a time instead of
  // dumping every option on screen at once. Additionals/notes/confirm are
  // always the final step, shown once every question has been answered
  // (or skipped) — or immediately, for a product with nothing to ask.
  const modalWizardSteps: ({ kind: 'variable'; group: VariableGroup } | { kind: 'color' })[] = modalProduct
    ? [
        ...(modalProduct.options?.variables ?? [])
          .filter(g => g.choices.length > 0)
          .map(group => ({ kind: 'variable' as const, group })),
        ...(((modalProduct.options?.colorVariants?.length ?? 0) > 0 || (modalProduct.options?.colors?.length ?? 0) > 0)
          ? [{ kind: 'color' as const }]
          : []),
      ]
    : []
  const modalWizardActive = cfgModalWizard && modalStep < modalWizardSteps.length
  const modalWizardStep = modalWizardActive ? modalWizardSteps[modalStep] : null
  const wizardVarMinMax = modalWizardStep?.kind === 'variable' ? groupMinMax(modalWizardStep.group) : { min: 0, max: 1 }
  const wizardVarCount = modalWizardStep?.kind === 'variable' ? (modalVars[modalWizardStep.group.label] ?? []).length : 0
  const wizardVarSatisfied = wizardVarCount >= wizardVarMinMax.min


  function advanceModalWizard() {
    setTimeout(() => setModalStep(s => s + 1), 220)
  }

  // ── CHECKOUT ──
  // Kiosk: the checkout goes one step at a time (steps that don't apply,
  // like delivery for someone eating in, are left out)
  const needsDeliveryStep = (multiTypes && serviceType !== 'dine_in')
    || (deliveryType === 'delivery' && cs.showLocationBox !== false)
    || (deliveryType === 'pickup' && serviceType !== 'dine_in' && pickupLocations.length > 0)
    || deliveryType === 'national'
  const coSteps: CoStep[] | null = kioskActive || cs.stepCheckout === true
    ? ['cart', ...(askServiceType ? ['service' as const] : []), ...(needsDeliveryStep ? ['delivery' as const] : []), 'info', 'pay']
    : null
  const coCur: CoStep | null = coSteps ? (coSteps.includes(coStep) ? coStep : coSteps[0]) : null
  const coIdx = coSteps && coCur ? coSteps.indexOf(coCur) : 0
  function coGo(step: CoStep) {
    setError('')
    setCoStep(step)
    // the kiosk checkout scrolls inside its step area, not the page
    document.querySelector('.sf-co-steps')?.scrollTo(0, 0)
  }
  function coNext() {
    if (!coSteps || !coCur) return
    const problem = checkoutProblem(coCur)
    if (problem) { setError(problem); return }
    // the delivery fee depends on the point marked: it is confirmed right when it is set, before anything is paid
    if (coCur === 'delivery' && deliveryType === 'delivery' && cs.showLocationBox !== false && locKey && locConfirmedKey.current !== locKey) {
      setLocMapFailed(false); setLocConfirm(true)
      return
    }
    coGo(coSteps[Math.min(coIdx + 1, coSteps.length - 1)])
  }
  function coBack() {
    if (!coSteps) return
    if (coIdx === 0) { setError(''); setView('catalog'); return }
    coGo(coSteps[coIdx - 1])
  }
  const submitDisabled = submitting || cartItems.length === 0 || zoneProblem !== null

  // Where the delivery map opens: the store's own spot, else the middle of its
  // delivery zones. The customer's own point only when it is a usable one (not
  // one already outside every zone, which would drop them far from the store).
  const mapStart = store.store_lat != null && store.store_lng != null
    ? { lat: Number(store.store_lat), lng: Number(store.store_lng) }
    : deliveryZones.length > 0
      ? {
          lat: deliveryZones.reduce((a, z) => a + Number(z.center_lat), 0) / deliveryZones.length,
          lng: deliveryZones.reduce((a, z) => a + Number(z.center_lng), 0) / deliveryZones.length,
        }
      : { lat: 10.4806, lng: -66.9036 }
  const mapFrom = customerLat !== null && customerLng !== null && !(zoneRule && matchedZone === null)
    ? { lat: customerLat, lng: customerLng }
    : mapStart

  if (view === 'checkout') return (
    <>
    {installed && <div className="sf-statusbar-strip" />}
    <div className={`sf-page sf-tpl-${store.template ?? 'clasico'} sf-fsize-${cfgFontSize} sf-align-${cfgTextAlign} sf-pshape-${cfgPhotoShape} sf-prsize-${cfgPriceSize} sf-imgsize-${cfgPhotoSize} sf-vshape-${cfgVariantShape} sf-vsize-${cfgVariantSize} sf-eshape-${cfgExtraShape}`} style={pageStyle}>
      {responsiveSizeCSS && <style dangerouslySetInnerHTML={{ __html: responsiveSizeCSS }} />}
      {renderCheckoutTransition()}
      {showMapPicker && mapboxToken && (
        <LocationMapPicker
          initialLat={mapFrom.lat}
          initialLng={mapFrom.lng}
          mapboxToken={mapboxToken}
          onConfirm={(lat, lng) => {
            setCustomerLat(lat)
            setCustomerLng(lng)
            setLocationState('granted')
            setShowMapPicker(false)
          }}
          onClose={() => setShowMapPicker(false)}
        />
      )}
      {locConfirm && customerLat !== null && customerLng !== null && (
        <div className="sf-locconf-overlay" role="alertdialog" aria-modal="true" aria-label="Confirma tu ubicación">
          <div className="sf-locconf-card">
            <div className="sf-locconf-title">Confirma tu ubicación</div>
            <div className="sf-locconf-warn">
              <strong>Repartiremos exactamente en el punto que marcaste.</strong> Si no es el correcto, tu pedido puede llegar a otro lugar o demorarse.
            </div>
            {mapboxToken && !locMapFailed && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                className="sf-locconf-map"
                alt="Mapa con el punto de entrega"
                src={`https://api.mapbox.com/styles/v1/mapbox/streets-v12/static/pin-l+ef4444(${customerLng},${customerLat})/${customerLng},${customerLat},16,0/640x360@2x?access_token=${mapboxToken}`}
                onError={() => setLocMapFailed(true)}
              />
            )}
            {customerAddress.trim() && <div className="sf-locconf-addr">{customerAddress.trim()}</div>}
            {deliveryFeeAmt > 0 && (
              <div className="sf-locconf-fee">Envío a este punto{matchedZone ? ` · ${matchedZone.name}` : ''}: <strong>{currencySymbol}{deliveryFeeAmt.toFixed(2)}</strong></div>
            )}
            <div className="sf-locconf-actions">
              <button type="button" className="sf-locconf-yes" onClick={() => { locConfirmedKey.current = locKey; setLocConfirm(false); if (coSteps && coCur !== 'pay') coNext(); else handleSubmit() }}>
                {coSteps && coCur !== 'pay' ? 'Sí, es aquí. Continuar' : 'Sí, es aquí. Enviar pedido'}
              </button>
              <button type="button" className="sf-locconf-change" onClick={() => {
                setLocConfirm(false)
                if (coSteps) coGo('delivery')
                if (mapboxToken) setShowMapPicker(true); else requestLocation()
              }}>
                No, cambiar ubicación
              </button>
            </div>
          </div>
        </div>
      )}
      <nav className={`sf-nav${headerBgDark ? ' sf-topbar-dark' : ''}`} style={cfgHeaderBg ? { background: cfgHeaderBg } : undefined}>
        <div className="sf-nav-inner">
          <button className="sf-nav-back" onClick={() => setView('catalog')}>
            <svg viewBox="0 0 20 20" fill="currentColor" width="18" height="18"><path fillRule="evenodd" d="M17 10a.75.75 0 01-.75.75H5.612l4.158 3.96a.75.75 0 11-1.04 1.08l-5.5-5.25a.75.75 0 010-1.08l5.5-5.25a.75.75 0 111.04 1.08L5.612 9.25H16.25A.75.75 0 0117 10z" clipRule="evenodd" /></svg>
            {t('store.back')}
          </button>
          <span className="sf-nav-checkout-title">{t('store.yourOrder')}</span>
          <span />
        </div>
      </nav>

      <div className={`sf-checkout-wrap${coSteps ? ' sf-co-steps' : ''}${coSteps && !kioskActive ? ' sf-co-phone' : ''}`} data-cur={coCur ?? undefined}>
        {coSteps && coCur && (
          <div className="sf-co-stepper">
            <div className="sf-co-stepper-top">
              <div className="sf-co-stepper-count">Paso {coIdx + 1} de {coSteps.length}</div>
              {store.whatsapp && cs.whatsappFloating && (
                <a className="sf-co-wa" href={`https://wa.me/${store.whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" aria-label="Contactar por WhatsApp">
                  <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16" aria-hidden="true">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                  </svg>
                  ¿Dudas?
                </a>
              )}
            </div>
            <h2 className="sf-co-stepper-title">{CO_STEP_TITLES[coCur]}</h2>
            <div className="sf-co-stepper-bar" aria-hidden="true">
              {coSteps.map((st, i) => <span key={st} className={i <= coIdx ? 'on' : ''} />)}
            </div>
          </div>
        )}
        <div className="sf-co-section" data-co-step="cart">
          <div className="sf-co-section-head">
            <h3 className="sf-co-section-title">{t('store.summary')}</h3>
            <button className="sf-co-clear-btn" onClick={clearCart}>Vaciar</button>
          </div>
          {cartItems.map(item => {
            const cal = cartItemCalories(item)
            return (
            <div key={item.id} className="sf-co-row">
              {item.image_url
                ? (isVideoUrl(item.image_url)
                    ? <video src={item.image_url} autoPlay muted loop playsInline className="sf-co-img" />
                    : <img src={resizedImg(item.image_url, 180)} alt={item.name} className="sf-co-img" />)
                : <div className="sf-co-img sf-co-img-empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ width: 18, height: 18 }}><path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" /></svg></div>
              }
              <div className="sf-co-info">
                <div className="sf-co-name">{item.name}</div>
                {/* Selected options summary */}
                {item.selectedOptions && (
                  <div className="sf-co-opts">
                    {item.selectedOptions.variables && Object.entries(item.selectedOptions.variables).map(([k, v]) => (
                      <span key={k} className="sf-co-opt-tag">{variableValueLabel(v)}</span>
                    ))}
                    {item.selectedOptions.color && <span className="sf-co-opt-tag">{item.selectedOptions.color}</span>}
                    {item.selectedOptions.additionals?.map(a => (
                      <span key={a.name} className="sf-co-opt-tag">+ {a.name}</span>
                    ))}
                    {item.selectedOptions.notes && <span className="sf-co-opt-note">{item.selectedOptions.notes}</span>}
                  </div>
                )}
                <div className="sf-co-price">
                  {(promoFree[item.id] ?? 0) > 0 && <span className="sf-price-was" style={{ marginRight: 6 }}>{currencySymbol}{((item.price + item.extraPrice) * item.quantity).toFixed(2)}</span>}
                  {currencySymbol}{((item.price + item.extraPrice) * (item.quantity - (promoFree[item.id] ?? 0))).toFixed(2)}
                </div>
                {(promoFree[item.id] ?? 0) > 0 && <div className="sf-co-promo-tag">2x1 · {promoFree[item.id]} gratis</div>}
                {itemEditable(item) && <button type="button" className="sf-co-edit" onClick={() => openEditItem(item)}>Editar</button>}
                {cal !== null && <div className="sf-co-cal">{Math.round(cal)} kcal</div>}
              </div>
              <div className="sf-qty">
                <button onClick={() => updateQty(item.id, -1)}>−</button>
                <span>{item.quantity}</span>
                <button onClick={() => updateQty(item.id, +1)}>+</button>
              </div>
            </div>
            )
          })}
          {deliveryType === 'delivery' && cs.deliveryEnabled && (
            <div className="sf-co-total" style={{ fontWeight: 400, fontSize: 13, color: '#64748B', borderTop: 'none', paddingTop: 0 }}>
              <span>Envio{matchedZone ? ` · ${matchedZone.name}` : ''}</span>
              <span>{deliveryFeeAmt > 0 ? `${currencySymbol}${deliveryFeeAmt.toFixed(2)}` : (deliveryZones.length > 0 && customerLat === null ? 'segun zona' : deliveryFeeAmt === 0 && deliveryZones.length > 0 ? 'fuera de zona' : `${currencySymbol}0.00`)}</span>
            </div>
          )}
          <div className="sf-co-total">
            <span>{t('store.total')}</span>
            <span className="sf-co-total-amt">{currencySymbol}{orderTotal.toFixed(2)}</span>
          </div>
          {bcvRate && cs.showBcvInSummary !== false && (
            <div className="sf-co-total" style={{ borderTop: 'none', paddingTop: 0, fontSize: 13, color: '#64748B', fontWeight: 400 }}>
              <span>{cs.rateMode === 'custom' ? 'Total Bs' : 'Total Bs (BCV)'}</span>
              <span>Bs {(orderTotal * bcvRate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
          )}
        </div>

        {/* Suggestions: "¿Te provoca algo más?" (Checkout → Sugerencias) */}
        {(() => {
          const sg = cs.suggestions
          const catIds = new Set(sg?.enabled ? sg.categoryIds ?? [] : [])
          if (!catIds.size || isCheckoutPreview && !cartItems.length) return null
          const hidden = new Set(cfg.hiddenCategoryIds ?? [])
          const list = products.filter(p => {
            const ids = p.category_ids ?? (p.category_id ? [p.category_id] : [])
            return ids.some(id => catIds.has(id) && !hidden.has(id))
          }).slice(0, 12)
          if (!list.length) return null
          return (
            <div className="sf-co-section sf-co-suggest" data-co-step="cart">
              <h3 className="sf-co-section-title">{sg?.title?.trim() || '¿Te provoca algo más?'}</h3>
              <div className="sf-co-suggest-row">
                {list.map(p => {
                  const inCart = getProdQty(p.id)
                  return (
                    <div key={p.id} className="sf-co-suggest-card">
                      <div className="sf-co-suggest-img">
                        {p.image_url && !isVideoUrl(p.image_url)
                          ? <img src={resizedImg(p.image_url, 240)} alt="" />
                          : <span>{p.name.trim().charAt(0).toUpperCase()}</span>}
                        {inCart > 0 && <em>{inCart}</em>}
                      </div>
                      <div className="sf-co-suggest-name">{p.name}</div>
                      <div className="sf-co-suggest-price">{currencySymbol}{Number(p.price).toFixed(2)}</div>
                      <button type="button" className="sf-co-suggest-add" onClick={() => addSuggestion(p)}
                        style={{ background: coAccent }}>
                        {suggestionNeedsChoice(p) ? 'Elegir' : inCart > 0 ? '+ Otro' : '+ Agregar'}
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })()}

        {/* Eat in / take away — the store asks for it on its welcome page */}
        {askServiceType && (
          <div className="sf-co-section" data-co-step="service">
            <h3 className="sf-co-section-title">¿Para comer aquí o para llevar? <span style={{ color: '#EF4444' }}>*</span></h3>
            <div style={{ display: 'flex', gap: 10 }}>
              {SERVICE_OPTIONS.map(o => {
                const on = serviceType === o.id
                return (
                  <button
                    key={o.id} type="button" aria-pressed={on}
                    onClick={() => chooseService(o.id)}
                    style={{
                      flex: 1, padding: '12px 8px', borderRadius: 12, border: 'none', cursor: 'pointer',
                      background: on ? coAccentTint : '#F8FAFC',
                      outline: `2px solid ${on ? coAccent : serviceMissing ? '#EF4444' : '#E2E8F0'}`,
                      color: on ? coAccent : '#94A3B8',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                      transition: 'all 0.15s',
                    }}
                  >
                    <ServiceIcon id={o.id} size={20} />
                    <span style={{ fontSize: 13, fontWeight: on ? 700 : 500, color: on ? coAccent : '#64748B' }}>{o.label}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Delivery type selector */}
        {multiTypes && serviceType !== 'dine_in' && (
          <div className="sf-co-section" data-co-step="delivery">
            <h3 className="sf-co-section-title">Tipo de entrega</h3>
            <div style={{ display: 'flex', gap: 10 }}>
              {dtOn && (
              <button
                type="button"
                onClick={() => setDeliveryType('delivery')}
                style={{
                  flex: 1, padding: '12px 8px', borderRadius: 12, border: 'none', cursor: 'pointer',
                  background: deliveryType === 'delivery' ? coAccentTint : '#F8FAFC',
                  outline: `2px solid ${deliveryType === 'delivery' ? coAccent : '#E2E8F0'}`,
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                  transition: 'all 0.15s',
                }}
              >
                <svg viewBox="0 0 24 24" fill={deliveryType === 'delivery' ? coAccent : '#94A3B8'} width="20" height="20">
                  <path fillRule="evenodd" d="M5 12a3 3 0 100 6 3 3 0 000-6zm0 1.5a1.5 1.5 0 110 3 1.5 1.5 0 010-3zM17 12a3 3 0 100 6 3 3 0 000-6zm0 1.5a1.5 1.5 0 110 3 1.5 1.5 0 010-3z"/>
                  <path d="M8 15l3.5-6h4l1.5-2.5H20V9l-1.5 3H9.5z"/>
                </svg>
                <span style={{ fontSize: 13, fontWeight: deliveryType === 'delivery' ? 700 : 500, color: deliveryType === 'delivery' ? coAccent : '#64748B' }}>Domicilio</span>
              </button>
              )}
              {puOn && (
              <button
                type="button"
                onClick={() => setDeliveryType('pickup')}
                style={{
                  flex: 1, padding: '12px 8px', borderRadius: 12, border: 'none', cursor: 'pointer',
                  background: deliveryType === 'pickup' ? coAccentTint : '#F8FAFC',
                  outline: `2px solid ${deliveryType === 'pickup' ? coAccent : '#E2E8F0'}`,
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                  transition: 'all 0.15s',
                }}
              >
                <svg viewBox="0 0 20 20" fill={deliveryType === 'pickup' ? coAccent : '#94A3B8'} width="20" height="20">
                  <path fillRule="evenodd" d="M4 4a2 2 0 00-2 2v1h16V6a2 2 0 00-2-2H4zm14 4H2v7a2 2 0 002 2h12a2 2 0 002-2V8zm-8 3a1 1 0 011 1v2a1 1 0 01-2 0v-2a1 1 0 011-1z" clipRule="evenodd"/>
                </svg>
                <span style={{ fontSize: 13, fontWeight: deliveryType === 'pickup' ? 700 : 500, color: deliveryType === 'pickup' ? coAccent : '#64748B' }}>Retiro en tienda</span>
              </button>
              )}
              {natOn && (
              <button
                type="button"
                onClick={() => setDeliveryType('national')}
                style={{
                  flex: 1, padding: '12px 8px', borderRadius: 12, border: 'none', cursor: 'pointer',
                  background: deliveryType === 'national' ? coAccentTint : '#F8FAFC',
                  outline: `2px solid ${deliveryType === 'national' ? coAccent : '#E2E8F0'}`,
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                  transition: 'all 0.15s',
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke={deliveryType === 'national' ? coAccent : '#94A3B8'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="20" height="20">
                  <path d="M3 8l9-5 9 5-9 5-9-5z" />
                  <path d="M3 8v8l9 5 9-5V8" />
                  <path d="M12 13v8" />
                </svg>
                <span style={{ fontSize: 13, fontWeight: deliveryType === 'national' ? 700 : 500, color: deliveryType === 'national' ? coAccent : '#64748B' }}>Envio nacional</span>
              </button>
              )}
            </div>
          </div>
        )}

        {/* Ubicacion de entrega — solo para domicilio, y solo si la tienda no la desactivo */}
        {deliveryType === 'delivery' && cs.showLocationBox !== false && (
          <div className="sf-co-section" data-co-step="delivery">
            <h3 className="sf-co-section-title">
              Ubicacion de entrega <span style={{ color: '#EF4444' }}>*</span>
            </h3>

            {/* Saved locations */}
            {savedLocations.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: showLocForm ? 12 : 0 }}>
                {savedLocations.map(loc => (
                  <div key={loc.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedLocId(loc.id)
                        setCustomerAddress(loc.address)
                        setCustomerLat(loc.lat)
                        setCustomerLng(loc.lng)
                        setShowNewLoc(false)
                        setLocationState('idle')
                        setShowSavePrompt(false)
                      }}
                      style={{
                        flex: 1, display: 'flex', alignItems: 'center', gap: 10,
                        padding: '11px 14px', borderRadius: 12, border: 'none',
                        cursor: 'pointer', textAlign: 'left' as const,
                        background: selectedLocId === loc.id ? coAccentTint : '#F8FAFC',
                        outline: `2px solid ${selectedLocId === loc.id ? coAccent : '#E2E8F0'}`,
                        transition: 'all 0.15s',
                      }}
                    >
                      <svg viewBox="0 0 20 20" fill={selectedLocId === loc.id ? coAccent : '#94A3B8'} width="14" height="14" style={{ flexShrink: 0 }}>
                        <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
                      </svg>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: selectedLocId === loc.id ? coAccent : '#0F172A', lineHeight: 1.2 }}>{loc.label}</div>
                        {loc.address && <div style={{ fontSize: 11, color: '#64748B', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const }}>{loc.address}</div>}
                      </div>
                      {selectedLocId === loc.id && (
                        <svg viewBox="0 0 20 20" fill={coAccent} width="14" height="14" style={{ flexShrink: 0 }}>
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clipRule="evenodd" />
                        </svg>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const locKey = collectCustomerData && customerCedula.trim() ? `cedula-${customerCedula.trim()}` : customerPhone.replace(/\D/g, '')
                        const updated = savedLocations.filter(l => l.id !== loc.id)
                        try { localStorage.setItem(`lyte-locs-${locKey}`, JSON.stringify(updated)) } catch {}
                        setSavedLocations(updated)
                        if (selectedLocId === loc.id) {
                          setSelectedLocId(null)
                          setCustomerAddress('')
                          setCustomerLat(null)
                          setCustomerLng(null)
                          setShowNewLoc(updated.length === 0)
                        }
                      }}
                      style={{ width: 30, height: 30, borderRadius: '50%', border: 'none', background: '#FEE2E2', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                    >
                      <svg viewBox="0 0 20 20" fill="#EF4444" width="12" height="12">
                        <path fillRule="evenodd" d="M8.75 1A2.75 2.75 0 006 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 10.23 1.482l.149-.022.841 10.518A2.75 2.75 0 007.596 19h4.807a2.75 2.75 0 002.742-2.53l.841-10.519.149.023a.75.75 0 00.23-1.482A41.03 41.03 0 0014 4.193V3.75A2.75 2.75 0 0011.25 1h-2.5zM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4zM8.58 7.72a.75.75 0 00-1.5.06l.3 7.5a.75.75 0 101.5-.06l-.3-7.5zm4.34.06a.75.75 0 10-1.5-.06l-.3 7.5a.75.75 0 101.5.06l.3-7.5z" clipRule="evenodd" />
                      </svg>
                    </button>
                  </div>
                ))}

                {!showNewLoc && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedLocId(null)
                      setShowNewLoc(true)
                      setCustomerLat(null)
                      setCustomerLng(null)
                      setCustomerAddress('')
                      setLocationState('idle')
                      setLocationNote('')
                      setShowSavePrompt(false)
                      setNewLocLabel('')
                    }}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: '2px dashed #D1D5DB', borderRadius: 12, padding: '10px 14px', cursor: 'pointer', fontSize: 13, color: '#64748B', width: '100%' }}
                  >
                    <svg viewBox="0 0 20 20" fill="currentColor" width="14" height="14">
                      <path fillRule="evenodd" d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z" clipRule="evenodd" />
                    </svg>
                    Nueva ubicacion
                  </button>
                )}
              </div>
            )}

            {/* Form: GPS + address input */}
            {showLocForm && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {locationState === 'idle' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {locationMessage() && (
                      <div role="status" style={{ background: '#FFF7ED', borderRadius: 10, padding: '10px 14px', fontSize: 13, color: '#92400E' }}>{locationMessage()}</div>
                    )}
                    <button type="button" onClick={requestLocation} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, background: coAccent, color: 'white', border: 'none', borderRadius: 10, padding: '11px 14px', cursor: 'pointer', fontSize: 13, fontWeight: 600, width: '100%' }}>
                      <svg viewBox="0 0 20 20" fill="currentColor" width="15" height="15">
                        <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
                      </svg>
                      Compartir mi ubicacion
                    </button>
                    {mapboxToken && (
                      <button type="button" onClick={() => setShowMapPicker(true)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, background: coAccentTint, color: coAccent, border: `1px solid ${coAccentFaint}`, borderRadius: 10, padding: '10px 14px', cursor: 'pointer', fontSize: 13, fontWeight: 600, width: '100%' }}>
                        <svg viewBox="0 0 20 20" fill="currentColor" width="14" height="14">
                          <path fillRule="evenodd" d="M12 1.586l-4 4v12.828l4-4V1.586zM3.707 3.293A1 1 0 002 4v10a1 1 0 00.293.707L6 18.414V5.586L3.707 3.293zM17.707 5.293L14 1.586v12.828l2.293 2.293A1 1 0 0018 16V6a1 1 0 00-.293-.707z" clipRule="evenodd" />
                        </svg>
                        Marcar en mapa
                      </button>
                    )}
                  </div>
                )}
                {locationState === 'requesting' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '11px 14px', background: '#F8FAFC', borderRadius: 10, fontSize: 13, color: '#64748B' }}>
                    <div style={{ width: 14, height: 14, border: `2px solid ${coAccentFaint}`, borderTopColor: coAccent, borderRadius: '50%', animation: 'spin 0.8s linear infinite', flexShrink: 0 }} />
                    Obteniendo ubicacion...
                  </div>
                )}
                {locationState === 'granted' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#ECFDF5', borderRadius: 10, padding: '10px 14px', fontSize: 13, color: '#065F46', fontWeight: 500 }}>
                    <svg viewBox="0 0 20 20" fill="#10B981" width="14" height="14" style={{ flexShrink: 0 }}>
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clipRule="evenodd" />
                    </svg>
                    <span style={{ flex: 1 }}>Ubicacion seleccionada</span>
                    <button type="button" onClick={() => (mapboxToken ? setShowMapPicker(true) : requestLocation())} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#059669', padding: 0 }}>
                      {mapboxToken ? 'Cambiar' : 'Actualizar'}
                    </button>
                  </div>
                )}
                {locationState === 'granted' && (
                  <div className="sf-locconf-note">Repartiremos exactamente en el punto que marcaste: revísalo bien.</div>
                )}
                {locationState === 'denied' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, background: '#FFF7ED', borderRadius: 10, padding: '10px 14px', fontSize: 13, color: '#92400E' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <svg viewBox="0 0 20 20" fill="#F59E0B" width="14" height="14" style={{ flexShrink: 0 }}>
                        <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                      </svg>
                      <span>{locationMessage()}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" onClick={requestLocation} style={{ background: 'none', border: '1px solid #F59E0B', borderRadius: 8, padding: '6px 12px', fontSize: 12, fontWeight: 600, color: '#92400E', cursor: 'pointer' }}>
                        Reintentar GPS
                      </button>
                      {mapboxToken && (
                        <button type="button" onClick={() => setShowMapPicker(true)} style={{ background: '#92400E', border: 'none', borderRadius: 8, padding: '6px 12px', fontSize: 12, fontWeight: 600, color: 'white', cursor: 'pointer' }}>
                          Marcar en mapa
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="sf-co-field" style={{ marginBottom: 0 }}>
                  <label>Direccion de entrega{locationState === 'granted' ? ' (opcional)' : ''}</label>
                  <input type="text" placeholder="Av. Principal, Edificio X, Apto Y" value={customerAddress} onChange={e => setCustomerAddress(e.target.value)} />
                </div>

                {!showSavePrompt && ((collectCustomerData && customerCedula.trim()) || customerPhone.replace(/\D/g, '')) && (customerLat || customerAddress.trim()) && (
                  <button type="button" onClick={() => setShowSavePrompt(true)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, color: coAccent, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, padding: 0, alignSelf: 'flex-start' }}>
                    <svg viewBox="0 0 20 20" fill="currentColor" width="12" height="12">
                      <path fillRule="evenodd" d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z" clipRule="evenodd" />
                    </svg>
                    Guardar ubicacion
                  </button>
                )}
                {showSavePrompt && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type="text"
                      placeholder="Nombre (Casa, Trabajo...)"
                      value={newLocLabel}
                      onChange={e => setNewLocLabel(e.target.value)}
                      style={{ flex: 1, padding: '9px 12px', borderRadius: 8, border: '1.5px solid #E2E8F0', fontSize: 13, outline: 'none', minWidth: 0 }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const locKey = collectCustomerData && customerCedula.trim() ? `cedula-${customerCedula.trim()}` : customerPhone.replace(/\D/g, '')
                        if (!locKey) return
                        const loc: SavedLocation = {
                          id: crypto.randomUUID(),
                          label: newLocLabel.trim() || customerAddress.trim() || 'Mi ubicacion',
                          address: customerAddress,
                          lat: customerLat,
                          lng: customerLng,
                        }
                        const updated = [...savedLocations, loc]
                        try { localStorage.setItem(`lyte-locs-${locKey}`, JSON.stringify(updated)) } catch {}
                        setSavedLocations(updated)
                        setSelectedLocId(loc.id)
                        setShowNewLoc(false)
                        setShowSavePrompt(false)
                        setNewLocLabel('')
                      }}
                      style={{ background: coAccent, color: 'white', border: 'none', borderRadius: 8, padding: '9px 14px', cursor: 'pointer', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' as const, flexShrink: 0 }}
                    >
                      Guardar
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Zone check: always visible while the store has delivery zones, whichever way the location was set */}
            {zoneRule && (
              matchedZone ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: coAccentTint, borderRadius: 10, padding: '10px 14px', marginTop: 12, fontSize: 13, color: coAccent, fontWeight: 500 }}>
                  <svg viewBox="0 0 20 20" fill={coAccent} width="14" height="14" style={{ flexShrink: 0 }}>
                    <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
                  </svg>
                  <span>Zona: <strong>{matchedZone.name ?? 'Sin nombre'}</strong> · Envio {currencySymbol}{(matchedZone.fee ?? 0).toFixed(2)}</span>
                </div>
              ) : (
                <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8, background: customerLat === null ? '#FFF7ED' : '#FEF2F2', borderRadius: 10, padding: '10px 14px', marginTop: 12, fontSize: 13, color: customerLat === null ? '#92400E' : '#B91C1C', fontWeight: 500 }}>
                  <svg viewBox="0 0 20 20" fill={customerLat === null ? '#F59E0B' : '#EF4444'} width="14" height="14" style={{ flexShrink: 0 }}>
                    <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                  </svg>
                  <span>{customerLat === null
                    ? 'Esta tienda entrega solo en zonas de cobertura. Comparte tu GPS o marca tu ubicación en el mapa para verificarla.'
                    : 'Tu ubicación está fuera de las zonas de entrega. Elige otra ubicación dentro de la cobertura para poder confirmar el pedido.'}</span>
                </div>
              )
            )}
          </div>
        )}

        {/* Tienda de retiro — solo para retiro en tienda, cuando la tienda configuro mas de una ubicacion */}
        {deliveryType === 'pickup' && serviceType !== 'dine_in' && pickupLocations.length > 0 && (
          <div className="sf-co-section" data-co-step="delivery">
            <h3 className="sf-co-section-title">
              Tienda de retiro <span style={{ color: '#EF4444' }}>*</span>
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {pickupLocations.map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPickupLocationId(p.id)}
                  style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2,
                    padding: '11px 14px', borderRadius: 12, border: 'none', cursor: 'pointer', textAlign: 'left' as const,
                    background: selectedPickupLocationId === p.id ? coAccentTint : '#F8FAFC',
                    outline: `2px solid ${selectedPickupLocationId === p.id ? coAccent : '#E2E8F0'}`,
                    transition: 'all 0.15s',
                  }}
                >
                  <span style={{ fontSize: 13, fontWeight: selectedPickupLocationId === p.id ? 700 : 600, color: selectedPickupLocationId === p.id ? coAccent : '#0F172A' }}>{p.name}</span>
                  {p.address && <span style={{ fontSize: 12, color: '#64748B' }}>{p.address}</span>}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Agencia de envio — solo para envio nacional, cuando la tienda configuro alguna */}
        {deliveryType === 'national' && shippingAgencies.length > 0 && (
          <div className="sf-co-section" data-co-step="delivery">
            <h3 className="sf-co-section-title">
              Agencia de envio <span style={{ color: '#EF4444' }}>*</span>
            </h3>
            <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: 10 }}>
              {shippingAgencies.map(a => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelectedAgencyId(a.id)}
                  style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                    width: 100, padding: '14px 8px', borderRadius: 14, border: 'none', cursor: 'pointer',
                    background: selectedAgencyId === a.id ? coAccentTint : '#F8FAFC',
                    outline: `2px solid ${selectedAgencyId === a.id ? coAccent : '#E2E8F0'}`,
                    transition: 'all 0.15s',
                  }}
                >
                  {a.logoUrl
                    ? <div style={{ width: 60, height: 60, borderRadius: 12, background: 'white', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 6 }}>
                        <img src={a.logoUrl} alt={a.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                      </div>
                    : <div style={{ width: 60, height: 60, borderRadius: 12, background: '#E2E8F0', flexShrink: 0 }} />}
                  <span style={{ fontSize: 13, fontWeight: selectedAgencyId === a.id ? 700 : 500, color: selectedAgencyId === a.id ? coAccent : '#64748B', textAlign: 'center' as const, lineHeight: 1.2 }}>{a.name}</span>
                </button>
              ))}
            </div>
            {selectedAgencyId && (
              <div className="sf-co-field" style={{ marginTop: 12 }}>
                <label>Direccion de la agencia</label>
                <input type="text" placeholder="Sucursal o direccion de la agencia" value={agencyAddress} onChange={e => setAgencyAddress(e.target.value)} />
              </div>
            )}
          </div>
        )}

        {/* Datos del envio — solo para envio nacional */}
        {deliveryType === 'national' && (
          <div className="sf-co-section" data-co-step="delivery">
            <h3 className="sf-co-section-title">
              Datos del envio <span style={{ color: '#EF4444' }}>*</span>
            </h3>
            <div className="sf-co-field">
              <label>Nombre y apellido</label>
              <input type="text" placeholder="Nombre y apellido de quien recibe" value={shippingName} onChange={e => setShippingName(e.target.value)} />
            </div>
            <div className="sf-co-field">
              <label>Cedula</label>
              <input type="text" placeholder="V-12345678" value={shippingCedula} onChange={e => setShippingCedula(e.target.value)} />
            </div>
            <div className="sf-co-field">
              <label>Numero de telefono</label>
              <input type="tel" placeholder="0414-1234567" value={shippingPhone} onChange={e => setShippingPhone(e.target.value)} />
            </div>
            <div className="sf-co-field">
              <label>Ciudad</label>
              <input type="text" placeholder="Ciudad" value={customerCity} onChange={e => setCustomerCity(e.target.value)} />
            </div>
            <div className="sf-co-field">
              <label>Estado</label>
              <input type="text" placeholder="Estado" value={customerState} onChange={e => setCustomerState(e.target.value)} />
            </div>
          </div>
        )}

        <div className="sf-co-section" data-co-step="info">
          <h3 className="sf-co-section-title">{t('store.yourInfo')}</h3>
          <div className="sf-co-field">
            <label>{t('store.fullName')}</label>
            <input type="text" placeholder={t('store.namePlaceholder')} value={customerName} onChange={e => setCustomerName(e.target.value)} />
          </div>
          <div className="sf-co-field">
            <label>{t('store.phone')}</label>
            <input type="tel" placeholder={t('store.phonePlaceholder')} value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} />
          </div>
          <div className="sf-co-field">
            <label>{t('store.notes')} <span className="sf-optional">{t('store.optional')}</span></label>
            <textarea rows={2} value={customerNotes} onChange={e => setCustomerNotes(e.target.value)} />
          </div>
        </div>

        <div className="sf-co-section" data-co-step="pay">
          <h3 className="sf-co-section-title">{t('store.paymentMethod')}{requirePaymentMethod && <span className="sf-required"> *</span>}</h3>
          {coSteps && (
            // one step at a time: by the time of paying, the location is set, so this is the whole amount
            <div className="sf-co-paysum">
              <div><span>Productos</span><span>{currencySymbol}{cartGross.toFixed(2)}</span></div>
              {promoDiscount > 0 && <div><span>Promoción 2x1</span><span>−{currencySymbol}{promoDiscount.toFixed(2)}</span></div>}
              {deliveryFeeAmt > 0 && <div><span>Envío{matchedZone ? ` · ${matchedZone.name}` : ''}</span><span>{currencySymbol}{deliveryFeeAmt.toFixed(2)}</span></div>}
              <div className="total"><span>Total a pagar</span><span>{currencySymbol}{orderTotal.toFixed(2)}</span></div>
              {vesAmount && <div className="bs"><span>Total en Bs</span><span>Bs {vesAmount.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>}
            </div>
          )}
          {enabledMethods.length > 0 ? (
            <div className="sf-payment-list">
              {enabledMethods.map(m => {
                const isSelected = selectedPayment === m.type
                const isVES      = VES_METHODS.has(m.type)
                return (
                  <div key={m.type} className={`sf-payment-opt${isSelected ? ' selected' : ''}`} onClick={() => setSelectedPayment(m.type)}>
                    <div className="sf-payment-opt-top">
                      <div className={`sf-payment-radio${isSelected ? ' on' : ''}`} />
                      <span className="sf-payment-label">{m.label}</span>
                    </div>
                    {/* (kiosk: the store's instructions for paying cash / by terminal
                        are written for online orders — "send us a photo of the
                        bills" — so they're left out where the staff collects) */}
                    {isSelected && m.type === 'debito_inmediato' && (
                      <div className="sf-staff-pay-note">
                        Al confirmar, eliges tu banco, pones tu cédula y te llega un código por SMS para pagar aquí mismo. Sin comprobante.
                      </div>
                    )}
                    {isSelected && !staffPayKind(m.type, m.label) && m.type !== 'debito_inmediato' && Object.keys(m.details ?? {}).length > 0 && (
                      <div className="sf-payment-info">
                        {Object.entries(m.details).filter(([k]) => k !== 'qr').map(([k, v]) => (
                          <div key={k} className="sf-payment-detail-row"><span>{k}</span><strong>{v as string}</strong></div>
                        ))}
                        {m.type === 'pago_movil' && m.details.qr && (
                          <div className="sf-payment-qr" onClick={e => e.stopPropagation()}>
                            <img src={m.details.qr} alt="QR de Pago Móvil" />
                            <span>{kioskActive ? 'Escanéalo con tu teléfono para pagar.' : 'Mantén pulsado el QR para guardarlo y ábrelo desde tu banco.'}</span>
                          </div>
                        )}
                      </div>
                    )}
                    {isSelected && staffPayKind(m.type, m.label) && (
                      // nothing to upload: the staff charges it in person
                      <div className="sf-staff-pay-note">
                        {staffPayKind(m.type, m.label) === 'cash'
                          ? 'Al terminar, alguien viene a cobrarte aquí y te da el cambio.'
                          : kioskActive
                            ? 'Al terminar, alguien viene con el punto de venta a cobrarte aquí.'
                            : deliveryType === 'delivery'
                              ? 'Pagas con tarjeta en el punto de venta cuando recibas tu pedido.'
                              : 'Pagas con tarjeta en el punto de venta cuando retires tu pedido.'}
                      </div>
                    )}
                    {isSelected && requirePaymentProof && !staffPayKind(m.type, m.label) && m.type !== 'debito_inmediato' && (
                      <div className="sf-proof-upload" onClick={e => e.stopPropagation()}>
                        <div className="sf-proof-total">
                          <span>Total a pagar</span>
                          {isVES && vesAmount ? (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                              <strong style={{ fontSize: '1.2em' }}>Bs {vesAmount.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                              <span style={{ fontSize: 12, color: '#6B7280' }}>{currencySymbol}{orderTotal.toFixed(2)}</span>
                            </div>
                          ) : (
                            <div>
                              <strong>{currencySymbol}{orderTotal.toFixed(2)}</strong>
                              {vesAmount && (
                                <span className="sf-proof-total-bs">
                                  {' · '}Bs {vesAmount.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        <label className="sf-proof-label" htmlFor={kioskActive ? undefined : 'sf-proof-input'}>
                          Comprobante de pago<span className="sf-required"> *</span>
                        </label>
                        <input
                          id="sf-proof-input"
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          onChange={e => {
                            const f = e.target.files?.[0]
                            if (!f) return
                            handleProofFile(f)
                          }}
                        />
                        {paymentProofPreview ? (
                          <div className="sf-proof-preview-wrap">
                            <img src={paymentProofPreview} alt="Comprobante" className="sf-proof-preview" />
                            <button
                              type="button"
                              className="sf-proof-remove"
                              onClick={() => { setPaymentProofFile(null); setPaymentProofPreview(null); if (kioskActive) setProofCamOpen(true) }}
                            >
                              {kioskActive ? 'Tomar otra foto' : 'Quitar foto'}
                            </button>
                          </div>
                        ) : (
                          kioskActive ? (
                            <button type="button" className="sf-proof-drop sf-proof-cam" onClick={() => setProofCamOpen(true)}>
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="26" height="26" aria-hidden="true">
                                <path d="M4 8h3l2-3h6l2 3h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" />
                                <circle cx="12" cy="13.5" r="3.5" />
                              </svg>
                              <span>Mostrar el comprobante a la cámara</span>
                            </button>
                          ) : (
                          <label htmlFor="sf-proof-input" className="sf-proof-drop">
                            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" width="22" height="22">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v1.25A1.25 1.25 0 004.25 19h11.5A1.25 1.25 0 0017 17.75V16.5M10 3v10m0 0l-3-3m3 3l3-3" />
                            </svg>
                            <span>Subir foto del pago</span>
                          </label>
                          )
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="sf-co-field">
              <label>{t('store.howPay')}</label>
              <input type="text" placeholder={t('store.howPayPlaceholder')} value={paymentFreeText} onChange={e => setPaymentFreeText(e.target.value)} />
            </div>
          )}

          {paymentFreeText && requirePaymentProof && (
            <div className="sf-proof-upload">
              <div className="sf-proof-total">
                <span>Total a pagar</span>
                <div><strong>{currencySymbol}{orderTotal.toFixed(2)}</strong></div>
              </div>
              <label className="sf-proof-label" htmlFor={kioskActive ? undefined : 'sf-proof-input'}>
                Comprobante de pago<span className="sf-required"> *</span>
              </label>
              <input
                id="sf-proof-input"
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={e => {
                  const f = e.target.files?.[0]
                  if (!f) return
                  handleProofFile(f)
                }}
              />
              {paymentProofPreview ? (
                <div className="sf-proof-preview-wrap">
                  <img src={paymentProofPreview} alt="Comprobante" className="sf-proof-preview" />
                  <button
                    type="button"
                    className="sf-proof-remove"
                    onClick={() => { setPaymentProofFile(null); setPaymentProofPreview(null); if (kioskActive) setProofCamOpen(true) }}
                  >
                    {kioskActive ? 'Tomar otra foto' : 'Quitar foto'}
                  </button>
                </div>
              ) : (
                kioskActive ? (
                  <button type="button" className="sf-proof-drop sf-proof-cam" onClick={() => setProofCamOpen(true)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="26" height="26" aria-hidden="true">
                      <path d="M4 8h3l2-3h6l2 3h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" />
                      <circle cx="12" cy="13.5" r="3.5" />
                    </svg>
                    <span>Mostrar el comprobante a la cámara</span>
                  </button>
                ) : (
                <label htmlFor="sf-proof-input" className="sf-proof-drop">
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" width="22" height="22">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v1.25A1.25 1.25 0 004.25 19h11.5A1.25 1.25 0 0017 17.75V16.5M10 3v10m0 0l-3-3m3 3l3-3" />
                  </svg>
                  <span>Subir foto del pago</span>
                </label>
                )
              )}
            </div>
          )}
        </div>

        {error && <div className="sf-co-error">{error}</div>}
        {!error && zoneProblem && <div className="sf-co-error">{zoneProblem}</div>}
        {coSteps ? (
          <div className="sf-co-stepnav">
            <button type="button" className="sf-co-step-back" onClick={coBack}>
              {coIdx === 0 ? 'Seguir comprando' : 'Atrás'}
            </button>
            {coCur === 'pay' ? (
              <button type="button" className="sf-co-step-next" onClick={handleSubmit} disabled={submitDisabled}>
                {submitting ? t('store.sending') : `${t('store.confirmOrder')} · ${currencySymbol}${orderTotal.toFixed(2)}`}
              </button>
            ) : (
              <button type="button" className="sf-co-step-next" onClick={coNext}>Siguiente</button>
            )}
            <div className="sf-kiosk-powered"><span>Powered by</span><span className="sf-powered-by-logo" role="img" aria-label="Lyte app" /></div>
          </div>
        ) : (
          <button className="sf-submit-btn" onClick={handleSubmit} disabled={submitDisabled}>
            {submitting ? t('store.sending') : `${t('store.confirmOrder')} · ${currencySymbol}${orderTotal.toFixed(2)}`}
          </button>
        )}
      </div>

      <footer className={`sf-footer${pageBgDark ? ' sf-footer-dark' : ''}`}>
        {kioskActive ? (
          <div className="sf-footer-link sf-footer-made">
            <span>{t('store.footerCreatedWith')}</span>
            <span className="sf-footer-logo" role="img" aria-label="Lyte app" />
          </div>
        ) : (
        <Link href="/registro" className="sf-footer-link sf-footer-made">
          <span>{t('store.footerCreatedWith')}</span>
          <span className="sf-footer-logo" role="img" aria-label="Lyte app" />
          <span className="sf-footer-cta">{t('store.footerCreateYours')}</span>
        </Link>
        )}
      </footer>

      {bankDebit && (
        <BankDebit
          orderId={bankDebit.orderId} phone={bankDebit.phone} kiosk={kioskActive}
          onDone={r => bankDebitDone.current?.(r)}
        />
      )}

      {proofCamOpen && (
        <ProofCamera
          // already sized and sharpened for reading: not recompressed (that blurred the text)
          onCapture={f => { setPaymentProofPreview(URL.createObjectURL(f)); setPaymentProofFile(f); setProofCamOpen(false) }}
          onClose={() => setProofCamOpen(false)}
          onFallback={() => { setProofCamOpen(false); document.getElementById('sf-proof-input')?.click() }}
        />
      )}

      {/* Modal inside checkout too */}
      {renderProductModal()}
      {renderPromoPanel()}

      {lightbox && (
        <div className="sf-lightbox" onClick={() => setLightbox(null)}>
          <button className="sf-lightbox-close" onClick={() => setLightbox(null)}>×</button>
          <div
            className="sf-lightbox-viewport"
            onTouchStart={lightbox.images.length > 1 ? e => {
              touchStartX.current = e.touches[0].clientX
              swipedRef.current = false
              lightboxDragStartIdxRef.current = lightbox.idx
              if (lightboxStripRef.current) lightboxStripRef.current.classList.add('dragging')
            } : undefined}
            onTouchMove={lightbox.images.length > 1 ? e => {
              const dx = e.touches[0].clientX - touchStartX.current
              if (Math.abs(dx) > 5) {
                e.stopPropagation()
                const strip = lightboxStripRef.current
                if (strip) {
                  const n = lightbox.images.length
                  const fw = strip.offsetWidth / n
                  const pct = (Math.max(0, Math.min((n - 1) * fw, lightboxDragStartIdxRef.current * fw - dx)) / (n * fw)) * 100
                  strip.style.transform = `translateX(-${pct}%)`
                }
              }
            } : undefined}
            onTouchEnd={lightbox.images.length > 1 ? e => {
              const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current
              if (lightboxStripRef.current) lightboxStripRef.current.classList.remove('dragging')
              if (Math.abs(dx) > 40) {
                swipedRef.current = true
                const next = dx < 0 ? Math.min(lightbox.images.length - 1, lightboxDragStartIdxRef.current + 1) : Math.max(0, lightboxDragStartIdxRef.current - 1)
                setLightbox(lb => lb ? { ...lb, idx: next } : null)
              } else {
                setLightbox(lb => lb ? { ...lb, idx: lightboxDragStartIdxRef.current } : null)
              }
            } : undefined}
            onClick={e => e.stopPropagation()}
          >
            <div className="sf-lightbox-strip" ref={lightboxStripRef} style={{ width: `${lightbox.images.length * 100}%`, transform: `translateX(-${lightbox.idx * (100 / lightbox.images.length)}%)` }}>
              {lightbox.images.map((img, i) => (
                <div key={i} className="sf-lightbox-frame" style={{ width: `${100 / lightbox.images.length}%` }}>
                  {isVideoUrl(img)
                    ? <video src={img} autoPlay muted loop playsInline className="sf-lightbox-img" />
                    : <img src={resizedImg(img, 1200)} srcSet={imgSrcSet(img, [1200, 1800, 2400])} sizes="100vw" alt="" className="sf-lightbox-img" />}
                </div>
              ))}
            </div>
          </div>
          {lightbox.images.length > 1 && (
            <div className="sf-lightbox-dots">
              {lightbox.images.map((_, i) => (
                <div key={i} className={`sf-slide-dot${lightbox.idx === i ? ' on' : ''}`} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Floating WhatsApp button ── */}
      {store.whatsapp && cs.whatsappFloating && !coSteps && (
        <a
          href={`https://wa.me/${store.whatsapp.replace(/\D/g, '')}`}
          target="_blank"
          rel="noopener noreferrer"
          className="sf-wa-float"
          aria-label="Contactar por WhatsApp"
        >
          <svg viewBox="0 0 24 24" fill="white" width="22" height="22">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
          </svg>
          <span className="sf-wa-float-label">&iquest;Tienes alguna duda?</span>
        </a>
      )}
    </div>
    </>
  )

  // ── CATALOG ──
  const tpl = store.template ?? 'clasico'

  // A product can belong to more than one category — category_ids is the
  // full membership set (server-populated, falling back to [category_id]).
  const productCatIds = (p: Product) => p.category_ids ?? (p.category_id ? [p.category_id] : [])

  // Category grouping — a category can be marked "hidden" (only reachable via
  // a direct link from the menu or an image/button block), so it drops out of
  // the normal nav/scroll but keeps its own catGroups-shaped list for those.
  const cfgHiddenCategoryIds = new Set(cfg.hiddenCategoryIds ?? [])
  const catGroups = categories
    .filter(cat => !cfgHiddenCategoryIds.has(cat.id))
    .map(cat => ({ cat, items: products.filter(p => productCatIds(p).includes(cat.id)) }))
    .filter(g => g.items.length > 0)
  const hiddenCatGroups = categories
    .filter(cat => cfgHiddenCategoryIds.has(cat.id))
    .map(cat => ({ cat, items: products.filter(p => productCatIds(p).includes(cat.id)) }))
    .filter(g => g.items.length > 0)
  const uncategorized = products.filter(p => {
    const ids = productCatIds(p)
    return ids.length === 0 || !ids.some(id => categories.find(c => c.id === id))
  })
  const hasCats = catGroups.length > 0
  // The flat (no-categories) layouts below list every product directly
  // instead of going through catGroups, so they need their own exclusion —
  // otherwise a store with just one category, once it's hidden, falls into
  // "no categories" and shows that category's products anyway. A product
  // with several categories only drops out once every one of them is hidden.
  const visibleProducts = products.filter(p => {
    const ids = productCatIds(p)
    return ids.length === 0 || ids.some(id => !cfgHiddenCategoryIds.has(id))
  })
  // Content blocks anchored to a hidden category (e.g. the button meant to
  // link people to it) only render inside the catGroups loop today, which
  // skips hidden categories entirely — so the block meant to advertise the
  // hidden category disappeared along with it. Rendered once, up front in
  // the normal flow, for every template that supports content blocks.
  const hiddenCategoryBlocks = categories.filter(cat => cfgHiddenCategoryIds.has(cat.id))
  const catNavEl = hasCats && tpl !== 'catalogo' && cfg.showCatNav !== false ? (
    <nav className={`sf-cat-nav sf-cat-nav-${cfgCatNavStyle}${cfgStickyCatNav ? '' : ' sf-cat-nav-nosticky'}${cfgCatNavOverBanner ? ' sf-cat-nav-glass' : ''}`}>
      {catGroups.map(({ cat }) => (
        <button
          key={cat.id}
          className={`sf-cat-btn${activeCatId === cat.id ? ' sf-cat-active' : ''}`}
          onClick={() => {
            setModalProduct(null)
            setActiveCatId(cat.id)
            document.getElementById(`cat-${cat.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }}
        >
          {cat.name}
        </button>
      ))}
      {uncategorized.length > 0 && (
        <button
          className={`sf-cat-btn${activeCatId === '__other' ? ' sf-cat-active' : ''}`}
          onClick={() => {
            setModalProduct(null)
            setActiveCatId('__other')
            document.getElementById('cat-other')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }}
        >
          {t('store.ourProducts')}
        </button>
      )}
    </nav>
  ) : null
  const escFeatured = visibleProducts.slice(0, 2)
  const escRest     = visibleProducts.slice(2)
  const vitHero     = visibleProducts.length > 0 ? visibleProducts[0] : null
  const vitRest     = visibleProducts.slice(1)
  // Accent/case-insensitive search where every typed word has to match
  // something — exactly, as the start of a word, inside a word, or within a
  // typo or two ("pescdo" → "pescado") — in the product's name, description
  // or category names. Name hits rank above the rest.
  const searchTerms = normSearch(searchQuery).split(/\s+/).filter(Boolean)
  const catNameById = new Map(categories.map(c => [c.id, c.name]))
  const searchScore = (p: Product) => {
    if (searchTerms.length === 0) return 1
    const nameWords = normSearch(p.name).split(/[^a-z0-9ñ]+/).filter(Boolean)
    const otherWords = normSearch([p.description ?? '', ...productCatIds(p).map(id => catNameById.get(id) ?? '')].join(' ')).split(/[^a-z0-9ñ]+/).filter(Boolean)
    let total = 0
    for (const term of searchTerms) {
      let best = 0
      for (const w of nameWords) best = Math.max(best, searchTermScore(term, w) * 2)
      for (const w of otherWords) best = Math.max(best, searchTermScore(term, w))
      if (best === 0) return 0
      total += best
    }
    return total
  }
  const matchesSearch = (p: Product) => searchScore(p) > 0
  // The catalogo template's own bar and the header search icon (any
  // template) both just write into the same searchQuery state.
  const catFiltered = visibleProducts.filter(matchesSearch)
  const catGroupsFiltered = catGroups.map(({ cat, items }) => ({
    cat,
    items: items.filter(matchesSearch),
  })).filter(g => g.items.length > 0)
  const uncatGroupFiltered = uncategorized.filter(matchesSearch)
  // Header search (every template but catalogo, which has its own always-on
  // bar) looks through every product in the store, including ones that only
  // live in hidden categories, best matches first.
  const headerSearchResults = tpl !== 'catalogo' && headerSearchOpen && searchTerms.length > 0
    ? products.map(p => ({ p, score: searchScore(p) })).filter(r => r.score > 0)
        .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name)).map(r => r.p)
    : []

  function toggleHeaderSearch() {
    if (headerSearchOpen) {
      setHeaderSearchOpen(false)
      setSearchQuery('')
      return
    }
    setModalProduct(null)
    setFocusCategory(null)
    setHeaderSearchOpen(true)
  }

  function renderSearchBar() {
    return (
      <div className="sf-search-wrap">
        <div className="sf-search-bar">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" /></svg>
          <input type="search" placeholder="Buscar productos…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
          {searchQuery && (
            <button type="button" className="sf-search-clear" aria-label="Borrar busqueda" onClick={() => setSearchQuery('')}>
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14"><path strokeLinecap="round" d="M15 5L5 15M5 5l10 10" /></svg>
            </button>
          )}
        </div>
      </div>
    )
  }

  // Full-screen search: the bar sits where the header is, results update
  // with every keystroke, and tapping one opens the product (the modal
  // stacks on top, so closing it lands back on these same results).
  function renderSearchOverlay() {
    const q = searchQuery.trim()
    return (
      // Starts below a screen-anchored top ad bar (fixed, z-index 1000) instead
      // of sliding under it and having the search bar covered.
      <div
        className={`sf-search-overlay${topScreenAdHeight > 0 ? ' sf-search-overlay-below-ad' : ''}`}
        style={{
          ...(topScreenAdHeight > 0 ? { top: `calc(var(--sf-safe-top) + ${topScreenAdHeight}px)` } : {}),
          // A full-page product opened from here shows the store header over
          // this screen, which would otherwise show the search bar through it.
          ...(showHeaderAboveModal ? { visibility: 'hidden' as const } : {}),
        }}
      >
        <div className="sf-search-overlay-top">
          <button type="button" className="sf-search-back" onClick={toggleHeaderSearch} aria-label="Cerrar busqueda">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
          <form className="sf-search-bar" role="search" onSubmit={e => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur() }}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" /></svg>
            <input
              type="search"
              enterKeyHint="search"
              placeholder="Buscar productos…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') toggleHeaderSearch() }}
              autoFocus
            />
            {searchQuery && (
              <button type="button" className="sf-search-clear" aria-label="Borrar busqueda" onClick={() => setSearchQuery('')}>
                <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14"><path strokeLinecap="round" d="M15 5L5 15M5 5l10 10" /></svg>
              </button>
            )}
          </form>
        </div>
        <div className="sf-search-results">
          {!q ? (
            <div className="sf-search-hint">Escribe para buscar entre {products.length} productos</div>
          ) : headerSearchResults.length === 0 ? (
            <div className="sf-search-hint">No encontramos productos para &quot;{q}&quot;</div>
          ) : headerSearchResults.slice(0, 60).map(p => {
            const catName = productCatIds(p).map(id => catNameById.get(id)).find(Boolean)
            return (
              <button key={p.id} type="button" className="sf-search-result" onClick={() => openProductModal(p)}>
                {p.image_url
                  ? (isVideoUrl(p.image_url)
                      ? <video src={p.image_url} muted playsInline className="sf-search-result-img" />
                      : <img src={resizedImg(p.image_url, 180)} alt="" className="sf-search-result-img" loading="lazy" />)
                  : <div className="sf-search-result-img" />}
                <div className="sf-search-result-info">
                  <div className="sf-search-result-name">{p.name}</div>
                  {catName && <div className="sf-search-result-cat">{catName}</div>}
                </div>
                <div className="sf-search-result-price">{currencySymbol}{Number(p.price).toFixed(2)}</div>
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  // Shown instead of the order button while the store is closed
  function renderClosedBar(top = false) {
    return (
      <>
        <div className={`sf-closed-bar${top ? ' sf-closed-bar--top' : ''}`} role="status">
          <strong>Tienda cerrada</strong>
          <span>{closedText}</span>
        </div>
        {closedNotice && (
          <div className="sf-closed-modal" onClick={() => setClosedNotice(false)}>
            <div className="sf-closed-card" onClick={e => e.stopPropagation()}>
              <div className="sf-closed-title">Tienda cerrada</div>
              <p>{closedText}</p>
              <button type="button" onClick={() => setClosedNotice(false)}>Entendido</button>
            </div>
          </div>
        )}
      </>
    )
  }

  function goToCheckout() {
    if (coTransition) return
    if (closedNow) { setClosedNotice(true); return }
    setCoStep('cart')
    setModalProduct(null)
    setMenuOpen(false)
    setCoTransition('in')
    setTimeout(() => {
      setView('checkout')
      window.scrollTo(0, 0)
      setCoTransition('out')
      setTimeout(() => setCoTransition(null), 320)
    }, 800)
  }
  // Switching between the storefront and a category's own page (either
  // way): the same logo loading screen covers the switch and stays until the
  // new page's on-screen photos and videos have loaded, so it appears
  // already in place (capped at 5s).
  function coverWhileLoading(change: () => void, rootSelector: string) {
    setModalProduct(null)
    setMenuOpen(false)
    if (coTransition) { change(); window.scrollTo(0, 0); return }
    setCoTransition('in')
    setTimeout(() => {
      change()
      window.scrollTo(0, 0)
      const started = Date.now()
      const check = () => {
        const root = document.querySelector(rootSelector)
        const ready = !!root && onScreenMediaReady(root, 1.2)
        if ((ready && Date.now() - started > 150) || Date.now() - started > 5000) {
          requestAnimationFrame(() => requestAnimationFrame(() => {
            setCoTransition('out')
            setTimeout(() => setCoTransition(null), 320)
          }))
          return
        }
        setTimeout(check, 100)
      }
      setTimeout(check, 50)
    }, 220)
  }
  function openFocusCategory(cat: { id: string; name: string }) {
    coverWhileLoading(() => setFocusCategory(cat), '.sf-focus-category')
  }
  function closeFocusCategory() {
    coverWhileLoading(() => setFocusCategory(null), '.sf-page')
  }

  function renderCheckoutTransition() {
    if (!coTransition) return null
    return (
      <div className={`sf-co-transition${coTransition === 'out' ? ' out' : ''}${kioskActive ? ' sf-kiosk-loader' : ''}`} aria-hidden="true">
        {store.logo_url
          ? <img src={resizedImg(store.logo_url, 400)} alt="" className={`sf-co-transition-logo sf-nav-logo-${cfgLogoShape}`} />
          : <div className="sf-co-transition-name">{store.name}</div>}
        <div className="sf-co-transition-bar"><span /></div>
        {(() => {
          const c = poweredByColors(isLightColor(cfg.pageBg || '#FAFAF9'))
          return (
            <div className="sf-powered-by" style={{ color: c.text }}>
              <span>Powered by</span>
              <span className="sf-powered-by-logo" role="img" aria-label="Lyte app" style={{ color: c.strong }} />
            </div>
          )
        })()}
      </div>
    )
  }

  const PLACEHOLDER = (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ width: 22, height: 22 }}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
    </svg>
  )

  const renderCard = (product: Product) => {
    const qty        = getProdQty(product.id)
    const variants   = product.options?.colorVariants
    const selIdx     = selectedVariants[product.id] ?? (variants?.length ? 0 : undefined)
    const displayImg = variants?.length
      ? (variants[selIdx ?? 0]?.imageUrl || product.image_url)
      : product.image_url
    // No color variants to swipe between — fall back to swiping the
    // product's own photos (cover + extras) when it has more than one.
    const plainImgs = !variants?.length
      ? ([product.image_url, ...(product.options?.images ?? [])].filter(Boolean) as string[])
      : []
    const swipePlain  = plainImgs.length > 1
    const photoIdx    = selectedCardPhoto[product.id] ?? 0
    const swipeCount  = variants?.length ? variants.length : (swipePlain ? plainImgs.length : 0)
    const swipeStartIdx = variants?.length ? (selIdx ?? 0) : photoIdx
    const commitSwipe = (idx: number) => {
      if (variants?.length) setSelectedVariants(p => ({ ...p, [product.id]: idx }))
      else setSelectedCardPhoto(p => ({ ...p, [product.id]: idx }))
    }
    return (
      <div key={product.id} className="sf-card" onClick={() => openProductModal(product)}>
        <div
          className="sf-card-img-wrap"
          style={{ touchAction: swipeCount > 1 ? 'pan-y' : 'auto' }}
          onTouchStart={swipeCount > 1 ? e => {
            touchStartX.current = e.touches[0].clientX
            swipedRef.current = false
            dragStartIdxRef.current = swipeStartIdx
            const strip = stripRefs.current.get(product.id)
            if (strip) strip.classList.add('dragging')
          } : undefined}
          onTouchMove={swipeCount > 1 ? e => {
            const dx = e.touches[0].clientX - touchStartX.current
            if (Math.abs(dx) > 5) {
              e.stopPropagation()
              const strip = stripRefs.current.get(product.id)
              if (strip) {
                const n = swipeCount
                const fw = strip.offsetWidth / n
                const pct = (Math.max(0, Math.min((n - 1) * fw, dragStartIdxRef.current * fw - dx)) / (n * fw)) * 100
                strip.style.transform = `translateX(-${pct}%)`
              }
            }
          } : undefined}
          onTouchEnd={swipeCount > 1 ? e => {
            const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current
            const strip = stripRefs.current.get(product.id)
            if (strip) strip.classList.remove('dragging')
            if (Math.abs(dx) > 25) {
              swipedRef.current = true
              const next = dx < 0 ? Math.min(swipeCount - 1, dragStartIdxRef.current + 1) : Math.max(0, dragStartIdxRef.current - 1)
              commitSwipe(next)
            } else {
              commitSwipe(dragStartIdxRef.current)
            }
          } : undefined}
          onClick={e => { if (swipedRef.current) { e.stopPropagation(); swipedRef.current = false } }}
        >
          {variants?.length ? (
            <div className="sf-slide-strip"
              ref={el => { if (el) stripRefs.current.set(product.id, el); else stripRefs.current.delete(product.id) }}
              style={{ width: `${variants.length * 100}%`, transform: `translateX(-${(selIdx ?? 0) * (100 / variants.length)}%)` }}>
              {variants.map((v, i) => (
                <div key={i} className="sf-slide-frame" style={{ width: `${100 / variants.length}%` }}>
                  {v.imageUrl
                    ? (isVideoUrl(v.imageUrl)
                        ? <video src={v.imageUrl} autoPlay muted loop playsInline className="sf-card-img" />
                        : <img src={resizedImg(v.imageUrl, CARD_IMG_WIDTH)} alt={product.name} className="sf-card-img" loading="lazy" />)
                    : <div className="sf-card-img-empty">{PLACEHOLDER}</div>}
                </div>
              ))}
            </div>
          ) : swipePlain ? (
            <div className="sf-slide-strip"
              ref={el => { if (el) stripRefs.current.set(product.id, el); else stripRefs.current.delete(product.id) }}
              style={{ width: `${plainImgs.length * 100}%`, transform: `translateX(-${photoIdx * (100 / plainImgs.length)}%)` }}>
              {plainImgs.map((img, i) => (
                <div key={i} className="sf-slide-frame" style={{ width: `${100 / plainImgs.length}%` }}>
                  {isVideoUrl(img)
                    ? <video src={img} autoPlay muted loop playsInline className="sf-card-img" />
                    : <img src={resizedImg(img, CARD_IMG_WIDTH)} alt={product.name} className="sf-card-img" loading="lazy" />}
                </div>
              ))}
            </div>
          ) : displayImg ? (
            isVideoUrl(displayImg)
              ? <video src={displayImg} autoPlay muted loop playsInline className="sf-card-img" />
              : <img src={resizedImg(displayImg, CARD_IMG_WIDTH)} alt={product.name} className="sf-card-img" loading="lazy" />
          ) : (
            <div className="sf-card-img-empty">{PLACEHOLDER}</div>
          )}
          {qty > 0 && <div className="sf-card-badge">{qty}</div>}
          {productSale(product) && <div className="sf-sale-badge" style={productSale(product)!.style}>{productSale(product)!.badge}</div>}
          {product.options?.twoForOne && <div className={`sf-promo-badge${productSale(product) ? ' below' : ''}`}>2x1</div>}
          {swipeCount > 1 && (
            <div className="sf-slide-dots">
              {Array.from({ length: swipeCount }, (_, i) => (
                <div key={i} className={`sf-slide-dot${swipeStartIdx === i ? ' on' : ''}`} />
              ))}
            </div>
          )}
        </div>
        <div className="sf-card-body">
          <div className="sf-card-name">{product.name}</div>
          {product.description && <div className="sf-card-desc">{product.description}</div>}
          {variants?.length ? (
            <div className="sf-card-swatches" onClick={e => e.stopPropagation()}>
              {variants.map((v, i) => (
                <button key={i} className={`sf-color-swatch${(selIdx ?? 0) === i ? ' selected' : ''}`}
                  style={{ background: v.color }} title={v.label}
                  onClick={() => setSelectedVariants(p => ({ ...p, [product.id]: i }))} />
              ))}
            </div>
          ) : null}
          <div className="sf-card-footer">
            <div className="sf-card-price">
              {currencySymbol}{Number(product.price).toFixed(2)}
              {productSale(product) && <span className="sf-price-was">{currencySymbol}{productSale(product)!.was.toFixed(2)}</span>}
              {bsLine(Number(product.price))}
            </div>
          </div>
        </div>
      </div>
    )
  }

  const renderEscRow = (product: Product) => {
    const variants   = product.options?.colorVariants
    const selIdx     = selectedVariants[product.id] ?? (variants?.length ? 0 : undefined)
    const displayImg = variants?.length
      ? (variants[selIdx ?? 0]?.imageUrl || product.image_url)
      : product.image_url
    const plainImgs = !variants?.length
      ? ([product.image_url, ...(product.options?.images ?? [])].filter(Boolean) as string[])
      : []
    const swipePlain  = plainImgs.length > 1
    const photoIdx    = selectedCardPhoto[product.id] ?? 0
    const swipeCount  = variants?.length ? variants.length : (swipePlain ? plainImgs.length : 0)
    const swipeStartIdx = variants?.length ? (selIdx ?? 0) : photoIdx
    const commitSwipe = (idx: number) => {
      if (variants?.length) setSelectedVariants(p => ({ ...p, [product.id]: idx }))
      else setSelectedCardPhoto(p => ({ ...p, [product.id]: idx }))
    }
    return (
      <div key={product.id} className="sf-esc-row" onClick={() => openProductModal(product)}>
        <div
          className="sf-esc-img-wrap"
          onTouchStart={swipeCount > 1 ? e => {
            touchStartX.current = e.touches[0].clientX
            swipedRef.current = false
            dragStartIdxRef.current = swipeStartIdx
            const strip = stripRefs.current.get(product.id)
            if (strip) strip.classList.add('dragging')
          } : undefined}
          onTouchMove={swipeCount > 1 ? e => {
            const dx = e.touches[0].clientX - touchStartX.current
            if (Math.abs(dx) > 5) {
              e.stopPropagation()
              const strip = stripRefs.current.get(product.id)
              if (strip) {
                const n = swipeCount
                const fw = strip.offsetWidth / n
                const pct = (Math.max(0, Math.min((n - 1) * fw, dragStartIdxRef.current * fw - dx)) / (n * fw)) * 100
                strip.style.transform = `translateX(-${pct}%)`
              }
            }
          } : undefined}
          onTouchEnd={swipeCount > 1 ? e => {
            const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current
            const strip = stripRefs.current.get(product.id)
            if (strip) strip.classList.remove('dragging')
            if (Math.abs(dx) > 25) {
              swipedRef.current = true
              const next = dx < 0 ? Math.min(swipeCount - 1, dragStartIdxRef.current + 1) : Math.max(0, dragStartIdxRef.current - 1)
              commitSwipe(next)
            } else {
              commitSwipe(dragStartIdxRef.current)
            }
          } : undefined}
          onClick={e => { if (swipedRef.current) { e.stopPropagation(); swipedRef.current = false } }}
        >
          {variants?.length ? (
            <div className="sf-slide-strip"
              ref={el => { if (el) stripRefs.current.set(product.id, el); else stripRefs.current.delete(product.id) }}
              style={{ width: `${variants.length * 100}%`, transform: `translateX(-${(selIdx ?? 0) * (100 / variants.length)}%)` }}>
              {variants.map((v, i) => (
                <div key={i} className="sf-slide-frame" style={{ width: `${100 / variants.length}%` }}>
                  {v.imageUrl
                    ? (isVideoUrl(v.imageUrl)
                        ? <video src={v.imageUrl} autoPlay muted loop playsInline className="sf-esc-img" />
                        : <img src={resizedImg(v.imageUrl, CARD_IMG_WIDTH)} alt={product.name} className="sf-esc-img" loading="lazy" />)
                    : <div className="sf-esc-img sf-esc-img-empty">{PLACEHOLDER}</div>}
                </div>
              ))}
            </div>
          ) : swipePlain ? (
            <div className="sf-slide-strip"
              ref={el => { if (el) stripRefs.current.set(product.id, el); else stripRefs.current.delete(product.id) }}
              style={{ width: `${plainImgs.length * 100}%`, transform: `translateX(-${photoIdx * (100 / plainImgs.length)}%)` }}>
              {plainImgs.map((img, i) => (
                <div key={i} className="sf-slide-frame" style={{ width: `${100 / plainImgs.length}%` }}>
                  {isVideoUrl(img)
                    ? <video src={img} autoPlay muted loop playsInline className="sf-esc-img" />
                    : <img src={resizedImg(img, CARD_IMG_WIDTH)} alt={product.name} className="sf-esc-img" loading="lazy" />}
                </div>
              ))}
            </div>
          ) : displayImg ? (
            isVideoUrl(displayImg)
              ? <video src={displayImg} autoPlay muted loop playsInline className="sf-esc-img" />
              : <img src={resizedImg(displayImg, CARD_IMG_WIDTH)} alt={product.name} className="sf-esc-img" loading="lazy" />
          ) : (
            <div className="sf-esc-img sf-esc-img-empty">{PLACEHOLDER}</div>
          )}
          {getProdQty(product.id) > 0 && <div className="sf-card-badge">{getProdQty(product.id)}</div>}
          {productSale(product) && <div className="sf-sale-badge" style={productSale(product)!.style}>{productSale(product)!.badge}</div>}
          {product.options?.twoForOne && <div className={`sf-promo-badge${productSale(product) ? ' below' : ''}`}>2x1</div>}
          {swipeCount > 1 && (
            <div className="sf-slide-dots">
              {Array.from({ length: swipeCount }, (_, i) => (
                <div key={i} className={`sf-slide-dot${swipeStartIdx === i ? ' on' : ''}`} />
              ))}
            </div>
          )}
        </div>
        <div className="sf-esc-info">
          <div className="sf-esc-name">{product.name}</div>
          {variants?.length ? (
            <div className="sf-esc-swatches" onClick={e => e.stopPropagation()}>
              {variants.map((v, i) => (
                <button key={i} className={`sf-color-swatch${(selIdx ?? 0) === i ? ' selected' : ''}`}
                  style={{ background: v.color }} title={v.label}
                  onClick={() => setSelectedVariants(p => ({ ...p, [product.id]: i }))} />
              ))}
            </div>
          ) : null}
          <div className="sf-esc-price">
            {currencySymbol}{Number(product.price).toFixed(2)}
            {productSale(product) && <span className="sf-price-was">{currencySymbol}{productSale(product)!.was.toFixed(2)}</span>}
            {bsLine(Number(product.price))}
          </div>
        </div>
      </div>
    )
  }

  const renderCatRow = (product: Product) => {
    const variants   = product.options?.colorVariants
    const selIdx     = selectedVariants[product.id] ?? (variants?.length ? 0 : undefined)
    const displayImg = variants?.length
      ? (variants[selIdx ?? 0]?.imageUrl || product.image_url)
      : product.image_url
    const plainImgs = !variants?.length
      ? ([product.image_url, ...(product.options?.images ?? [])].filter(Boolean) as string[])
      : []
    const swipePlain  = plainImgs.length > 1
    const photoIdx    = selectedCardPhoto[product.id] ?? 0
    const swipeCount  = variants?.length ? variants.length : (swipePlain ? plainImgs.length : 0)
    const swipeStartIdx = variants?.length ? (selIdx ?? 0) : photoIdx
    const commitSwipe = (idx: number) => {
      if (variants?.length) setSelectedVariants(p => ({ ...p, [product.id]: idx }))
      else setSelectedCardPhoto(p => ({ ...p, [product.id]: idx }))
    }
    return (
      <div key={product.id} className="sf-cat-card" onClick={() => openProductModal(product)}>
        <div
          className="sf-cat-img-wrap"
          onTouchStart={swipeCount > 1 ? e => {
            touchStartX.current = e.touches[0].clientX
            swipedRef.current = false
            dragStartIdxRef.current = swipeStartIdx
            const strip = stripRefs.current.get(product.id)
            if (strip) strip.classList.add('dragging')
          } : undefined}
          onTouchMove={swipeCount > 1 ? e => {
            const dx = e.touches[0].clientX - touchStartX.current
            if (Math.abs(dx) > 5) {
              e.stopPropagation()
              const strip = stripRefs.current.get(product.id)
              if (strip) {
                const n = swipeCount
                const fw = strip.offsetWidth / n
                const pct = (Math.max(0, Math.min((n - 1) * fw, dragStartIdxRef.current * fw - dx)) / (n * fw)) * 100
                strip.style.transform = `translateX(-${pct}%)`
              }
            }
          } : undefined}
          onTouchEnd={swipeCount > 1 ? e => {
            const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current
            const strip = stripRefs.current.get(product.id)
            if (strip) strip.classList.remove('dragging')
            if (Math.abs(dx) > 25) {
              swipedRef.current = true
              const next = dx < 0 ? Math.min(swipeCount - 1, dragStartIdxRef.current + 1) : Math.max(0, dragStartIdxRef.current - 1)
              commitSwipe(next)
            } else {
              commitSwipe(dragStartIdxRef.current)
            }
          } : undefined}
          onClick={e => { if (swipedRef.current) { e.stopPropagation(); swipedRef.current = false } }}
        >
          {variants?.length ? (
            <div className="sf-slide-strip"
              ref={el => { if (el) stripRefs.current.set(product.id, el); else stripRefs.current.delete(product.id) }}
              style={{ width: `${variants.length * 100}%`, transform: `translateX(-${(selIdx ?? 0) * (100 / variants.length)}%)` }}>
              {variants.map((v, i) => (
                <div key={i} className="sf-slide-frame" style={{ width: `${100 / variants.length}%` }}>
                  {v.imageUrl
                    ? (isVideoUrl(v.imageUrl)
                        ? <video src={v.imageUrl} autoPlay muted loop playsInline className="sf-cat-img" />
                        : <img src={resizedImg(v.imageUrl, CARD_IMG_WIDTH)} alt={product.name} className="sf-cat-img" loading="lazy" />)
                    : <div className="sf-cat-img sf-cat-img-empty">{PLACEHOLDER}</div>}
                </div>
              ))}
            </div>
          ) : swipePlain ? (
            <div className="sf-slide-strip"
              ref={el => { if (el) stripRefs.current.set(product.id, el); else stripRefs.current.delete(product.id) }}
              style={{ width: `${plainImgs.length * 100}%`, transform: `translateX(-${photoIdx * (100 / plainImgs.length)}%)` }}>
              {plainImgs.map((img, i) => (
                <div key={i} className="sf-slide-frame" style={{ width: `${100 / plainImgs.length}%` }}>
                  {isVideoUrl(img)
                    ? <video src={img} autoPlay muted loop playsInline className="sf-cat-img" />
                    : <img src={resizedImg(img, CARD_IMG_WIDTH)} alt={product.name} className="sf-cat-img" loading="lazy" />}
                </div>
              ))}
            </div>
          ) : displayImg ? (
            isVideoUrl(displayImg)
              ? <video src={displayImg} autoPlay muted loop playsInline className="sf-cat-img" />
              : <img src={resizedImg(displayImg, CARD_IMG_WIDTH)} alt={product.name} className="sf-cat-img" loading="lazy" />
          ) : (
            <div className="sf-cat-img sf-cat-img-empty">{PLACEHOLDER}</div>
          )}
          {getProdQty(product.id) > 0 && <div className="sf-card-badge">{getProdQty(product.id)}</div>}
          {productSale(product) && <div className="sf-sale-badge" style={productSale(product)!.style}>{productSale(product)!.badge}</div>}
          {product.options?.twoForOne && <div className={`sf-promo-badge${productSale(product) ? ' below' : ''}`}>2x1</div>}
          {swipeCount > 1 && (
            <div className="sf-slide-dots">
              {Array.from({ length: swipeCount }, (_, i) => (
                <div key={i} className={`sf-slide-dot${swipeStartIdx === i ? ' on' : ''}`} />
              ))}
            </div>
          )}
        </div>
        <div className="sf-cat-info">
          <div className="sf-cat-name">{product.name}</div>
          {product.description && <div className="sf-cat-desc">{product.description}</div>}
          {variants?.length ? (
            <div className="sf-cat-swatches" onClick={e => e.stopPropagation()}>
              {variants.map((v, i) => (
                <button key={i} className={`sf-color-swatch${(selIdx ?? 0) === i ? ' selected' : ''}`}
                  style={{ background: v.color }} title={v.label}
                  onClick={() => setSelectedVariants(p => ({ ...p, [product.id]: i }))} />
              ))}
            </div>
          ) : null}
        </div>
        <div className="sf-cat-action">
          <div className="sf-cat-price">
            {currencySymbol}{Number(product.price).toFixed(2)}
            {productSale(product) && <span className="sf-price-was">{currencySymbol}{productSale(product)!.was.toFixed(2)}</span>}
            {bsLine(Number(product.price))}
          </div>
        </div>
      </div>
    )
  }

  const pageClass = `sf-page sf-tpl-${tpl} sf-fsize-${cfgFontSize} sf-align-${cfgTextAlign} sf-pshape-${cfgPhotoShape} sf-prsize-${cfgPriceSize} sf-imgsize-${cfgPhotoSize} sf-vshape-${cfgVariantShape} sf-vsize-${cfgVariantSize} sf-eshape-${cfgExtraShape}${catalogEnter ? ` sf-catalog-enter sf-trans-${store.template_config?.homePage?.transition || 'slide'}` : ''}`

  // ── KIOSK ── one category at a time in big tiles, and every category as
  // a big picture button along the bottom (its own image, or a photo of
  // one of its products). The welcome page still comes first.
  if (kioskActive) {
    const kGroupsAll = hasCats
      ? [
          ...catGroups.map(g => ({ key: g.cat.id, name: g.cat.name, items: g.items })),
          ...(uncategorized.length > 0 ? [{ key: '__other', name: t('store.ourProducts'), items: uncategorized }] : []),
        ]
      : [{ key: '__all', name: t('store.ourProducts'), items: visibleProducts }]
    // The diet filter (header): only the diets some product here has, and,
    // when some are picked, only products that are all of them (a product
    // without nutrition facts set up doesn't count as any)
    const DIET_ORDER = ['GF', 'VG', 'V', 'P', 'SA']
    const productDiets = (p: Product) => (p.options?.nutrition?.enabled ? p.options.nutrition.diets ?? [] : [])
    const storeDiets = DIET_ORDER.filter(d => visibleProducts.some(p => productDiets(p).includes(d)))
    const dietOk = (p: Product) => dietFilter.every(d => productDiets(p).includes(d))
    const kGroups = kGroupsAll.map(g => ({ ...g, items: g.items.filter(dietOk) }))
    const dietMatches = visibleProducts.filter(dietOk).length
    const dietNames = dietFilter.map(d => DIET_LABELS[d]).join(' · ')
    const kCur = kGroups.find(g => g.key === kioskCatId) ?? kGroups[0]
    const kImages = kioskCfg?.categoryImages ?? {}
    const kSlide = !!kCur && !!kioskCfg?.slideCategories?.[kCur.key]
    const kTheme = kCur && kioskCfg?.categoryTheme?.categoryId === kCur.key ? kioskCfg.categoryTheme : null
    // Prices in the store's own price color, or else its main color (not
    // the app's default purple, which rarely matches a store's look)
    const kioskStyle = {
      ...pageStyle,
      ...(kTheme?.pageBg ? { background: kTheme.pageBg, '--sf-page-bg': kTheme.pageBg } : {}),
      ...(kTheme?.cardBg ? { '--sf-card-bg': kTheme.cardBg } : {}),
      ...(kTheme?.accentColor ? { '--sf-accent-color': kTheme.accentColor } : {}),
      ...(kTheme?.textColor ? { '--sf-text-color': kTheme.textColor, '--sf-cat-title-color': kTheme.textColor } : {}),
      ...(kTheme?.priceColor ? { '--sf-price-color': kTheme.priceColor } : {}),
      '--sf-kiosk-price': kTheme?.priceColor || cfg.priceColor || 'var(--sf-accent-color, #7C3AED)',
    } as React.CSSProperties
    const kioskDark = kTheme?.pageBg ? isDarkHex(kTheme.pageBg) : pageBgDark
    // only while the themed category is the open one; the other categories show the symbols as uploaded
    const pngTint = kioskCfg?.tintPng && kTheme ? (kTheme.accentColor || cfg.accentColor || '#7C3AED') : ''
    const kioskDockNut = !!modalProduct && modalNutritionEnabled && !!modalNutritionDisplay
    const tileImg = (g: { key: string; items: Product[] }) =>
      kImages[g.key] || g.items.map(p => p.image_url).find(u => u && !isVideoUrl(u)) || null
    // its own picture is a cut-out (told at upload; a .png from before that counts too)
    const tileFloats = (g: { key: string }) => {
      const own = kImages[g.key]
      return !!own && (kioskCfg?.floatingImages?.[g.key] ?? /\.png(\?|#|$)/i.test(own))
    }
    return (
      <>
      {renderLogoMorphOverlay()}
      {welcomeOverlay && <div className="sf-welcome-host">{welcomeOverlay}</div>}
      <div className={`${pageClass} sf-kiosk${kioskDark ? ' sf-kiosk-dark' : ''}`} style={welcomeOverlay ? { ...kioskStyle, opacity: 0 } : kioskStyle}>
        {renderCheckoutTransition()}
        <header className="sf-kiosk-head" style={cfgHeaderBg ? { background: cfgHeaderBg } : undefined}>
          <div className="sf-kiosk-head-side">
            {hp.enabled && (
              <button type="button" className="sf-kiosk-home" onClick={goHome}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="20" height="20" aria-hidden="true">
                  <path d="M3 11l9-8 9 8M5 9.5V20h5v-6h4v6h5V9.5" />
                </svg>
                Inicio
              </button>
            )}
          </div>
          <div className="sf-kiosk-brand">
            {store.logo_url
              ? <img src={resizedImg(store.logo_url, 320)} alt={store.name} className="sf-kiosk-logo" />
              : <span className="sf-kiosk-name">{store.name}</span>}
          </div>
          <div className="sf-kiosk-head-side sf-kiosk-head-actions">
            {storeDiets.length > 0 && (
              // Diet filter: gluten free, vegan, vegetarian, pescatarian
              <button
                type="button"
                className={`sf-kiosk-icon${dietFilter.length ? ' ready' : ''}`}
                onClick={() => setDietPanel(true)}
                aria-label={dietFilter.length ? `Filtro de dieta: ${dietNames}` : 'Filtrar por dieta'}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="24" height="24" aria-hidden="true">
                  <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
                  <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
                </svg>
                {dietFilter.length > 0 && <span className="sf-kiosk-icon-badge">{dietFilter.length}</span>}
              </button>
            )}
            {cfg.enableReorder && (
              <button
                type="button"
                className={`sf-kiosk-icon${lastOrder ? ' ready' : ''}`}
                onClick={handleHeaderReorderClick}
                aria-label="Repetir mi último pedido"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="24" height="24" aria-hidden="true">
                  <path d="M3 12a9 9 0 0 1 15.3-6.4L21 8" />
                  <path d="M21 3v5h-5" />
                  <path d="M21 12a9 9 0 0 1-15.3 6.4L3 16" />
                  <path d="M3 21v-5h5" />
                </svg>
                {headerReorderEmpty && <span className="sf-kiosk-tip">No hay pedidos recientes</span>}
              </button>
            )}
            <button type="button" className="sf-kiosk-icon" onClick={goToCheckout} aria-label={`Ver mi pedido${cartCount ? `, ${cartCount} productos` : ''}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="24" height="24" aria-hidden="true">
                <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z" />
                <path d="M3 6h18" />
                <path d="M16 10a4 4 0 01-8 0" />
              </svg>
              {cartCount > 0 && <span key={cartCount} className="sf-kiosk-icon-badge">{cartCount}</span>}
            </button>
          </div>
        </header>

        {dietPanel && (
          // The diet filter's panel: tap the diets, then see the products
          <div className="sf-diet-overlay" onClick={() => setDietPanel(false)}>
            <div className="sf-diet-panel" role="dialog" aria-label="Filtrar por dieta" onClick={e => e.stopPropagation()}>
              <div className="sf-diet-panel-title">Filtrar por dieta</div>
              <div className="sf-diet-panel-sub">Solo verás los productos que cumplan todo lo que marques.</div>
              <div className="sf-diet-options">
                {storeDiets.map(d => {
                  const on = dietFilter.includes(d)
                  return (
                    <button key={d} type="button" className={`sf-diet-option${on ? ' on' : ''}`} aria-pressed={on}
                      onClick={() => setDietFilter(f => (f.includes(d) ? f.filter(x => x !== d) : [...f, d]))}>
                      <span className={`sf-diet sf-diet-${d}`}>{d}</span>
                      <span className="sf-diet-option-name">{DIET_LABELS[d]}</span>
                      <span className="sf-diet-option-check" aria-hidden="true">
                        {on && <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" width="18" height="18"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>}
                      </span>
                    </button>
                  )
                })}
              </div>
              <div className="sf-diet-panel-actions">
                {dietFilter.length > 0 && (
                  <button type="button" className="sf-diet-clear" onClick={() => setDietFilter([])}>Quitar filtros</button>
                )}
                <button type="button" className="sf-diet-see" onClick={() => setDietPanel(false)}>
                  {dietFilter.length ? `Ver ${dietMatches} producto${dietMatches === 1 ? '' : 's'}` : 'Ver todos los productos'}
                </button>
              </div>
            </div>
          </div>
        )}

        <main className="sf-kiosk-main" ref={kioskMainRef}>
          {kCur ? (
            <>
              <h1 className="sf-kiosk-title">{kCur.name}</h1>
              {products.some(p => p.options?.twoForOne) && (
                <button type="button" className="sf-kiosk-promo" onClick={() => setPromoPanel('browse')}>
                  <span className="sf-promo-pill">2x1</span>
                  <span>Lleva dos y el más barato sale gratis</span>
                  <span className="sf-kiosk-promo-go">Ver productos</span>
                </button>
              )}
              {dietFilter.length > 0 && (
                <button type="button" className="sf-diet-active" onClick={() => setDietFilter([])}>
                  <span>Solo {dietNames}</span>
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" width="16" height="16" aria-hidden="true"><path d="M15 5L5 15M5 5l10 10" /></svg>
                </button>
              )}
              {kCur.items.length === 0 && dietFilter.length > 0 && (
                <div className="sf-diet-none">
                  En {kCur.name} no hay productos {dietNames}.
                  <button type="button" onClick={() => setDietFilter([])}>Quitar filtro</button>
                </div>
              )}
              <div key={kCur.key} className={`sf-kiosk-grid${kSlide ? ' slide' : ''}`}>
                {kCur.items.map(p => {
                  const qty = getProdQty(p.id)
                  const sale = productSale(p)
                  return (
                    <button key={p.id} type="button" className="sf-kiosk-card" onClick={() => openProductModal(p)}>
                      <span className="sf-kiosk-card-img">
                        {p.image_url
                          ? isVideoUrl(p.image_url)
                            ? <video src={p.image_url} muted autoPlay loop playsInline />
                            : <img src={resizedImg(p.image_url, kSlide ? 900 : 600)} srcSet={imgSrcSet(p.image_url, [400, 600, 900])} sizes={kSlide ? '(orientation: landscape) 30vw, 44vw' : '(orientation: landscape) 25vw, 33vw'} alt="" />
                          : <span className="sf-kiosk-ph">{p.name.trim().charAt(0).toUpperCase()}</span>}
                        {qty > 0 && <span className="sf-kiosk-qty">{qty}</span>}
                        {p.options?.twoForOne && <span className="sf-promo-badge">2x1</span>}
                      </span>
                      <span className="sf-kiosk-card-body">
                        <span className="sf-kiosk-card-name">{p.name}</span>
                        {p.description && <span className="sf-kiosk-card-desc">{p.description}</span>}
                        <span className="sf-kiosk-card-price">
                          {currencySymbol}{Number(p.price).toFixed(2)}
                          {sale && <span className="sf-price-was">{currencySymbol}{sale.was.toFixed(2)}</span>}
                          {bsLine(Number(p.price))}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </>
          ) : (
            <div className="sf-kiosk-empty">Aun no hay productos</div>
          )}
        </main>

        {closedNow && renderClosedBar(true)}
        {cartCount > 0 && !closedNow && (
          <button type="button" className="sf-kiosk-cart" onClick={goToCheckout}>
            <span className="sf-kiosk-cart-count">{cartCount}</span>
            <span className="sf-kiosk-cart-label">{t('store.viewOrder')}</span>
            <span>{currencySymbol}{cartTotal.toFixed(2)}</span>
          </button>
        )}

        {/* The bottom of the kiosk: the category bar — while a product with
            nutrition facts is open, the bar slides away and that product's
            nutrition card rises in its place (both share the spot, so its
            height doesn't jump); closing the product brings the bar back */}
        <div className={`sf-kiosk-dock${kioskDockNut ? ' nut-on' : ''}`}>
          {kGroups.length > 1 && (
            <nav className="sf-kiosk-cats" aria-label="Categorias"
              style={{ '--sf-kiosk-cat-scale': Math.min(1.7, Math.max(0.6, (kioskCfg?.catSize ?? 100) / 100)) } as React.CSSProperties}>
              {kGroups.map(g => {
                const img = tileImg(g)
                const floats = !!img && tileFloats(g)
                const on = g.key === kCur?.key
                return (
                  <button
                    key={g.key} type="button" aria-pressed={on}
                    className={`sf-kiosk-cat${on ? ' on' : ''}${dietFilter.length && g.items.length === 0 ? ' dim' : ''}`}
                    onClick={() => {
                      setModalProduct(null) // a product open above closes, the category changes
                      setKioskCatId(g.key)
                      kioskMainRef.current?.scrollTo({ top: 0 })
                    }}
                  >
                    <span className={`sf-kiosk-cat-img${floats ? ' float' : ''}`}>
                      {img
                        // bigger symbols (Modo kiosko → size) get a sharper copy
                        ? floats && pngTint
                          ? (() => {
                              const src = resizedImg(img, (kioskCfg?.catSize ?? 100) > 110 ? 480 : 320)
                              return <span className="sf-kiosk-cat-tint" style={{ background: pngTint, WebkitMaskImage: `url("${src}")`, maskImage: `url("${src}")` }} />
                            })()
                          : <img src={resizedImg(img, (kioskCfg?.catSize ?? 100) > 110 ? 480 : 320)} alt="" />
                        : <span className="sf-kiosk-ph">{g.name.trim().charAt(0).toUpperCase()}</span>}
                    </span>
                    <span className="sf-kiosk-cat-name">{g.name}</span>
                  </button>
                )
              })}
            </nav>
          )}
          {kioskDockNut && <div className="sf-kiosk-dock-nut">{renderNutritionBadge('sf-kiosk-nut-badge')}</div>}
        </div>

        {kioskHomeAsk && (
          <div className="sf-kiosk-ask" role="alertdialog" aria-modal="true" aria-label="Empezar de nuevo" onClick={() => setKioskHomeAsk(false)}>
            <div className="sf-kiosk-ask-card" onClick={e => e.stopPropagation()}>
              <div className="sf-kiosk-ask-title">¿Empezar de nuevo?</div>
              <div className="sf-kiosk-ask-text">Se borrará tu pedido y tus datos.</div>
              <div className="sf-kiosk-ask-actions">
                <button type="button" className="sf-kiosk-ask-keep" onClick={() => setKioskHomeAsk(false)}>Seguir con mi pedido</button>
                <button type="button" className="sf-kiosk-ask-reset" onClick={() => { setKioskHomeAsk(false); setModalProduct(null); resetToHome() }}>Empezar de nuevo</button>
              </div>
            </div>
          </div>
        )}

        {renderProductModal(kTheme)}
        {renderPromoPanel()}
      </div>
      </>
    )
  }

  return (
    <>
    {renderLogoMorphOverlay()}
    {installed && <div className="sf-statusbar-strip" />}
    {welcomeOverlay && <div className="sf-welcome-host">{welcomeOverlay}</div>}
    <div className={pageClass} style={welcomeOverlay ? { ...catalogPageStyle, height: '100vh', overflow: 'hidden', opacity: 0 } : catalogPageStyle}>
      {responsiveSizeCSS && <style dangerouslySetInnerHTML={{ __html: responsiveSizeCSS }} />}
      {renderCheckoutTransition()}
      <div className={`sf-topbar${cfgHeaderOverBanner ? ' sf-topbar-glass' : ''}${cfgHeaderSticky && !cfgHeaderOverBanner ? ' sf-topbar-sticky' : ''}${cfgHeaderSticky && cfgHeaderOverBanner ? ' sf-topbar-pinned' : ''}${showHeaderAboveModal ? ' sf-topbar-above-modal' : ''}${!cfgHeaderOverBanner && (cfgHeaderTransparent ? pageBgDark : headerBgDark) ? ' sf-topbar-dark' : ''}${cfgHeaderTransparent ? ` sf-topbar-clear${headerScrolled ? ' sf-topbar-clear-scrolled' : ''}` : ''}`}
        style={!cfgHeaderOverBanner && cfgHeaderBg && !cfgHeaderTransparent ? { background: cfgHeaderBg } : undefined}>
        <div className="sf-topbar-inner sf-topbar-3col">
          <div className="sf-topbar-slot-left">
            {cfg.showMenuButton && (
              <button className="sf-menu-btn" onClick={() => setMenuOpen(true)} aria-label="Menu">
                <svg viewBox="0 0 20 20" fill="currentColor" width="18" height="18">
                  <path fillRule="evenodd" d="M3 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1z" clipRule="evenodd" />
                </svg>
              </button>
            )}
            {cfg.reorderHeaderButton && cfg.enableReorder && (
              <button className="sf-header-icon-btn" onClick={handleHeaderReorderClick} aria-label="Repetir pedido">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="18" height="18">
                  <path d="M3 12a9 9 0 0 1 15.3-6.4L21 8" />
                  <path d="M21 3v5h-5" />
                  <path d="M21 12a9 9 0 0 1-15.3 6.4L3 16" />
                  <path d="M3 21v-5h5" />
                </svg>
                {showHeaderReorderHint && (
                  <span className="sf-header-reorder-tip">Repetir tu ultimo pedido</span>
                )}
                {headerReorderEmpty && (
                  <span className="sf-header-reorder-tip">No hay pedidos recientes</span>
                )}
              </button>
            )}
            {cfgLogoPosition === 'left' && store.logo_url && (
              <div ref={catalogLogoRef} className={`sf-nav-logo-wrap sf-nav-logo-${cfgLogoShape}${logoMorphStart ? ' sf-nav-logo-hidden' : ''}`} style={{ height: cfgLogoSizePx, cursor: 'pointer' }} onClick={goHome}>
                <img src={resizedImg(store.logo_url, 400)} alt={store.name} className="sf-nav-logo-img" />
              </div>
            )}
            {cfgNamePosition === 'left' && (
              <span className="sf-nav-name">{store.name}</span>
            )}
          </div>
          <div className="sf-topbar-slot-center">
            {cfgLogoPosition === 'center' && store.logo_url && (
              <div ref={catalogLogoRef} className={`sf-nav-logo-wrap sf-nav-logo-${cfgLogoShape}${logoMorphStart ? ' sf-nav-logo-hidden' : ''}`} style={{ height: cfgLogoSizePx, cursor: 'pointer' }} onClick={goHome}>
                <img src={resizedImg(store.logo_url, 400)} alt={store.name} className="sf-nav-logo-img" />
              </div>
            )}
            {cfgNamePosition === 'center' && (
              <span className="sf-nav-name">{store.name}</span>
            )}
          </div>
          <div className="sf-topbar-slot-right">
            {cfgLogoPosition === 'right' && store.logo_url && (
              <div ref={catalogLogoRef} className={`sf-nav-logo-wrap sf-nav-logo-${cfgLogoShape}${logoMorphStart ? ' sf-nav-logo-hidden' : ''}`} style={{ height: cfgLogoSizePx, cursor: 'pointer' }} onClick={goHome}>
                <img src={resizedImg(store.logo_url, 400)} alt={store.name} className="sf-nav-logo-img" />
              </div>
            )}
            {cfgNamePosition === 'right' && (
              <span className="sf-nav-name">{store.name}</span>
            )}
            {store.whatsapp && cfg.showWhatsapp !== false && (
              <a href={`https://wa.me/${store.whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" className="sf-nav-wa">
                {WA_ICON} {t('store.contact')}
              </a>
            )}
            {cfg.showHeaderSearch && (
              <button className="sf-header-icon-btn" onClick={toggleHeaderSearch} aria-label="Buscar">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="19" height="19"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" /></svg>
              </button>
            )}
            {cfg.showHeaderCart && (
              <button className="sf-header-icon-btn" onClick={goToCheckout} aria-label="Carrito">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="19" height="19">
                  <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z" />
                  <path d="M3 6h18" />
                  <path d="M16 10a4 4 0 01-8 0" />
                </svg>
                {cartCount > 0 && <span className="sf-header-icon-badge">{cartCount}</span>}
              </button>
            )}
          </div>
        </div>
      </div>

      {showReorder && lastOrder && (() => {
        const reorderBm = buttonSizeMetrics(cfg.reorderButtonSize)
        const { fontWeight: reorderWeight, strokeWidth: reorderStroke } = textWeightStyle(cfg.reorderFontWeight)
        const reorderPos = cfg.reorderPosition ?? 'right'
        const itemCount = lastOrder.items.reduce((s, i) => s + i.quantity, 0)
        return (
          <div
            className={`sf-reorder-banner sf-reorder-pos-${reorderPos}${cfg.reorderImageUrl ? ' has-img' : ''}`}
            style={{
              '--sf-reorder-scale': (cfg.reorderScale ?? 100) / 100,
              ...(cfg.reorderButtonColor ? { '--sf-accent-color': cfg.reorderButtonColor } : {}),
              ...(cfg.reorderInset !== undefined ? { '--sf-reorder-inset': `${cfg.reorderInset}px` } : {}),
            } as React.CSSProperties}
          >
            {cfg.reorderImageUrl && (
              <img src={resizedImg(cfg.reorderImageUrl, 900)} alt="" className="sf-reorder-img" />
            )}
            <div className="sf-reorder-info">
              <div
                className="sf-reorder-title"
                style={{
                  fontSize: cfg.reorderFontSize ? `${cfg.reorderFontSize}px` : undefined,
                  fontWeight: reorderWeight,
                  color: cfg.reorderColor || undefined,
                  fontFamily: cfg.reorderFont && FONT_MAP[cfg.reorderFont] ? FONT_MAP[cfg.reorderFont] : undefined,
                  WebkitTextStroke: reorderStroke > 0 ? `${reorderStroke}px currentColor` : undefined,
                }}
              >
                {cfg.reorderTitle || '¿Pedimos lo mismo que la ultima vez?'}
              </div>
              <div className="sf-reorder-sub">
                {itemCount} {itemCount === 1 ? 'producto' : 'productos'}
              </div>
            </div>
            <div className="sf-reorder-actions">
              {cfg.reorderButtonStyle === 'slide' ? (
                <div
                  ref={el => { if (el) blockSlideBarRefs.current.set('reorder', el); else blockSlideBarRefs.current.delete('reorder') }}
                  className={`sf-block-slide-bar${blockSliding['reorder'] ? ' sliding' : ''}`}
                  style={{
                    '--sf-slide-progress': blockSlideProgress['reorder'] ?? 0,
                    '--sf-slide-thumb': `${reorderBm.thumb}px`,
                    '--sf-slide-pad': `${reorderBm.pad}px`,
                    height: `${reorderBm.height}px`,
                    flex: 1,
                  } as React.CSSProperties}
                  onPointerDown={e => blockSlidePointerDown('reorder', e)}
                  onPointerMove={e => blockSlidePointerMove('reorder', e)}
                  onPointerUp={() => blockSlidePointerUp('reorder', reorderLast)}
                  onPointerCancel={() => blockSlideCancel('reorder')}
                >
                  <div className="sf-block-slide-fill" />
                  <span className="sf-block-slide-label" style={{ fontSize: `${Math.max(10, reorderBm.fontSize - 2)}px` }}>Repetir pedido</span>
                  <div className="sf-block-slide-thumb">
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width={Math.round(reorderBm.thumb * 0.4)} height={Math.round(reorderBm.thumb * 0.4)}>
                      <path d="M7 4l6 6-6 6" />
                    </svg>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className={`sf-reorder-btn${cfg.reorderButtonStyle === 'outline' ? ' sf-reorder-btn-outline' : ''}`}
                  style={{ fontSize: `${reorderBm.fontSize}px`, padding: `${reorderBm.padV}px ${reorderBm.padH}px` }}
                  onClick={reorderLast}
                >
                  Repetir pedido
                </button>
              )}
              <button type="button" className="sf-reorder-close" onClick={() => setShowReorder(false)} aria-label="Cerrar">
                <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14"><path strokeLinecap="round" d="M15 5L5 15M5 5l10 10"/></svg>
              </button>
            </div>
          </div>
        )
      })()}

      {renderAds()}

      {focusCategory ? (
        <div
          className="sf-focus-category"
          style={cfgHeaderOverBanner ? { paddingTop: `${(headerHeightMeasured ?? cfg.headerHeightPx ?? 56) + 12}px` } : undefined}
        >
          <button className="sf-focus-back" onClick={closeFocusCategory}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><path d="M12 15l-5-5 5-5" /></svg>
            Volver
          </button>
          <h2 className="sf-section-title">{focusCategory.name}</h2>
          {renderContentBlocks(focusCategory.id, 'before')}
          {renderCategoryItems(focusCategory.id, products.filter(p => productCatIds(p).includes(focusCategory.id)), renderCard, children => <div className="sf-grid">{children}</div>)}
          {renderContentBlocks(focusCategory.id)}
        </div>
      ) : (
      <>
      {store.banner_url && tpl !== 'vitrina' && tpl !== 'catalogo' && (
        <div className="sf-banner-wrap">
          <BannerCarousel alt="Banner" slides={(() => {
            // several banner photos/videos (Mi tienda) live in template_config.bannerSlides
            const extra = (cfg as { bannerSlides?: unknown }).bannerSlides
            const list = Array.isArray(extra) ? (extra as unknown[]).filter((u): u is string => typeof u === 'string' && !!u) : []
            return list.length ? list : [store.banner_url!]
          })()} />
        </div>
      )}
      {cfgCatNavOverBanner && catNavEl}
      {cfgCatNavOverBanner && renderCatNavAnchoredBars()}

      {(store.description || (store.instagram && cfg.showInstagram !== false)) && (
        <div className="sf-header">
          <div className="sf-header-inner sf-header-inner-compact">
            <div className="sf-header-info">
              {store.description && <p className="sf-store-desc">{store.description}</p>}
              {store.instagram && cfg.showInstagram !== false && (
                <div className="sf-social">
                  <a href={`https://instagram.com/${store.instagram.replace('@', '')}`} target="_blank" rel="noopener noreferrer" className="sf-social-btn ig">{IG_ICON} Instagram</a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tpl === 'catalogo' && renderSearchBar()}

      {!cfgCatNavOverBanner && catNavEl}
      {!cfgCatNavOverBanner && renderCatNavAnchoredBars()}

      <div className="sf-products-section">
        <div className="sf-section-inner">
          {products.length === 0 ? (
            <div className="sf-empty">
              <div className="sf-empty-icon"></div>
              <div className="sf-empty-title">{t('store.comingSoon')}</div>
              <div className="sf-empty-sub">{t('store.comingSoonSub')}</div>
            </div>
          ) : tpl === 'vitrina' ? (
            hasCats ? (
              <>
                {renderContentBlocks('top')}
                {catGroups.map(({ cat, items }) => (
                  <Fragment key={cat.id}>
                    <div id={`cat-${cat.id}`} className={`sf-cat-section${cfgCategoryShapes[cat.id] ? ` sf-pshape-${cfgCategoryShapes[cat.id]}` : ''}`}>
                      <h2 className="sf-section-title sf-cat-section-title">{cat.name}</h2>
                      {renderContentBlocks(cat.id, 'before')}
                      {renderCategoryItems(cat.id, items, renderCard, children => <div className="sf-grid">{children}</div>)}
                    </div>
                    {renderContentBlocks(cat.id)}
                  </Fragment>
                ))}
                {uncategorized.length > 0 && (
                  <div id="cat-other" className="sf-cat-section">
                    <h2 className="sf-section-title sf-cat-section-title">{t('store.ourProducts')}</h2>
                    <div className="sf-grid">{uncategorized.map(renderCard)}</div>
                  </div>
                )}
                {hiddenCategoryBlocks.map(cat => <Fragment key={`hb-${cat.id}`}>{renderContentBlocks(cat.id)}</Fragment>)}
                {renderContentBlocks('bottom')}
              </>
            ) : (
              <>
                {renderContentBlocks('top')}
                {vitHero && (
                  <div className="sf-vit-hero" onClick={() => openProductModal(vitHero)}>
                    <div className="sf-vit-hero-img-wrap">
                      {vitHero.image_url
                        ? (isVideoUrl(vitHero.image_url)
                            ? <video src={vitHero.image_url} autoPlay muted loop playsInline className="sf-vit-hero-img" />
                            : <img src={resizedImg(vitHero.image_url, 1100)} srcSet={imgSrcSet(vitHero.image_url, [800, 1100, 1800, 2400])} sizes="100vw" alt={vitHero.name} className="sf-vit-hero-img" />)
                        : <div className="sf-vit-hero-img-empty">{PLACEHOLDER}</div>
                      }
                      {getProdQty(vitHero.id) > 0 && <div className="sf-card-badge sf-vit-badge">{getProdQty(vitHero.id)}</div>}
                      {productSale(vitHero) && <div className="sf-sale-badge" style={productSale(vitHero)!.style}>{productSale(vitHero)!.badge}</div>}
                      {vitHero.options?.twoForOne && <div className={`sf-promo-badge${productSale(vitHero) ? ' below' : ''}`}>2x1</div>}
                    </div>
                    <div className="sf-vit-hero-body">
                      <div className="sf-vit-hero-name">{vitHero.name}</div>
                      {vitHero.description && <div className="sf-vit-hero-desc">{vitHero.description}</div>}
                      <div className="sf-vit-hero-footer">
                        <div className="sf-vit-hero-price">
                          {currencySymbol}{Number(vitHero.price).toFixed(2)}
                          {productSale(vitHero) && <span className="sf-price-was">{currencySymbol}{productSale(vitHero)!.was.toFixed(2)}</span>}
                          {bsLine(Number(vitHero.price))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
                {vitRest.length > 0 && (
                  <><h2 className="sf-section-title sf-vit-more-title">{t('store.ourProducts')}</h2>
                  <div className="sf-grid">{vitRest.map(renderCard)}</div></>
                )}
                {hiddenCategoryBlocks.map(cat => <Fragment key={`hb-${cat.id}`}>{renderContentBlocks(cat.id)}</Fragment>)}
                {renderContentBlocks('bottom')}
              </>
            )
          ) : tpl === 'escaparate' ? (
            hasCats ? (
              <>
                {renderContentBlocks('top')}
                {catGroups.map(({ cat, items }) => (
                  <Fragment key={cat.id}>
                    <div id={`cat-${cat.id}`} className={`sf-cat-section${cfgCategoryShapes[cat.id] ? ` sf-pshape-${cfgCategoryShapes[cat.id]}` : ''}`}>
                      <h2 className="sf-section-title sf-cat-section-title">{cat.name}</h2>
                      {renderContentBlocks(cat.id, 'before')}
                      {renderCategoryItems(cat.id, items, renderEscRow, children => <div className="sf-esc-list">{children}</div>)}
                    </div>
                    {renderContentBlocks(cat.id)}
                  </Fragment>
                ))}
                {uncategorized.length > 0 && (
                  <div id="cat-other" className="sf-cat-section">
                    <h2 className="sf-section-title sf-cat-section-title">{t('store.ourProducts')}</h2>
                    <div className="sf-esc-list">{uncategorized.map(renderEscRow)}</div>
                  </div>
                )}
                {hiddenCategoryBlocks.map(cat => <Fragment key={`hb-${cat.id}`}>{renderContentBlocks(cat.id)}</Fragment>)}
                {renderContentBlocks('bottom')}
              </>
            ) : (
              <>
                {renderContentBlocks('top')}
                {escFeatured.length > 0 && (
                  <div className="sf-esc-featured">{escFeatured.map(renderCard)}</div>
                )}
                {escRest.length > 0 && (
                  <div className="sf-esc-list">{escRest.map(renderEscRow)}</div>
                )}
                {hiddenCategoryBlocks.map(cat => <Fragment key={`hb-${cat.id}`}>{renderContentBlocks(cat.id)}</Fragment>)}
                {renderContentBlocks('bottom')}
              </>
            )
          ) : tpl === 'catalogo' ? (
            hasCats ? (
              catGroupsFiltered.length === 0 && uncatGroupFiltered.length === 0 ? (
                <div className="sf-empty">
                  <div className="sf-empty-title">Sin resultados</div>
                  <div className="sf-empty-sub">Prueba con otro término.</div>
                </div>
              ) : (
                <>
                  {catGroupsFiltered.map(({ cat, items }) => (
                    <div key={cat.id} id={`cat-${cat.id}`} className={`sf-cat-section${cfgCategoryShapes[cat.id] ? ` sf-pshape-${cfgCategoryShapes[cat.id]}` : ''}`}>
                      <h2 className={`sf-section-title sf-cat-section-title${cfgStickyCatNav ? ' sf-cat-section-title-sticky' : ''}`}>{cat.name}</h2>
                      <div className="sf-cat-list">{items.map(renderCatRow)}</div>
                    </div>
                  ))}
                  {uncatGroupFiltered.length > 0 && (
                    <div className="sf-cat-section">
                      <h2 className={`sf-section-title sf-cat-section-title${cfgStickyCatNav ? ' sf-cat-section-title-sticky' : ''}`}>{t('store.ourProducts')}</h2>
                      <div className="sf-cat-list">{uncatGroupFiltered.map(renderCatRow)}</div>
                    </div>
                  )}
                </>
              )
            ) : catFiltered.length === 0 ? (
              <div className="sf-empty">
                <div className="sf-empty-title">Sin resultados</div>
                <div className="sf-empty-sub">Prueba con otro término.</div>
              </div>
            ) : (
              <div className="sf-cat-list">{catFiltered.map(renderCatRow)}</div>
            )
          ) : hasCats ? (
            <>
              {renderContentBlocks('top')}
              {catGroups.map(({ cat, items }) => (
                <Fragment key={cat.id}>
                  <div id={`cat-${cat.id}`} className={`sf-cat-section${cfgCategoryShapes[cat.id] ? ` sf-pshape-${cfgCategoryShapes[cat.id]}` : ''}`}>
                    <h2 className="sf-section-title sf-cat-section-title">{cat.name}</h2>
                    {renderContentBlocks(cat.id, 'before')}
                    {renderProductGrid(items, cat.id)}
                  </div>
                  {renderContentBlocks(cat.id)}
                </Fragment>
              ))}
              {uncategorized.length > 0 && (
                <div id="cat-other" className="sf-cat-section">
                  <h2 className="sf-section-title sf-cat-section-title">{t('store.ourProducts')}</h2>
                  {renderProductGrid(uncategorized, '__other')}
                </div>
              )}
              {hiddenCategoryBlocks.map(cat => <Fragment key={`hb-${cat.id}`}>{renderContentBlocks(cat.id)}</Fragment>)}
              {renderContentBlocks('bottom')}
            </>
          ) : (
            <>
              {renderContentBlocks('top')}
              {visibleProducts.length > 0 && (
                <>
                  <h2 className="sf-section-title">{t('store.ourProducts')}</h2>
                  <div className="sf-grid">{visibleProducts.map(renderCard)}</div>
                </>
              )}
              {hiddenCategoryBlocks.map(cat => <Fragment key={`hb-${cat.id}`}>{renderContentBlocks(cat.id)}</Fragment>)}
              {renderContentBlocks('bottom')}
            </>
          )}
        </div>
      </div>
      </>
      )}

      {tpl !== 'catalogo' && headerSearchOpen && renderSearchOverlay()}

      {closedNow && renderClosedBar()}
      {cartCount > 0 && !closedNow && (
        <button className="sf-cart-bar" onClick={goToCheckout}>
          <span className="sf-cart-badge">{cartCount}</span>
          <span className="sf-cart-label">{t('store.viewOrder')}</span>
          <span className="sf-cart-total">{currencySymbol}{cartTotal.toFixed(2)}</span>
        </button>
      )}

      <footer className={`sf-footer${pageBgDark ? ' sf-footer-dark' : ''}`}>
        {showInstallBtn && (
          <div className="sf-install-wrap">
            <button className="sf-install-btn" onClick={handleInstall}>
              <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16"><path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" /></svg>
              {t('store.installBtn')}
            </button>
            {showIosHint && (
              <div className="sf-ios-hint">
                {t('store.iosHint1')} <strong>Share</strong>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16" style={{ display: 'inline', verticalAlign: 'middle', margin: '0 3px' }}><path d="M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8M16 6l-4-4-4 4M12 2v13" strokeLinecap="round" strokeLinejoin="round"/></svg>
                {t('store.iosHint2')} <strong>{t('store.iosHint3')}</strong>
              </div>
            )}
          </div>
        )}
        {kioskActive ? (
          <div className="sf-footer-link sf-footer-made">
            <span>{t('store.footerCreatedWith')}</span>
            <span className="sf-footer-logo" role="img" aria-label="Lyte app" />
          </div>
        ) : (
        <Link href="/registro" className="sf-footer-link sf-footer-made">
          <span>{t('store.footerCreatedWith')}</span>
          <span className="sf-footer-logo" role="img" aria-label="Lyte app" />
          <span className="sf-footer-cta">{t('store.footerCreateYours')}</span>
        </Link>
        )}
      </footer>

      {renderProductModal()}
      {renderPromoPanel()}

      {lightbox && (
        <div className="sf-lightbox" onClick={() => setLightbox(null)}>
          <button className="sf-lightbox-close" onClick={() => setLightbox(null)}>×</button>
          <div
            className="sf-lightbox-viewport"
            onTouchStart={lightbox.images.length > 1 ? e => {
              touchStartX.current = e.touches[0].clientX
              swipedRef.current = false
              lightboxDragStartIdxRef.current = lightbox.idx
              if (lightboxStripRef.current) lightboxStripRef.current.classList.add('dragging')
            } : undefined}
            onTouchMove={lightbox.images.length > 1 ? e => {
              const dx = e.touches[0].clientX - touchStartX.current
              if (Math.abs(dx) > 5) {
                e.stopPropagation()
                const strip = lightboxStripRef.current
                if (strip) {
                  const n = lightbox.images.length
                  const fw = strip.offsetWidth / n
                  const pct = (Math.max(0, Math.min((n - 1) * fw, lightboxDragStartIdxRef.current * fw - dx)) / (n * fw)) * 100
                  strip.style.transform = `translateX(-${pct}%)`
                }
              }
            } : undefined}
            onTouchEnd={lightbox.images.length > 1 ? e => {
              const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current
              if (lightboxStripRef.current) lightboxStripRef.current.classList.remove('dragging')
              if (Math.abs(dx) > 40) {
                swipedRef.current = true
                const next = dx < 0 ? Math.min(lightbox.images.length - 1, lightboxDragStartIdxRef.current + 1) : Math.max(0, lightboxDragStartIdxRef.current - 1)
                setLightbox(lb => lb ? { ...lb, idx: next } : null)
              } else {
                setLightbox(lb => lb ? { ...lb, idx: lightboxDragStartIdxRef.current } : null)
              }
            } : undefined}
            onClick={e => e.stopPropagation()}
          >
            <div className="sf-lightbox-strip" ref={lightboxStripRef} style={{ width: `${lightbox.images.length * 100}%`, transform: `translateX(-${lightbox.idx * (100 / lightbox.images.length)}%)` }}>
              {lightbox.images.map((img, i) => (
                <div key={i} className="sf-lightbox-frame" style={{ width: `${100 / lightbox.images.length}%` }}>
                  {isVideoUrl(img)
                    ? <video src={img} autoPlay muted loop playsInline className="sf-lightbox-img" />
                    : <img src={resizedImg(img, 1200)} srcSet={imgSrcSet(img, [1200, 1800, 2400])} sizes="100vw" alt="" className="sf-lightbox-img" />}
                </div>
              ))}
            </div>
          </div>
          {lightbox.images.length > 1 && (
            <div className="sf-lightbox-dots">
              {lightbox.images.map((_, i) => (
                <div key={i} className={`sf-slide-dot${lightbox.idx === i ? ' on' : ''}`} />
              ))}
            </div>
          )}
        </div>
      )}
      {/* ── DRAWER MENU ── */}
      {cfg.showMenuButton && (
        <>
          {menuOpen && <div className="sf-drawer-overlay" onClick={() => setMenuOpen(false)} />}
          <div className={`sf-drawer${menuOpen ? ' sf-drawer-open' : ''}`}>
            <div className="sf-drawer-header">
              <div className="sf-drawer-brand" style={{ cursor: 'pointer' }} onClick={goHome}>
                {store.logo_url && (
                <div className={`sf-drawer-logo sf-nav-logo-${cfgLogoShape}`}>
                  <img src={resizedImg(store.logo_url, 120)} alt={store.name} />
                </div>
              )}
              </div>
              <button className="sf-drawer-close" onClick={() => setMenuOpen(false)} aria-label="Cerrar">
                <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
                  <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
              </button>
            </div>

            {(hasCats || hiddenCatGroups.length > 0) && (
              <nav className="sf-drawer-nav">
                {catGroups.map(({ cat }) => (
                  <button
                    key={cat.id}
                    className="sf-drawer-link"
                    onClick={() => {
                      setMenuOpen(false)
                      setModalProduct(null)
                      setActiveCatId(cat.id)
                      setTimeout(() => document.getElementById(`cat-${cat.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
                    }}
                  >
                    {cat.name}
                  </button>
                ))}
                {hiddenCatGroups.map(({ cat }) => (
                  <button
                    key={cat.id}
                    className="sf-drawer-link"
                    onClick={() => {
                      openFocusCategory(cat)
                    }}
                  >
                    {cat.name}
                  </button>
                ))}
              </nav>
            )}

            <div className="sf-drawer-social">
              {store.whatsapp && cfg.showWhatsapp !== false && (
                <a href={`https://wa.me/${store.whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" className="sf-drawer-social-btn wa">
                  {WA_ICON} WhatsApp
                </a>
              )}
              {store.instagram && cfg.showInstagram !== false && (
                <a href={`https://instagram.com/${store.instagram.replace('@', '')}`} target="_blank" rel="noopener noreferrer" className="sf-drawer-social-btn ig">
                  {IG_ICON} Instagram
                </a>
              )}
            </div>
          </div>
        </>
      )}

    </div>
    </>
  )
}
