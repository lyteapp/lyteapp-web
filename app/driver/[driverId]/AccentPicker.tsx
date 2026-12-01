'use client'

import { normalizeHex } from '../../lib/accent'

const PRESETS = ['#7C3AED', '#2563EB', '#0891B2', '#16A34A', '#F59E0B', '#EA580C', '#DC2626', '#DB2777', '#0F172A']

// Accent choice for the driver app: the store's color, a few presets or any color
export default function AccentPicker({ accent, storeAccent, usingStore, onChange }: {
  accent: string
  storeAccent: string
  /** true while the store's color is the one in use */
  usingStore: boolean
  /** null = back to the store's color */
  onChange: (hex: string | null) => void
}) {
  const swatches = PRESETS.filter(p => p !== storeAccent)
  return (
    <div>
      <div className="dsp-contact-lbl">Color de la app</div>
      <div className="dsp-accent-row">
        <button
          type="button"
          className={`dsp-accent-sw store${usingStore ? ' on' : ''}`}
          style={{ background: storeAccent }}
          aria-label="Color de la tienda"
          aria-pressed={usingStore}
          onClick={() => onChange(null)}
        />
        {swatches.map(c => (
          <button
            key={c}
            type="button"
            className={`dsp-accent-sw${!usingStore && accent === c ? ' on' : ''}`}
            style={{ background: c }}
            aria-label={`Color ${c}`}
            aria-pressed={!usingStore && accent === c}
            onClick={() => onChange(c)}
          />
        ))}
        <label className="dsp-accent-sw custom" aria-label="Elegir otro color">
          <input type="color" value={accent} onChange={e => { const h = normalizeHex(e.target.value); if (h) onChange(h) }} />
        </label>
      </div>
      <div className="dsp-accent-hint">
        {usingStore ? 'Estás usando el color de la tienda.' : 'Color personalizado.'}
        {!usingStore && <button type="button" className="dsp-accent-reset" onClick={() => onChange(null)}>Usar el de la tienda</button>}
      </div>
    </div>
  )
}
