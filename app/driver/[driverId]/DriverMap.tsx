'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import Map, { Marker, Source, Layer, NavigationControl } from 'react-map-gl'
import type { MapRef } from 'react-map-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { nextMotion, type Motion } from '../../lib/motion'
import { showEl, startMarkerLoop } from './markerLoop'
import { DEFAULT_MAP_PREFS, MAP_STYLES, getMapPrefs, subscribeMapPrefs } from '../../lib/mapPrefs'
import { DEFAULT_SOUND_PREFS, getSoundPrefs, setSoundPrefs, subscribeSoundPrefs } from '../../lib/soundPrefs'
import { playSound, say, stopSpeaking, unlockAudio } from '../../lib/driverAudio'
import { onAccent } from '../../lib/accent'
import SettingsPanel from './SettingsPanel'
import { ArrowShape, PhotoPointer, PhotoPuck } from './DriverArrow'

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
  driverAvatar: string | null
  driverName: string
}

export default function DriverMap({
  customerLat, customerLng, customerName,
  driverLat, driverLng,
  routeCoords, followDriver, heading, mapboxToken,
  accent, storeAccent, usingStoreAccent, onAccentChange, driverAvatar, driverName,
}: Props) {
  const mapRef = useRef<MapRef>(null)
  const [loaded, setLoaded] = useState(false)
  const prefs = useSyncExternalStore(subscribeMapPrefs, getMapPrefs, () => DEFAULT_MAP_PREFS)
  const sound = useSyncExternalStore(subscribeSoundPrefs, getSoundPrefs, () => DEFAULT_SOUND_PREFS)
  function toggleGpsSound() {
    if (sound.gpsSound) { setSoundPrefs({ gpsSound: false }); stopSpeaking(); return }
    setSoundPrefs({ gpsSound: true })
    unlockAudio()
    playSound('on')
    say('Voz del GPS activada.')
  }
  const [showSettings, setShowSettings] = useState(false)
  // auto-center off: the map follows the arrow but stops once the driver drags it away
  const [dragged, setDragged] = useState(false)
  const [prevFollow, setPrevFollow] = useState(followDriver)
  if (prevFollow !== followDriver) { setPrevFollow(followDriver); setDragged(false) }
  const [prevAuto, setPrevAuto] = useState(prefs.autoCenter)
  if (prevAuto !== prefs.autoCenter) { setPrevAuto(prefs.autoCenter); setDragged(false) }
  const holdFollow = useRef(0)
  const placed = useRef(false)

  // ── Driver mark: moved by hand every frame, not through React ──
  // Between GPS fixes it keeps going at the speed the vehicle had and eases towards
  // each new fix, so it never stops at a fix and waits for the next one.
  const motion = useRef<Motion | null>(null)
  const dispPos = useRef<[number, number] | null>(null)
  const headingRef = useRef<number | null>(heading ?? null)
  const [elMain] = useState(() => document.createElement('div'))
  const [elPuck] = useState(() => document.createElement('div'))

  useEffect(() => { headingRef.current = heading ?? null }, [heading])

  // declared before the camera effects: they read the motion this updates
  useEffect(() => {
    if (!driverLat || !driverLng) { motion.current = null; return }
    motion.current = nextMotion(motion.current, driverLat, driverLng, performance.now())
  }, [driverLat, driverLng])

  useEffect(() => {
    const map = mapRef.current?.getMap()
    if (!loaded || !map) return
    return startMarkerLoop(map, elMain, elPuck, motion, dispPos, headingRef)
  }, [loaded, elMain, elPuck])

  useEffect(() => { showEl(elPuck, prefs.arrow === 'photo') }, [prefs.arrow, elPuck])

  // ── Camera: nav/follow mode — easeTo so consecutive calls don't stutter ──
  // Aimed where the mark will be when the move ends, linearly: camera and mark travel at the
  // same speed, so the arrow keeps its place on screen instead of wobbling against the map.
  const FOLLOW_S = 1.5
  function followTarget(): [number, number] | null {
    const d = dispPos.current
    const m = motion.current
    if (d && m) return [d[1] + m.vLng * FOLLOW_S, d[0] + m.vLat * FOLLOW_S]
    return driverLat && driverLng ? [driverLng, driverLat] : null
  }
  function centerOnDriver() {
    const center = followTarget()
    if (!mapRef.current || !center || !driverLat || !driverLng) return
    const bearing = routeCoords && routeCoords.length > 2 ? routeBearing([driverLat, driverLng], routeCoords) : null
    mapRef.current.easeTo({
      center,
      zoom: 18, pitch: 60, bearing: bearing ?? mapRef.current.getBearing(),
      duration: FOLLOW_S * 1000, easing: t => t,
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
    const center = followTarget()
    if (center) mapRef.current.easeTo({ center, duration: FOLLOW_S * 1000, easing: t => t })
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

      {/* Driver mark: drawn into elements the motion loop above moves; photo = turning pointer + upright face */}
      {createPortal(
        prefs.arrow === 'photo'
          ? <PhotoPointer accent={accent} />
          : (
            <div style={{
              filter: 'drop-shadow(0 3px 6px rgba(0,0,0,0.4))',
              width: 36, height: 45,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <ArrowShape id={prefs.arrow} accent={accent} />
            </div>
          ),
        elMain,
      )}
      {createPortal(
        prefs.arrow === 'photo'
          ? <PhotoPuck avatar={driverAvatar} initial={driverName[0]?.toUpperCase() ?? '?'} accent={accent} />
          : null,
        elPuck,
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
      <button
        type="button"
        className={`dsp-map-fab${sound.gpsSound ? '' : ' muted'}`}
        onClick={toggleGpsSound}
        aria-pressed={!sound.gpsSound}
        aria-label={sound.gpsSound ? 'Silenciar el GPS' : 'Activar la voz del GPS'}
      >
        {sound.gpsSound ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="22" height="22"><path d="M11 5L6 9H3v6h3l5 4V5z" fill="currentColor" /><path d="M15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13" /></svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="22" height="22"><path d="M11 5L6 9H3v6h3l5 4V5z" fill="currentColor" /><path d="M16 9l5 6M21 9l-5 6" /></svg>
        )}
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
            <SettingsPanel
              accent={accent} storeAccent={storeAccent} usingStoreAccent={usingStoreAccent} onAccentChange={onAccentChange}
              driverAvatar={driverAvatar} driverName={driverName}
            />
          </div>
        </div>
      </div>
    )}
    </>
  )
}
