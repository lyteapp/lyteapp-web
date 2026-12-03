'use client'

import { useEffect, useRef, useState } from 'react'
import Map, { Marker } from 'react-map-gl'
import type { MapRef } from 'react-map-gl'
import 'mapbox-gl/dist/mapbox-gl.css'

interface Props {
  driverLat:   number | null
  driverLng:   number | null
  customerLat: number | null
  customerLng: number | null
  storeLat?:   number | null
  storeLng?:   number | null
  storeLogo?:  string | null
  /** Driver's profile photo for their marker (truck icon without one) */
  driverAvatar?: string | null
  height?:     number | string
  mapboxToken: string
  mapStyle?:   string
  accent?:     string
  locked?:     boolean
  /** Screen space covered by overlays (header, bottom sheet): the store,
      driver and customer are framed inside what's left. */
  framePadding?: { top: number; bottom: number; left?: number; right?: number }
}

// Glides a marker from its previous position to the new one (~1 s) so the
// driver moves smoothly between GPS updates instead of jumping.
function useGlide(lat: number | null, lng: number | null): [number | null, number | null] {
  const [pos, setPos] = useState<[number, number] | null>(lat != null && lng != null ? [lat, lng] : null)
  const posRef = useRef(pos)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- animation state follows the prop
    if (lat == null || lng == null) { posRef.current = null; setPos(null); return }
    const from = posRef.current
    if (!from) { posRef.current = [lat, lng]; setPos([lat, lng]); return }
    const start = performance.now(), dur = 1000
    let raf = 0
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / dur)
      const e = 1 - Math.pow(1 - k, 3)
      const next: [number, number] = [from[0] + (lat - from[0]) * e, from[1] + (lng - from[1]) * e]
      posRef.current = next
      setPos(next)
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [lat, lng])
  return pos ? pos : [null, null]
}

export default function TrackingMap({
  driverLat, driverLng,
  customerLat, customerLng,
  storeLat, storeLng, storeLogo,
  driverAvatar = null,
  height = 260,
  mapboxToken,
  mapStyle = 'mapbox://styles/mapbox/standard',
  accent = '#7C3AED',
  locked = false,
  framePadding,
}: Props) {
  const mapRef  = useRef<MapRef>(null)
  const loaded  = useRef(false)

  const hasDriver   = driverLat   != null && driverLng   != null
  const [glideLat, glideLng] = useGlide(driverLat, driverLng)
  const hasCustomer = customerLat != null && customerLng != null
  const hasStore    = storeLat    != null && storeLng    != null

  // ── Keep the store, the driver and the customer all in view ─────────────
  // Framed inside the visible part of the map (framePadding), with room for
  // the markers themselves (the store pin is tall and anchored at its base).
  function frame(duration: number) {
    const map = mapRef.current
    if (!map) return
    const pts: [number, number][] = []
    if (hasStore)    pts.push([storeLng!, storeLat!])
    if (hasDriver)   pts.push([driverLng!, driverLat!])
    if (hasCustomer) pts.push([customerLng!, customerLat!])
    if (pts.length === 0) return
    const box = map.getContainer().getBoundingClientRect()
    const fp = framePadding ?? { top: 0, bottom: 0 }
    const padding = {
      top:    Math.round(fp.top + (hasStore ? 86 : 34)),
      bottom: Math.round(fp.bottom + 34),
      left:   Math.round((fp.left ?? 0) + 40),
      right:  Math.round((fp.right ?? 0) + 40),
    }
    // Never ask for more padding than the map has (Mapbox would bail out)
    if (padding.top + padding.bottom > box.height - 40) {
      const scale = (box.height - 40) / (padding.top + padding.bottom)
      padding.top = Math.floor(padding.top * scale); padding.bottom = Math.floor(padding.bottom * scale)
    }
    if (pts.length === 1) {
      map.easeTo({ center: pts[0], zoom: 15, padding, duration })
      return
    }
    const lngs = pts.map(p => p[0]), lats = pts.map(p => p[1])
    map.fitBounds(
      [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
      { padding, maxZoom: 16, duration },
    )
  }

  // Re-frame when anyone moves or the visible area changes (sheet dragged)
  const frameKey = [
    driverLat, driverLng, storeLat, storeLng, customerLat, customerLng,
    Math.round((framePadding?.top ?? 0) / 8), Math.round((framePadding?.bottom ?? 0) / 8),
  ].join(',')
  useEffect(() => {
    if (!loaded.current) return
    const t = setTimeout(() => frame(800), 120)
    return () => clearTimeout(t)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameKey])

  // Default center fallback
  const initLng = driverLng ?? storeLng ?? customerLng ?? -66.9
  const initLat = driverLat ?? storeLat ?? customerLat ?? 10.5

  return (
    <div style={{ width: '100%', height }}>
      <Map
        ref={mapRef}
        initialViewState={{ longitude: initLng, latitude: initLat, zoom: 13 }}
        style={{ width: '100%', height: '100%' }}
        mapStyle={mapStyle}
        mapboxAccessToken={mapboxToken}
        scrollZoom={!locked}
        doubleClickZoom={!locked}
        touchZoomRotate={!locked}
        dragPan={!locked}
        dragRotate={false}
        attributionControl={false}
        onLoad={() => { loaded.current = true; frame(0) }}
      >

        {/* Store marker — 3D building with logo */}
        {hasStore && (
          <Marker longitude={storeLng!} latitude={storeLat!} anchor="bottom">
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center',
              filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.24))',
            }}>
              {/* Logo badge: the whole logo, whatever its shape */}
              <div style={{
                minWidth: 40, height: storeLogo ? 48 : 40, borderRadius: storeLogo ? 14 : '50%',
                padding: storeLogo ? 4 : 0, boxSizing: 'border-box',
                border: '3px solid white', overflow: 'hidden',
                background: storeLogo ? 'white' : '#F1F5F9', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                {storeLogo
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={storeLogo} alt="" style={{ height: '100%', width: 'auto', maxWidth: 96, objectFit: 'contain', display: 'block' }} />
                  : (
                    <svg viewBox="0 0 20 20" fill={accent} width="22" height="22">
                      <path fillRule="evenodd" d="M4 4a2 2 0 00-2 2v1h16V6a2 2 0 00-2-2H4zm14 4H2v7a2 2 0 002 2h12a2 2 0 002-2V8zm-8 3a1 1 0 011 1v2a1 1 0 01-2 0v-2a1 1 0 011-1z" clipRule="evenodd"/>
                    </svg>
                  )
                }
              </div>
              {/* 3D building */}
              <svg viewBox="0 0 44 36" width="42" height="33" style={{ display: 'block', marginTop: -7 }}>
                {/* Top face */}
                <polygon points="2,14 30,14 42,6 14,6" fill={accent} />
                <polygon points="2,14 30,14 42,6 14,6" fill="rgba(255,255,255,0.22)" />
                {/* Right face */}
                <polygon points="30,14 42,6 42,30 30,36" fill={accent} />
                <polygon points="30,14 42,6 42,30 30,36" fill="rgba(0,0,0,0.28)" />
                {/* Front face */}
                <rect x="2" y="14" width="28" height="22" fill={accent} />
                {/* Front windows */}
                <rect x="5" y="18" width="9" height="7" rx="1.5" fill="rgba(255,255,255,0.65)" />
                <rect x="16" y="18" width="9" height="7" rx="1.5" fill="rgba(255,255,255,0.65)" />
                {/* Door */}
                <rect x="10" y="28" width="9" height="8" rx="1" fill="rgba(0,0,0,0.25)" />
                {/* Right side window */}
                <polygon points="33,17 39.5,13 39.5,20 33,22.5" fill="rgba(255,255,255,0.4)" />
              </svg>
            </div>
          </Marker>
        )}

        {/* Driver pin — their profile photo */}
        {hasDriver && glideLat != null && glideLng != null && (
          <Marker longitude={glideLng} latitude={glideLat} anchor="center" style={{ zIndex: 3 }}>
            <div style={{
              width: driverAvatar ? 50 : 42, height: driverAvatar ? 50 : 42, borderRadius: '50%',
              background: accent, border: `3px solid ${driverAvatar ? accent : 'white'}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: `0 4px 16px ${accent}66`, overflow: 'hidden',
            }}>
              {driverAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={driverAvatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%', border: '2px solid white', display: 'block' }} />
              ) : (
                <svg viewBox="0 0 20 20" fill="white" width={18} height={18}>
                  <path d="M8 16.5a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0zM15 16.5a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0z"/>
                  <path d="M3 4a1 1 0 00-1 1v10a1 1 0 001 1h1.05a2.5 2.5 0 014.9 0H10a1 1 0 001-1v-1h1a1 1 0 00.9-.561l2-4A1 1 0 0014 9h-3V5a1 1 0 00-1-1H3z"/>
                </svg>
              )}
            </div>
          </Marker>
        )}

        {/* Customer pin */}
        {hasCustomer && (
          <Marker longitude={customerLng!} latitude={customerLat!} anchor="center">
            <div style={{
              width: 34, height: 34, borderRadius: '50%',
              background: '#10B981', border: '3px solid white',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 3px 12px rgba(16,185,129,0.45)',
            }}>
              <svg viewBox="0 0 20 20" fill="white" width={14} height={14}>
                <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd"/>
              </svg>
            </div>
          </Marker>
        )}
      </Map>
    </div>
  )
}
