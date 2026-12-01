// Steadies the driver's GPS position: weighs each fix by how accurate the phone
// says it is (a Kalman filter on a flat local scale), drops impossible jumps and
// keeps the marker still while the vehicle is stopped. Pure, so it can be tested.

export type GpsFilterState = {
  lat: number
  lng: number
  /** variance of the position estimate, m² */
  varM2: number
  at: number
  /** fixes in a row thrown away as impossible jumps */
  rejects: number
} | null

export type RawFix = { lat: number; lng: number; accM: number | null; at: number; speedMs: number | null; courseDeg?: number | null }

const MAX_SPEED_MS = 45          // 160 km/h: faster than that between two fixes is a glitch
const REJECTS_BEFORE_RESET = 3   // ...unless it keeps happening, then the jump is real
const STILL_MS = 0.8             // reported speed under this = stopped

function metres(aLat: number, aLng: number, bLat: number, bLng: number) {
  const kx = Math.cos(aLat * Math.PI / 180) * 111320
  return Math.hypot((bLng - aLng) * kx, (bLat - aLat) * 110574)
}

export function filterFix(state: GpsFilterState, f: RawFix): { state: NonNullable<GpsFilterState>; lat: number; lng: number } {
  const acc = Math.min(200, Math.max(3, f.accM ?? 20))
  if (!state) {
    const s = { lat: f.lat, lng: f.lng, varM2: acc * acc, at: f.at, rejects: 0 }
    return { state: s, lat: s.lat, lng: s.lng }
  }
  const dt = (f.at - state.at) / 1000
  if (dt <= 0) return { state, lat: state.lat, lng: state.lng }

  const dist = metres(state.lat, state.lng, f.lat, f.lng)
  if (dist / dt > MAX_SPEED_MS && dist > acc * 3) {
    if (state.rejects + 1 >= REJECTS_BEFORE_RESET) {
      const s = { lat: f.lat, lng: f.lng, varM2: acc * acc, at: f.at, rejects: 0 }
      return { state: s, lat: s.lat, lng: s.lng }
    }
    const s = { ...state, rejects: state.rejects + 1 }
    return { state: s, lat: s.lat, lng: s.lng }
  }

  // stopped: the phone wanders a few metres on its own, the marker must not
  if (f.speedMs != null && f.speedMs < STILL_MS && dist < Math.max(acc, 12)) {
    const s = { ...state, at: f.at, rejects: 0 }
    return { state: s, lat: s.lat, lng: s.lng }
  }

  // where the vehicle should be by now: the last estimate carried along its course at its
  // speed (both measured by the GPS itself, far steadier than the position). Without a
  // course, the position can only be assumed to have wandered by about the speed.
  const withCourse = f.courseDeg != null && f.speedMs != null && f.speedMs > 1.5
  let pLat = state.lat, pLng = state.lng
  if (withCourse) {
    const rad = f.courseDeg! * Math.PI / 180
    pLat += Math.cos(rad) * f.speedMs! * dt / 110574
    pLng += Math.sin(rad) * f.speedMs! * dt / (Math.cos(state.lat * Math.PI / 180) * 111320)
  }
  const q = withCourse ? Math.max(1.5, f.speedMs! * 0.35) : Math.max(1.5, f.speedMs ?? 3)
  const predicted = state.varM2 + dt * q * q
  const k = predicted / (predicted + acc * acc)
  const s = {
    lat: pLat + k * (f.lat - pLat),
    lng: pLng + k * (f.lng - pLng),
    varM2: (1 - k) * predicted,
    at: f.at,
    rejects: 0,
  }
  return { state: s, lat: s.lat, lng: s.lng }
}
