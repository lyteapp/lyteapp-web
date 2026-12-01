// The driver app's accent color: the store's own by default, or the one the
// driver picks (kept on the phone).
import { isLightColor } from './colorContrast'

export const DEFAULT_ACCENT = '#7C3AED'

/** `#RGB` / `#RRGGBB` (with or without #) → `#RRGGBB`, or null when it isn't a hex color */
export function normalizeHex(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const c = v.trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{3}$/.test(c)) return '#' + c.split('').map(ch => ch + ch).join('').toUpperCase()
  if (/^[0-9a-fA-F]{6}$/.test(c)) return '#' + c.toUpperCase()
  return null
}

/** The store's accent (same order the storefront uses), else LyteApp's purple */
export function storeAccentOf(store: { brand_color?: string | null; template_config?: { accentColor?: string; priceColor?: string } | null } | null | undefined): string {
  const cfg = store?.template_config ?? {}
  return normalizeHex(cfg.accentColor) ?? normalizeHex(cfg.priceColor) ?? normalizeHex(store?.brand_color) ?? DEFAULT_ACCENT
}

/** Text color that reads on top of the accent */
export function onAccent(hex: string): string {
  return isLightColor(hex) ? '#0F172A' : '#FFFFFF'
}

const KEY = 'dsp-accent'
const listeners = new Set<() => void>()
// fallback for browsers that block localStorage
let memory: string | null = null

export function subscribeAccent(cb: () => void) {
  listeners.add(cb)
  window.addEventListener('storage', cb)
  return () => { listeners.delete(cb); window.removeEventListener('storage', cb) }
}

export function getAccentPref(): string | null {
  try { return normalizeHex(localStorage.getItem(KEY)) } catch { return memory }
}

/** null = go back to the store's color */
export function setAccentPref(hex: string | null) {
  memory = hex
  try {
    if (hex) localStorage.setItem(KEY, hex)
    else localStorage.removeItem(KEY)
  } catch { /* blocked: the in-memory copy applies until the page closes */ }
  listeners.forEach(l => l())
}
