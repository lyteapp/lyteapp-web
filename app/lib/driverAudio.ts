// Sounds and voice for the driver app: short tones made on the spot (no sound
// files) and the browser's own Spanish speech. Browsers only let a page make
// sound after a touch, so `unlockAudio` runs on the first one.
import { getSoundPrefs } from './soundPrefs'

export type SoundKind = 'newOrder' | 'assigned' | 'delivered' | 'reroute' | 'arrive' | 'on'
type Channel = 'gps' | 'orders'

const CHANNEL: Record<SoundKind, Channel> = {
  newOrder: 'orders', assigned: 'orders', delivered: 'orders',
  reroute: 'gps', arrive: 'gps', on: 'gps',
}

// [frequency Hz, start s, length s]
const TONES: Record<SoundKind, [number, number, number][]> = {
  newOrder:  [[784, 0, 0.16], [988, 0.14, 0.16], [1319, 0.28, 0.3], [784, 0.8, 0.16], [988, 0.94, 0.16], [1319, 1.08, 0.3]],
  assigned:  [[660, 0, 0.16], [990, 0.15, 0.16], [1320, 0.3, 0.3]],
  delivered: [[659, 0, 0.14], [880, 0.12, 0.14], [1319, 0.26, 0.32]],
  reroute:   [[740, 0, 0.16], [587, 0.17, 0.26]],
  arrive:    [[523, 0, 0.14], [659, 0.14, 0.14], [784, 0.28, 0.14], [1047, 0.42, 0.36]],
  on:        [[880, 0, 0.12]],
}

let ctx: AudioContext | null = null

function audioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    try { ctx = new AC() } catch { return null }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  return ctx
}

function allowed(channel: Channel) {
  const p = getSoundPrefs()
  return channel === 'gps' ? p.gpsSound : p.orderSound
}

export function playSound(kind: SoundKind) {
  if (!allowed(CHANNEL[kind])) return
  const c = audioCtx()
  if (!c) return
  const now = c.currentTime
  for (const [f, at, len] of TONES[kind]) {
    const o = c.createOscillator()
    const g = c.createGain()
    o.type = 'sine'
    o.frequency.value = f
    g.gain.setValueAtTime(0.0001, now + at)
    g.gain.exponentialRampToValueAtTime(0.4, now + at + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, now + at + len)
    o.connect(g).connect(c.destination)
    o.start(now + at)
    o.stop(now + at + len + 0.02)
  }
}

function spanishVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices()
  const norm = (l: string) => l.replace('_', '-').toLowerCase()
  for (const want of ['es-ve', 'es-419', 'es-us', 'es-mx', 'es-co', 'es-ar', 'es-es']) {
    const v = voices.find(x => norm(x.lang) === want)
    if (v) return v
  }
  return voices.find(x => norm(x.lang).startsWith('es')) ?? null
}

/** Says `text` out loud; the newest message wins over one still being read */
export function say(text: string, channel: Channel = 'gps') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !allowed(channel)) return
  const synth = window.speechSynthesis
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  const v = spanishVoice()
  if (v) u.voice = v
  u.lang = v?.lang ?? 'es-VE'
  u.rate = 1
  synth.speak(u)
}

export function stopSpeaking() {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel()
}

/** Call from a touch: lets the page make sound and speak afterwards */
export function unlockAudio() {
  audioCtx()
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.getVoices()
    const u = new SpeechSynthesisUtterance(' ')
    u.volume = 0
    window.speechSynthesis.speak(u)
  }
}
