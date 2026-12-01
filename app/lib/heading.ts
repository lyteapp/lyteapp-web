// Which way the driver's vehicle points. The GPS course is the truth while it
// moves; the phone's compass is only used when it can be trusted. Pure
// functions, so they can be tested.

export const wrap360 = (a: number) => ((a % 360) + 360) % 360

/** Signed shortest turn from a to b, in -180..180 */
export function angleDelta(a: number, b: number): number {
  return ((b - a + 540) % 360 + 360) % 360 - 180
}

/** Moves `prev` a fraction `k` towards `next` the short way round; changes under `deadband` degrees are jitter */
export function smoothAngle(prev: number | null, next: number, k: number, deadband = 0): number {
  if (prev == null) return wrap360(next)
  const d = angleDelta(prev, next)
  if (Math.abs(d) < deadband) return prev
  return wrap360(prev + d * k)
}

/** `target` shifted by whole turns to sit next to `prev`, so a rotation never spins the long way round */
export function unwrapNear(prev: number, target: number): number {
  return prev + angleDelta(prev, target)
}

export type OrientationLike = {
  alpha: number | null
  beta: number | null
  gamma: number | null
  absolute?: boolean
  webkitCompassHeading?: number | null
}

/** Compass heading of the top of the phone, or null when it cannot be trusted:
 *  Android's alpha only means "north" in an absolute event and while the phone
 *  lies roughly flat (in a dashboard holder it is garbage). */
export function compassFromEvent(e: OrientationLike): number | null {
  if (e.webkitCompassHeading != null && Number.isFinite(e.webkitCompassHeading)) return wrap360(e.webkitCompassHeading)
  if (e.absolute !== true || e.alpha == null || !Number.isFinite(e.alpha)) return null
  if (e.beta == null || e.gamma == null || Math.abs(e.beta) > 35 || Math.abs(e.gamma) > 35) return null
  return wrap360(360 - e.alpha)
}

export type Fix = { lat: number; lng: number; at: number }

/** Speed (m/s) and bearing from two fixes, for devices whose GPS reports no
 *  course; null when the vehicle moved too little to tell (GPS noise). */
export function courseFromFixes(prev: Fix | null, cur: Fix, minMoveM = 8): { speedMs: number; bearing: number } | null {
  if (!prev || cur.at <= prev.at) return null
  const kx = Math.cos(cur.lat * Math.PI / 180) * 111320
  const dx = (cur.lng - prev.lng) * kx
  const dy = (cur.lat - prev.lat) * 110574
  const dist = Math.hypot(dx, dy)
  if (dist < minMoveM) return null
  return { speedMs: dist / ((cur.at - prev.at) / 1000), bearing: wrap360(Math.atan2(dx, dy) * 180 / Math.PI) }
}

/** Slower than this the GPS course is noise */
export const MOVING_MS = 1.5
