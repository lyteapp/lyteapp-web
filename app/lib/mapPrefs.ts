// The driver's map preferences, kept on the phone.

export type MapStyleId = 'standard' | 'satellite' | 'dark' | 'streets'

export const MAP_STYLES: { id: MapStyleId; label: string; url: string }[] = [
  { id: 'standard', label: 'Estándar', url: 'mapbox://styles/mapbox/standard' },
  { id: 'satellite', label: 'Satélite', url: 'mapbox://styles/mapbox/satellite-streets-v12' },
  { id: 'dark', label: 'Oscuro', url: 'mapbox://styles/mapbox/dark-v11' },
  { id: 'streets', label: 'Calles', url: 'mapbox://styles/mapbox/streets-v12' },
]

export type MapPrefs = {
  style: MapStyleId
  /** keep the map on the driver while navigating (it snaps back after zooming out) */
  autoCenter: boolean
}

export const DEFAULT_MAP_PREFS: MapPrefs = { style: 'standard', autoCenter: true }

const KEY = 'dsp-map-prefs'

export function parseMapPrefs(raw: string | null): MapPrefs {
  try {
    const v = raw ? JSON.parse(raw) : null
    return {
      style: MAP_STYLES.some(s => s.id === v?.style) ? v.style : DEFAULT_MAP_PREFS.style,
      autoCenter: typeof v?.autoCenter === 'boolean' ? v.autoCenter : DEFAULT_MAP_PREFS.autoCenter,
    }
  } catch {
    return DEFAULT_MAP_PREFS
  }
}

export function loadMapPrefs(): MapPrefs {
  try { return parseMapPrefs(localStorage.getItem(KEY)) } catch { return DEFAULT_MAP_PREFS }
}

export function saveMapPrefs(p: MapPrefs) {
  try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* private mode: keeps working, just not remembered */ }
}
