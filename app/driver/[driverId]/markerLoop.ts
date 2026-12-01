import mapboxgl from 'mapbox-gl'
import { angleDelta } from '../../lib/heading'
import { chase, predict, type Motion } from '../../lib/motion'

type Ref<T> = { current: T }

/** Moves the driver's mark every animation frame (outside React) and returns what stops it.
 *  The mark keeps going at the speed the vehicle had between GPS fixes and eases towards each
 *  new fix, so it never stops at a fix and waits for the next one. */
export function startMarkerLoop(
  map: mapboxgl.Map,
  elMain: HTMLElement,
  elPuck: HTMLElement,
  motion: Ref<Motion | null>,
  dispPos: Ref<[number, number] | null>,
  headingRef: Ref<number | null>,
): () => void {
  elMain.style.visibility = 'hidden'
  elPuck.style.visibility = 'hidden'
  const main = new mapboxgl.Marker({ element: elMain, anchor: 'center', rotationAlignment: 'map', pitchAlignment: 'viewport' }).setLngLat([0, 0]).addTo(map)
  const puck = new mapboxgl.Marker({ element: elPuck, anchor: 'center', pitchAlignment: 'viewport' }).setLngLat([0, 0]).addTo(map)
  let raf = 0
  let last = performance.now()
  let shown: number | null = null

  const tick = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.1)
    last = now
    const m = motion.current
    if (m) {
      const [tLat, tLng] = predict(m, now)
      const d = dispPos.current
      const next: [number, number] = d ? [chase(d[0], tLat, dt, 0.18), chase(d[1], tLng, dt, 0.18)] : [tLat, tLng]
      dispPos.current = next
      main.setLngLat([next[1], next[0]])
      puck.setLngLat([next[1], next[0]])
      elMain.style.visibility = 'visible'
      elPuck.style.visibility = 'visible'
    } else {
      dispPos.current = null
      elMain.style.visibility = 'hidden'
      elPuck.style.visibility = 'hidden'
    }
    const h = headingRef.current
    if (h != null) {
      // eased the short way round (359° → 1° is 2°, not 358°); the angle is unbounded
      shown = shown == null ? h : shown + angleDelta(shown, h) * (1 - Math.exp(-dt / 0.12))
      main.setRotation(shown)
    }
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)

  return () => { cancelAnimationFrame(raf); main.remove(); puck.remove() }
}

export function showEl(el: HTMLElement, visible: boolean) {
  el.style.display = visible ? '' : 'none'
}
