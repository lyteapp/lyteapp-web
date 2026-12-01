'use client'

import { useId } from 'react'
import type { ArrowId } from '../../lib/mapPrefs'

// Marks for the driver on the map. Shapes point up; the map rotates them.

export function ArrowShape({ id, accent }: { id: Exclude<ArrowId, 'photo'>; accent: string }) {
  const gid = useId()
  return (
    <svg viewBox="0 0 32 40" width="32" height="40" style={{ overflow: 'visible' }}>
      {id === 'classic' && (
        <>
          <ellipse cx="16" cy="39" rx="9" ry="2.5" fill="rgba(0,0,0,0.22)" />
          <path d="M16 2 L3 36 L16 29 Z" fill="#60A5FA" />
          <path d="M16 2 L29 36 L16 29 Z" fill="#1D4ED8" />
          <path d="M3 36 Q16 41 29 36 L16 29 Z" fill="#2563EB" />
          <line x1="16" y1="2" x2="16" y2="29" stroke="rgba(255,255,255,0.42)" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
      {(id === 'accent' || id === 'dark') && (
        <path d="M16 2 L30 37 L16 29 L2 37 Z" fill={id === 'accent' ? accent : '#0F172A'} stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" />
      )}
      {id === 'beam' && (
        <>
          <defs>
            <linearGradient id={gid} x1="0" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor={accent} stopOpacity="0.55" />
              <stop offset="1" stopColor={accent} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M16 20 L0 -8 A 32 32 0 0 1 32 -8 Z" fill={`url(#${gid})`} />
          <circle cx="16" cy="20" r="8" fill={accent} stroke="#fff" strokeWidth="3.5" />
        </>
      )}
    </svg>
  )
}

/** The driver's photo (or initial) as a round puck; it stays upright */
export function PhotoPuck({ avatar, initial, accent, size = 46 }: { avatar: string | null; initial: string; accent: string; size?: number }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%', border: '3px solid #fff', background: accent, color: '#fff',
      boxShadow: '0 3px 10px rgba(0,0,0,0.4)', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontWeight: 700, fontSize: size * 0.42,
    }}>
      {avatar
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : initial}
    </div>
  )
}

/** Triangle that circles the photo and points where the vehicle goes */
export function PhotoPointer({ accent, size = 72 }: { accent: string; size?: number }) {
  return (
    <svg viewBox="0 0 72 72" width={size} height={size} style={{ overflow: 'visible', filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.35))' }}>
      <path d="M36 2 L47 17 L25 17 Z" fill={accent} stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  )
}
