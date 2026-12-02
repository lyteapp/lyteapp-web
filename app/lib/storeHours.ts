// Whether a store is taking orders right now: closed by hand (Caja closing, a
// holiday...) or, if the store asked for it, outside its opening hours.
// Pure, shared by the storefront and the server.

export type DayHours = { open: boolean; start: string; end: string }
export type OperatingHours = Partial<Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', DayHours>>

export type CloseSettings = {
  /** closed by hand; stays closed until someone opens it again */
  storeClosed?: boolean
  /** shown to customers while closed */
  closedMessage?: string
  /** also close outside the opening hours set in Ajustes (off by default: older stores have no real hours) */
  autoClose?: boolean
}

export type OpenState = { open: true } | { open: false; reason: 'manual' | 'schedule'; message: string }

export const STORE_TIME_ZONE = 'America/Caracas'

const KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

function minutesOf(hhmm: string | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '')
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  return h > 23 || min > 59 ? null : h * 60 + min
}

/** Weekday (0 = Sunday) and minutes since midnight in the store's time zone */
export function localClock(now: Date, timeZone = STORE_TIME_ZONE): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? ''
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
  return { day: day < 0 ? 0 : day, minutes: Number(get('hour')) * 60 + Number(get('minute')) }
}

/** Is a day's window running at `minutes`? A window ending before it starts runs past midnight. */
function inWindow(h: DayHours | undefined, minutes: number, part: 'today' | 'spill'): boolean {
  if (!h?.open) return false
  const s = minutesOf(h.start), e = minutesOf(h.end)
  if (s == null || e == null) return false
  if (s === e) return part === 'today'           // same start and end: all day
  if (s < e) return part === 'today' && minutes >= s && minutes < e
  // overnight: today from `start` on, and the small hours after midnight belong to yesterday's window
  return part === 'today' ? minutes >= s : minutes < e
}

export function isWithinHours(hours: OperatingHours | null | undefined, now: Date, timeZone = STORE_TIME_ZONE): boolean {
  if (!hours) return false
  const { day, minutes } = localClock(now, timeZone)
  return inWindow(hours[KEYS[day]], minutes, 'today') || inWindow(hours[KEYS[(day + 6) % 7]], minutes, 'spill')
}

const clock12 = (hhmm: string) => {
  const m = minutesOf(hhmm) ?? 0
  const h = Math.floor(m / 60), min = m % 60
  return `${h % 12 === 0 ? 12 : h % 12}:${String(min).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`
}

/** "hoy a las 9:00 a. m." / "mañana a las ..." / "el lunes a las ..." — null if no day is open */
export function nextOpening(hours: OperatingHours | null | undefined, now: Date, timeZone = STORE_TIME_ZONE): string | null {
  if (!hours) return null
  const { day, minutes } = localClock(now, timeZone)
  for (let ahead = 0; ahead < 8; ahead++) {
    const d = (day + ahead) % 7
    const h = hours[KEYS[d]]
    const s = h?.open ? minutesOf(h.start) : null
    if (s == null) continue
    if (ahead === 0 && s <= minutes) continue
    const when = ahead === 0 ? 'hoy' : ahead === 1 ? 'mañana' : `el ${DAY_NAMES[d]}`
    return `${when} a las ${clock12(h!.start)}`
  }
  return null
}

export function storeOpenState(
  settings: CloseSettings | null | undefined,
  hours: OperatingHours | null | undefined,
  now: Date = new Date(),
  timeZone = STORE_TIME_ZONE,
): OpenState {
  const custom = settings?.closedMessage?.trim()
  if (settings?.storeClosed) {
    return { open: false, reason: 'manual', message: custom || 'Estamos cerrados por ahora. Vuelve pronto.' }
  }
  if (settings?.autoClose && !isWithinHours(hours, now, timeZone)) {
    const next = nextOpening(hours, now, timeZone)
    return { open: false, reason: 'schedule', message: custom || (next ? `Estamos cerrados. Abrimos ${next}${next.endsWith('.') ? '' : '.'}` : 'Estamos cerrados por ahora.') }
  }
  return { open: true }
}
