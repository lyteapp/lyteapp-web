// What the driver app may say or play, kept on the phone. Read through a store so
// the mute button on the map and the settings sheet stay in step.

export type SoundPrefs = {
  /** voice directions and the GPS tones (recalculating, arriving); the mute button on the map */
  gpsSound: boolean
  /** alerts for orders: a new one to take, one assigned, delivered */
  orderSound: boolean
}

export const DEFAULT_SOUND_PREFS: SoundPrefs = { gpsSound: true, orderSound: true }

const KEY = 'dsp-sound-prefs'

export function parseSoundPrefs(raw: string | null): SoundPrefs {
  try {
    const v = raw ? JSON.parse(raw) : null
    return {
      gpsSound: typeof v?.gpsSound === 'boolean' ? v.gpsSound : DEFAULT_SOUND_PREFS.gpsSound,
      orderSound: typeof v?.orderSound === 'boolean' ? v.orderSound : DEFAULT_SOUND_PREFS.orderSound,
    }
  } catch {
    return DEFAULT_SOUND_PREFS
  }
}

const listeners = new Set<() => void>()
// fallback for browsers that block localStorage
let memory: SoundPrefs | null = null
let cache: { raw: string | null; prefs: SoundPrefs } | null = null

export function subscribeSoundPrefs(cb: () => void) {
  listeners.add(cb)
  window.addEventListener('storage', cb)
  return () => { listeners.delete(cb); window.removeEventListener('storage', cb) }
}

/** Same object until the stored value changes (what a store snapshot needs) */
export function getSoundPrefs(): SoundPrefs {
  let raw: string | null
  try { raw = localStorage.getItem(KEY) } catch { return memory ?? DEFAULT_SOUND_PREFS }
  if (cache && cache.raw === raw) return cache.prefs
  cache = { raw, prefs: parseSoundPrefs(raw) }
  return cache.prefs
}

export function setSoundPrefs(patch: Partial<SoundPrefs>) {
  const next = { ...getSoundPrefs(), ...patch }
  memory = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* blocked: kept in memory until the page closes */ }
  listeners.forEach(l => l())
}
