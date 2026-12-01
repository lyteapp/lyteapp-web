'use client'

import { useRef, useState } from 'react'

const THUMB = 44
const PAD = 4
// how far along the track counts as "done"
const DONE_AT = 0.9

export default function SlideToConfirm({ label, disabled, onConfirm }: {
  label: string
  disabled?: boolean
  onConfirm: () => void
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const grab = useRef<number | null>(null)
  const [x, setX] = useState(0)
  const [range, setRange] = useState(0)
  const [dragging, setDragging] = useState(false)

  const maxX = () => Math.max(0, (trackRef.current?.clientWidth ?? 0) - THUMB - PAD * 2)

  function down(e: React.PointerEvent<HTMLButtonElement>) {
    if (disabled) return
    e.currentTarget.setPointerCapture(e.pointerId)
    grab.current = e.clientX - x
    setRange(maxX())
    setDragging(true)
  }
  function move(e: React.PointerEvent<HTMLButtonElement>) {
    if (grab.current == null) return
    setX(Math.max(0, Math.min(maxX(), e.clientX - grab.current)))
  }
  function release(confirm: boolean) {
    if (grab.current == null) return
    grab.current = null
    setDragging(false)
    const max = maxX()
    setX(0)
    if (confirm && max > 0 && x >= max * DONE_AT) onConfirm()
  }

  const progress = range > 0 ? x / range : 0

  return (
    <div ref={trackRef} className={`dsp-slide${disabled ? ' disabled' : ''}`}>
      <div className="dsp-slide-fill" style={{ width: x + THUMB + PAD * 2, transition: dragging ? 'none' : undefined }} />
      <span className="dsp-slide-label" style={{ opacity: Math.max(0, 1 - progress * 1.6) }}>{label}</span>
      <button
        type="button"
        className="dsp-slide-thumb"
        style={{ transform: `translateX(${x}px)`, transition: dragging ? 'none' : undefined }}
        aria-label={label}
        disabled={disabled}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => release(true)}
        onPointerCancel={() => release(false)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!disabled) onConfirm() } }}
      >
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" width="22" height="22">
          <path d="M5 5l5 5-5 5M11 5l5 5-5 5" />
        </svg>
      </button>
    </div>
  )
}
