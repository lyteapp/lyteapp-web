'use client'

import { useEffect, useRef, useState } from 'react'
import Map, { Marker, Source, Layer, NavigationControl } from 'react-map-gl'
import type { MapRef } from 'react-map-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { angleDelta } from '../../lib/heading'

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
}

export default function DriverMap({
  customerLat, customerLng, customerName,
  driverLat, driverLng,
  routeCoords, followDriver, heading, mapboxToken,
}: Props) {
  const mapRef = useRef<MapRef>(null)
  const [loaded, setLoaded] = useState(false)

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
  useEffect(() => {
    if (!loaded || !mapRef.current || !followDriver || !driverLat || !driverLng) return
    const driverPos: [number, number] = [driverLat, driverLng]
    const bearing = routeCoords && routeCoords.length > 2 ? routeBearing(driverPos, routeCoords) : null
    mapRef.current.easeTo({
      center: [driverLng, driverLat],
      zoom: 18, pitch: 60, bearing: bearing ?? mapRef.current.getBearing(),
      duration: 1000,
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, followDriver, driverLat, driverLng])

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
    <Map
      ref={mapRef}
      initialViewState={{ longitude: customerLng, latitude: customerLat, zoom: 16, pitch: 0, bearing: 0 }}
      style={{ width: '100%', height: '100%' }}
      mapStyle="mapbox://styles/mapbox/standard"
      mapboxAccessToken={mapboxToken}
      scrollZoom
      doubleClickZoom
      touchZoomRotate
      dragRotate={false}
      attributionControl={false}
      onLoad={() => setLoaded(true)}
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
            paint={{ 'line-color': '#7C3AED', 'line-width': 6, 'line-opacity': 1 }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
        </Source>
      )}

      {/* Customer pin */}
      <Marker longitude={customerLng} latitude={customerLat} anchor="bottom">
        <div style={{
          width: 44, height: 44, borderRadius: '50%',
          background: '#7C3AED', border: '3px solid white',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: '0 4px 16px rgba(124,58,237,0.5)',
          cursor: 'default',
        }}>
          <svg viewBox="0 0 20 20" fill="white" width={20} height={20}>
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
  )
}
