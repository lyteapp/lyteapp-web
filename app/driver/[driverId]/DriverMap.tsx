'use client'

import { useEffect, useRef, useState } from 'react'
import Map, { Marker, Source, Layer, NavigationControl } from 'react-map-gl'
import type { MapRef } from 'react-map-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { angleDelta } from '../../lib/heading'
import { MAP_STYLES, loadMapPrefs, saveMapPrefs, type MapPrefs } from '../../lib/mapPrefs'
import { onAccent } from '../../lib/accent'
import AccentPicker from './AccentPicker'

function calcBearing([lat1, lng1]: [number, number], [lat2, lng2]: [number, number]): number {
  const dLng = (lng2 - lng1) * Math.PI / 180
  const lat1R = lat1 * Math.PI / 180
  const lat2R = lat2 * Math.PI / 180
  const y = Math.sin(dLng) * Math.cos(lat2R)
  const x = Math.cos(lat1R) * Math.sin(lat2R) - Math.sin(lat1R) * Math.cos(lat2R) * Math.cos(dLng)
  return ((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360
}

function haversine([lat1, lng1]: [number, number], [lat2, lng2]: [number, number]): number {
  const R = 6371000
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLng = (lng2 - lng1) * Math.PI / 180
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function routeBearing(driverPos: [number, number], coords: [number, number][]): number | null {
  let minD = Infinity, idx = 0
  for (let i = 0; i < coords.length; i++) {
    const d = haversine(driverPos, coords[i])
    if (d < minD) { minD = d; idx = i }
  }
  // look ~30 m down the road: neighbouring vertices are metres apart and give a shaky angle
  let j = idx, ahead = 0
  while (j < coords.length - 1 && ahead < 30) { ahead += haversine(coords[j], coords[j + 1]); j++ }
  return j === idx ? null : calcBearing(coords[idx], coords[j])
}

interface Props {
  customerLat: number
  customerLng: number
  customerName: string
  driverLat: number | null
  driverLng: number | null
  routeCoords?: [number, number][]
  followDriver?: boolean
  heading?: number | null
  mapboxToken: string
  accent: string
  storeAccent: string
  usingStoreAccent: boolean
  onAccentChange: (hex: string | null) => void
}

export default function DriverMap({
  customerLat, customerLng, customerName,
  driverLat, driverLng,
  routeCoords, followDriver, heading, mapboxToken,
  accent, storeAccent, usingStoreAccent, onAccentChange,
}: Props) {
  const mapRef = useRef<MapRef>(null)
  const [loaded, setLoaded] = useState(false)
  const [prefs, setPrefs] = useState<MapPrefs>(loadMapPrefs)
  const [showSettings, setShowSettings] = useState(false)
  // auto-center off: the map follows the arrow but stops once the driver drags it away
  const [dragged, setDragged] = useState(false)
  const [prevFollow, setPrevFollow] = useState(followDriver)
  if (prevFollow !== followDriver) { setPrevFollow(followDriver); setDragged(false) }
  const holdFollow = useRef(0)
  const placed = useRef(false)
  function updatePrefs(patch: Partial<MapPrefs>) {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    saveMapPrefs(next)
    setDragged(false)
  }

  // ── Arrow heading: eased the short way round (359° → 1° is 2°, not 358°) ──
  // The angle is unbounded; Mapbox keeps the marker aligned with the map.
  const shownRef = useRef<number | null>(null)
  const [shownHeading, setShownHeading] = useState(0)
  useEffect(() => {
    if (heading == null) return
    let raf = 0
    const tick = () => {
      const cur = shownRef.current ?? heading
      const d = angleDelta(cur, heading)
      const next = Math.abs(d) < 0.5 ? cur + d : cur + d * 0.25
      shownRef.current = next
      setShownHeading(next)
      if (Math.abs(d) >= 0.5) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [heading])

  // ── Smooth marker position interpolation ────────────────────────
  // When GPS fires (every 1-3 s), animate the marker from its current
  // display position to the new fix over ~1.2 s so movement is fluid.
  const displayPosRef = useRef<[number, number] | null>(null)
  const rafRef        = useRef<number | null>(null)
  const [smoothPos, setSmoothPos] = useState<[number, number] | null>(null)

  useEffect(() => {
    if (!driverLat || !driverLng) { setSmoothPos(null); return }

    const target: [number, number] = [driverLat, driverLng]
    const from: [number, number]   = displayPosRef.current ?? target
    const startTime = performance.now()
    const DURATION  = 1200 // ms — slightly longer than typical GPS interval

    if (rafRef.current) cancelAnimationFrame(rafRef.current)

    const step = (now: number) => {
      const t    = Math.min((now - startTime) / DURATION, 1)
      const ease = 1 - Math.pow(1 - t, 3) // ease-out cubic
      const pos: [number, number] = [
        from[0] + (target[0] - from[0]) * ease,
        from[1] + (target[1] - from[1]) * ease,
      ]
      displayPosRef.current = pos
      setSmoothPos(pos)
      if (t < 1) rafRef.current = requestAnimationFrame(step)
      else rafRef.current = null
    }
    rafRef.current = requestAnimationFrame(step)

    return () => {
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
    }
  }, [driverLat, driverLng])

  // ── Camera: nav/follow mode — easeTo so consecutive calls don't stutter ──
  function centerOnDriver() {
    if (!mapRef.current || !driverLat || !driverLng) return
    const bearing = routeCoords && routeCoords.length > 2 ? routeBearing([driverLat, driverLng], routeCoords) : null
    mapRef.current.easeTo({
      center: [driverLng, driverLat],
      zoom: 18, pitch: 60, bearing: bearing ?? mapRef.current.getBearing(),
      duration: 1000,
    })
  }

  // follows every fix only when auto-centering is on
  useEffect(() => {
    if (loaded && followDriver && prefs.autoCenter) centerOnDriver()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, followDriver, prefs.autoCenter, driverLat, driverLng])

  // with it off, the map is placed on the driver once when navigation starts; after that it only
  // slides along with the arrow and keeps the zoom, tilt and rotation the driver chose
  useEffect(() => { if (!followDriver) placed.current = false }, [followDriver])
  useEffect(() => {
    if (!loaded || !followDriver || prefs.autoCenter || dragged || !mapRef.current || !driverLat || !driverLng) return
    if (!placed.current) { placed.current = true; holdFollow.current = Date.now() + 1500; centerOnDriver(); return }
    // don't cut short the placing animation or a pinch/rotation still going on
    if (Date.now() < holdFollow.current) return
    mapRef.current.easeTo({ center: [driverLng, driverLat], duration: 1000 })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, followDriver, prefs.autoCenter, dragged, driverLat, driverLng])

  // ── Camera: overview mode — fit bounds only when entering overview ──
  useEffect(() => {
    if (!loaded || !mapRef.current || followDriver) return
    if (driverLat && driverLng) {
      mapRef.current.fitBounds(
        [
          [Math.min(driverLng, customerLng) - 0.001, Math.min(driverLat, customerLat) - 0.001],
          [Math.max(driverLng, customerLng) + 0.001, Math.max(driverLat, customerLat) + 0.001],
        ],
        { padding: 64, maxZoom: 16, pitch: 0, bearing: 0, duration: 800 }
      )
    } else {
      mapRef.current.flyTo({ center: [customerLng, customerLat], zoom: 16, pitch: 0, bearing: 0, duration: 800 })
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, followDriver]) // intentionally NOT on driverLat/driverLng in overview mode

  const geojsonRoute = routeCoords && routeCoords.length > 0
    ? {
        type: 'Feature' as const,
        properties: {},
        geometry: {
          type: 'LineString' as const,
          coordinates: routeCoords.map(([lat, lng]) => [lng, lat]),
        },
      }
    : null

  return (
    <>
    <Map
      ref={mapRef}
      initialViewState={{ longitude: customerLng, latitude: customerLat, zoom: 16, pitch: 0, bearing: 0 }}
      style={{ width: '100%', height: '100%' }}
      mapStyle={MAP_STYLES.find(s => s.id === prefs.style)!.url}
      mapboxAccessToken={mapboxToken}
      scrollZoom
      doubleClickZoom
      touchZoomRotate
      dragRotate={false}
      attributionControl={false}
      onLoad={() => setLoaded(true)}
      onMove={e => { if (e.originalEvent) holdFollow.current = Date.now() + 1200 }}
      onDragStart={() => { if (!prefs.autoCenter) setDragged(true) }}
    >
      <NavigationControl position="top-right" showCompass={false} />

      {/* Route polyline */}
      {geojsonRoute && (
        <Source id="route" type="geojson" data={geojsonRoute}>
          <Layer
            id="route-casing"
            type="line"
            paint={{ 'line-color': '#ffffff', 'line-width': 10, 'line-opacity': 0.6 }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
          <Layer
            id="route-line"
            type="line"
            paint={{ 'line-color': accent, 'line-width': 6, 'line-opacity': 1 }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
        </Source>
      )}

      {/* Customer pin */}
      <Marker longitude={customerLng} latitude={customerLat} anchor="bottom">
        <div style={{
          width: 44, height: 44, borderRadius: '50%',
          background: accent, border: '3px solid white',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: `0 4px 16px ${accent}80`,
          cursor: 'default',
        }}>
          <svg viewBox="0 0 20 20" fill={onAccent(accent)} width={20} height={20}>
            <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd"/>
          </svg>
        </div>
      </Marker>

      {/* Driver arrow — rendered at smoothed position */}
      {smoothPos && (
        <Marker longitude={smoothPos[1]} latitude={smoothPos[0]} anchor="center" rotation={shownHeading} rotationAlignment="map" pitchAlignment="viewport">
          <div style={{
            filter: 'drop-shadow(0 3px 6px rgba(0,0,0,0.4))',
            width: 36, height: 45,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <svg viewBox="0 0 32 40" width="32" height="40" style={{ overflow: 'visible' }}>
              <ellipse cx="16" cy="39" rx="9" ry="2.5" fill="rgba(0,0,0,0.22)" />
              <path d="M16 2 L3 36 L16 29 Z" fill="#60A5FA" />
              <path d="M16 2 L29 36 L16 29 Z" fill="#1D4ED8" />
              <path d="M3 36 Q16 41 29 36 L16 29 Z" fill="#2563EB" />
              <line x1="16" y1="2" x2="16" y2="29" stroke="rgba(255,255,255,0.42)" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </div>
        </Marker>
      )}

      {/* Customer name chip — only in overview mode */}
      {!followDriver && (
        <div style={{
          position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)',
          zIndex: 10, background: 'white', padding: '5px 14px', borderRadius: 100,
          fontSize: 12, fontWeight: 600, color: '#0F172A',
          boxShadow: '0 2px 10px rgba(0,0,0,0.18)', whiteSpace: 'nowrap',
          maxWidth: '70%', overflow: 'hidden', textOverflow: 'ellipsis',
          pointerEvents: 'none',
        }}>
          {customerName}
        </div>
      )}
    </Map>

    <div className="dsp-map-fabs">
      <button type="button" className="dsp-map-fab" onClick={() => setShowSettings(true)} aria-label="Ajustes del mapa">
        <svg viewBox="0 0 20 20" fill="currentColor" width="22" height="22"><path fillRule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.533 1.533 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.533 1.533 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z" clipRule="evenodd" /></svg>
      </button>
      {followDriver && !prefs.autoCenter && dragged && (
        <button type="button" className="dsp-map-fab" onClick={() => setDragged(false)} aria-label="Centrar en mi posición">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" width="22" height="22"><circle cx="12" cy="12" r="3.5" /><circle cx="12" cy="12" r="8" /><path d="M12 1v3M12 20v3M1 12h3M20 12h3" /></svg>
        </button>
      )}
    </div>

    {showSettings && (
      <div className="dsp-day-overlay" onClick={() => setShowSettings(false)}>
        <div className="dsp-day-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-label="Ajustes del mapa">
          <div className="dsp-day-grip" />
          <div className="dsp-day-head">
            <div className="dsp-day-title">Ajustes del mapa</div>
            <button className="dsp-day-close" onClick={() => setShowSettings(false)} aria-label="Cerrar">
              <svg viewBox="0 0 20 20" fill="currentColor"><path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" /></svg>
            </button>
          </div>
          <div className="dsp-day-body">
            <AccentPicker accent={accent} storeAccent={storeAccent} usingStore={usingStoreAccent} onChange={onAccentChange} />
            <div className="dsp-contact-lbl">Tipo de mapa</div>
            <div className="dsp-map-styles">
              {MAP_STYLES.map(s => (
                <button
                  key={s.id}
                  type="button"
                  className={`dsp-map-style${prefs.style === s.id ? ' on' : ''}`}
                  aria-pressed={prefs.style === s.id}
                  onClick={() => updatePrefs({ style: s.id })}
                >
                  <span className={`dsp-map-swatch ${s.id}`} />
                  {s.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="dsp-map-toggle"
              role="switch"
              aria-checked={prefs.autoCenter}
              onClick={() => updatePrefs({ autoCenter: !prefs.autoCenter })}
            >
              <span className="dsp-map-toggle-text">
                <strong>Centrar el mapa automáticamente</strong>
                <span>{prefs.autoCenter ? 'El mapa vuelve a ti y a la vista de navegación aunque lo alejes.' : 'El mapa te sigue, pero respeta el zoom y el ángulo que pongas. Si lo arrastras, usa la mira para volver a ti.'}</span>
              </span>
              <span className={`dsp-map-switch${prefs.autoCenter ? ' on' : ''}`}><span /></span>
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  )
}
