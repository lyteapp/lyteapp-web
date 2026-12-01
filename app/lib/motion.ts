// Smooth movement of the driver's mark between GPS fixes: keep going at the
// speed the vehicle had, and ease towards each new fix instead of stopping at it.
// Pure, so it can be tested.

export type Motion = {
  lat: number
  lng: number
  /** degrees per second */
  vLat: number
  vLng: number
  /** when the fix arrived, ms */
  at: number
}

const MAX_SPEED_MS = 60
const STILL_MS = 0.6
const MIN_GAP_S = 0.25

/** Motion after a new fix: the speed comes from how far the vehicle moved since the last one */
export function nextMotion(prev: Motion | null, lat: number, lng: number, at: number): Motion {
  if (!prev) return { lat, lng, vLat: 0, vLng: 0, at }
  const dt = (at - prev.at) / 1000
  // two fixes in a burst say nothing about speed
  if (dt < MIN_GAP_S) return { lat, lng, vLat: prev.vLat, vLng: prev.vLng, at }
  const rawLat = (lat - prev.lat) / dt
  const rawLng = (lng - prev.lng) / dt
  const kx = Math.cos(lat * Math.PI / 180) * 111320
  const sp = Math.hypot(rawLng * kx, rawLat * 110574)
  // GPS noise while stopped is not movement: stop at once
  if (sp < STILL_MS) return { lat, lng, vLat: 0, vLng: 0, at }
  const scale = sp > MAX_SPEED_MS ? MAX_SPEED_MS / sp : 1
  return {
    lat, lng, at,
    vLat: prev.vLat * 0.4 + rawLat * scale * 0.6,
    vLng: prev.vLng * 0.4 + rawLng * scale * 0.6,
  }
}

/** Where the vehicle should be `nowMs`, carried on from the last fix (for at most `maxAgeS`) */
export function predict(m: Motion, nowMs: number, maxAgeS = 1.5): [number, number] {
  const age = Math.max(0, Math.min((nowMs - m.at) / 1000, maxAgeS))
  return [m.lat + m.vLat * age, m.lng + m.vLng * age]
}

/** One frame of easing towards `target`: independent of the frame rate (tau = seconds to cover ~63%) */
export function chase(current: number, target: number, dtS: number, tauS: number): number {
  return current + (target - current) * (1 - Math.exp(-dtS / tauS))
}
