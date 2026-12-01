// What to say out loud while the driver follows a route: a heads-up before each
// turn and the turn itself when it is close, each said once. Pure, so it can be
// tested. Distances adapt to the speed: faster, the heads-up comes earlier.
import type { NavProgress, NavRoute } from './driverRoute'

export type GuideState = {
  route: NavRoute | null
  said: Record<string, true>
  started: boolean
}

export const INITIAL_GUIDE: GuideState = { route: null, said: {}, started: false }

export type GuideOut = { state: GuideState; say: string | null; arrived?: boolean }

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const lcfirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

export function sayDistance(m: number): string {
  if (m < 950) return `${Math.max(10, Math.round(m / 10) * 10)} metros`
  const km = Math.round(m / 100) / 10
  return km === 1 ? '1 kilómetro' : `${String(km).replace('.', ',')} kilómetros`
}

function sayMinutes(s: number): string {
  const min = Math.max(1, Math.round(s / 60))
  return min === 1 ? '1 minuto' : `${min} minutos`
}

/** `reroute`: the new line replaces one already being followed, so no "route started" */
export function startGuide(route: NavRoute, reroute: boolean): GuideState {
  return { route, said: {}, started: reroute }
}

export function guideNext(prev: GuideState, route: NavRoute, pr: NavProgress, speedMs: number | null): GuideOut {
  let state = prev.route === route ? prev : startGuide(route, false)

  if (!state.started) {
    state = { ...state, started: true }
    return { state, say: `Ruta iniciada. Faltan ${sayDistance(pr.remainingM)}, unos ${sayMinutes(pr.etaS)}.` }
  }

  if (pr.arrived) {
    if (state.said.arrived) return { state, say: null }
    return { state: { ...state, said: { ...state.said, arrived: true } }, say: 'Llegaste a tu destino.', arrived: true }
  }

  const next = pr.next
  if (!next) return { state, say: null }
  const { step, distM } = next
  const v = Math.max(speedMs ?? 0, 3)
  const far = clamp(v * 22, 200, 450)
  const near = clamp(v * 5, 35, 90)
  const key = String(Math.round(step.atM))

  if (step.modifier === 'arrive') {
    if (distM <= 150 && !state.said[key + 'n']) {
      return { state: { ...state, said: { ...state.said, [key + 'n']: true, [key + 'f']: true } }, say: 'Estás llegando a tu destino.' }
    }
    return { state, say: null }
  }

  if (distM <= near && !state.said[key + 'n']) {
    return { state: { ...state, said: { ...state.said, [key + 'n']: true, [key + 'f']: true } }, say: `${step.instruction}.` }
  }
  // a heads-up only when there is room left before the turn itself
  if (distM <= far && distM - near > 60 && !state.said[key + 'f']) {
    return { state: { ...state, said: { ...state.said, [key + 'f']: true } }, say: `En ${sayDistance(distM)}, ${lcfirst(step.instruction)}.` }
  }
  return { state, say: null }
}
