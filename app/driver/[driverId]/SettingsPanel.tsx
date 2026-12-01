'use client'

import { useSyncExternalStore } from 'react'
import AccentPicker from './AccentPicker'
import { ArrowShape, PhotoPointer, PhotoPuck } from './DriverArrow'
import { ARROWS, DEFAULT_MAP_PREFS, MAP_STYLES, getMapPrefs, setMapPrefs, subscribeMapPrefs } from '../../lib/mapPrefs'

// Everything the driver can adjust: app color, the mark on the map, map type, camera
export default function SettingsPanel({ accent, storeAccent, usingStoreAccent, onAccentChange, driverAvatar, driverName }: {
  accent: string
  storeAccent: string
  usingStoreAccent: boolean
  onAccentChange: (hex: string | null) => void
  driverAvatar: string | null
  driverName: string
}) {
  const prefs = useSyncExternalStore(subscribeMapPrefs, getMapPrefs, () => DEFAULT_MAP_PREFS)
  return (
    <>
      <AccentPicker accent={accent} storeAccent={storeAccent} usingStore={usingStoreAccent} onChange={onAccentChange} />

      <div className="dsp-contact-lbl">Flecha en el mapa</div>
      <div className="dsp-arrow-grid">
        {ARROWS.map(a => (
          <button
            key={a.id}
            type="button"
            className={`dsp-arrow-tile${prefs.arrow === a.id ? ' on' : ''}`}
            aria-pressed={prefs.arrow === a.id}
            onClick={() => setMapPrefs({ arrow: a.id })}
          >
            <span className="dsp-arrow-prev">
              {a.id === 'photo' ? (
                <>
                  <span className="dsp-arrow-prev-ptr"><PhotoPointer accent={accent} size={56} /></span>
                  <PhotoPuck avatar={driverAvatar} initial={driverName[0]?.toUpperCase() ?? '?'} accent={accent} size={30} />
                </>
              ) : (
                <ArrowShape id={a.id} accent={accent} />
              )}
            </span>
            {a.label}
          </button>
        ))}
      </div>

      <div className="dsp-contact-lbl">Tipo de mapa</div>
      <div className="dsp-map-styles">
        {MAP_STYLES.map(s => (
          <button
            key={s.id}
            type="button"
            className={`dsp-map-style${prefs.style === s.id ? ' on' : ''}`}
            aria-pressed={prefs.style === s.id}
            onClick={() => setMapPrefs({ style: s.id })}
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
        onClick={() => setMapPrefs({ autoCenter: !prefs.autoCenter })}
      >
        <span className="dsp-map-toggle-text">
          <strong>Centrar el mapa automáticamente</strong>
          <span>{prefs.autoCenter ? 'El mapa vuelve a ti y a la vista de navegación aunque lo alejes.' : 'El mapa te sigue, pero respeta el zoom y el ángulo que pongas. Si lo arrastras, usa la mira para volver a ti.'}</span>
        </span>
        <span className={`dsp-map-switch${prefs.autoCenter ? ' on' : ''}`}><span /></span>
      </button>
    </>
  )
}
