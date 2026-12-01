// The driver's map preferences, kept on the phone. Read through a store so the
// settings sheet (on any screen) and the map stay in step.

export type MapStyleId = 'standard' | 'satellite' | 'dark' | 'streets'

export const MAP_STYLES: { id: MapStyleId; label: string; url: string }[] = [
  { id: 'standard', label: 'Estándar', url: 'mapbox://styles/mapbox/standard' },
  { id: 'satellite', label: 'Satélite', url: 'mapbox://styles/mapbox/satellite-streets-v12' },
  { id: 'dark', label: 'Oscuro', url: 'mapbox://styles/mapbox/dark-v11' },
  { id: 'streets', label: 'Calles', url: 'mapbox://styles/mapbox/streets-v12' },
]

export type ArrowId = 'classic' | 'accent' | 'dark' | 'beam' | 'photo'

export const ARROWS: { id: ArrowId; label: string }[] = [
  { id: 'classic', label: 'Clásica' },
  { id: 'accent', label: 'Color de la app' },
  { id: 'dark', label: 'Oscura' },
  { id: 'beam', label: 'Punto con haz' },
  { id: 'photo', label: 'Mi foto' },
]

export type MapPrefs = {
  style: MapStyleId
  /** keep the map on the driver while navigating (it snaps back after zooming out) */
  autoCenter: boolean
  /** what marks the driver on the map */
  arrow: ArrowId
}

export const DEFAULT_MAP_PREFS: MapPrefs = { style: 'standard', autoCenter: true, arrow: 'classic' }

const KEY = 'dsp-map-prefs'

export function parseMapPrefs(raw: string | null): MapPrefs {
  try {
    const v = raw ? JSON.parse(raw) : null
    return {
      style: MAP_STYLES.some(s => s.id === v?.style) ? v.style : DEFAULT_MAP_PREFS.style,
      autoCenter: typeof v?.autoCenter === 'boolean' ? v.autoCenter : DEFAULT_MAP_PREFS.autoCenter,
      arrow: ARROWS.some(a => a.id === v?.arrow) ? v.arrow : DEFAULT_MAP_PREFS.arrow,
    }
  } catch {
    return DEFAULT_MAP_PREFS
  }
}

const listeners = new Set<() => void>()
// fallback for browsers that block localStorage
let memory: MapPrefs | null = null
let cache: { raw: string | null; prefs: MapPrefs } | null = null

export function subscribeMapPrefs(cb: () => void) {
  listeners.add(cb)
  window.addEventListener('storage', cb)
  return () => { listeners.delete(cb); window.removeEventListener('storage', cb) }
}

/** Same object until the stored value changes (what a store snapshot needs) */
export function getMapPrefs(): MapPrefs {
  let raw: string | null
  try { raw = localStorage.getItem(KEY) } catch { return memory ?? DEFAULT_MAP_PREFS }
  if (cache && cache.raw === raw) return cache.prefs
  cache = { raw, prefs: parseMapPrefs(raw) }
  return cache.prefs
}

export function setMapPrefs(patch: Partial<MapPrefs>) {
  const next = { ...getMapPrefs(), ...patch }
  memory = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* blocked: kept in memory until the page closes */ }
  listeners.forEach(l => l())
}
