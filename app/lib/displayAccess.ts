import { createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

// Server only. The mobile order display (/display/<store>) is opened with a
// key the owner sets in the dashboard. Only a salted scrypt hash of it is
// stored (store_display_access, private table); signing in with the key gives
// the phone a signed token, so the key is typed once, not on every request.

export const MIN_KEY_LENGTH = 6
export const MAX_KEY_LENGTH = 64
const TOKEN_TTL_MS = 14 * 24 * 60 * 60 * 1000
const MAX_FAILED = 5
const LOCK_MS = 5 * 60 * 1000

export type AccessRow = {
  store_id: string; key_hash: string; key_salt: string; key_version: number
  failed_attempts: number; locked_until: string | null; updated_at: string
}

const COLUMNS = 'store_id, key_hash, key_salt, key_version, failed_attempts, locked_until, updated_at'

function hash(key: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(key.normalize('NFKC'), salt, 32, (err, out) => (err ? reject(err) : resolve(out))))
}

export async function makeKeyHash(key: string) {
  const salt = randomBytes(16)
  return { key_hash: (await hash(key, salt)).toString('base64'), key_salt: salt.toString('base64') }
}

async function keyMatches(key: string, row: AccessRow) {
  const given = await hash(key, Buffer.from(row.key_salt, 'base64'))
  const saved = Buffer.from(row.key_hash, 'base64')
  return given.length === saved.length && timingSafeEqual(given, saved)
}

// The signing secret is derived from the service key (like bankSecrets.ts),
// with its own label so it can't be confused with anything else.
function secret(): Buffer {
  const base = process.env.SUPABASE_SERVICE_KEY
  if (!base) throw new Error('Falta la clave de servicio')
  return Buffer.from(hkdfSync('sha256', base, 'lyte-display-access', 'display token v1', 32))
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url')

export function signToken(storeId: string, keyVersion: number): string {
  const body = b64u(JSON.stringify({ s: storeId, v: keyVersion, e: Date.now() + TOKEN_TTL_MS }))
  return `${body}.${b64u(createHmac('sha256', secret()).update(body).digest())}`
}

function readToken(token: string): { s: string; v: number; e: number } | null {
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  const expected = createHmac('sha256', secret()).update(body).digest()
  const given = Buffer.from(sig, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    return typeof p.s === 'string' && typeof p.v === 'number' && typeof p.e === 'number' ? p : null
  } catch { return null }
}

export async function loadAccess(supa: SupabaseClient, storeId: string): Promise<AccessRow | null> {
  const { data } = await supa.from('store_display_access').select(COLUMNS).eq('store_id', storeId).maybeSingle()
  return (data as AccessRow | null) ?? null
}

/** The token's store has to be this one, it must not be expired, and the owner must not have changed or removed the key since */
export async function checkToken(supa: SupabaseClient, token: string | null, storeId: string): Promise<boolean> {
  if (!token || !storeId) return false
  const p = readToken(token)
  if (!p || p.s !== storeId || p.e < Date.now()) return false
  const row = await loadAccess(supa, storeId)
  return !!row && row.key_version === p.v
}

export type LoginResult =
  | { ok: true; token: string }
  | { ok: false; reason: 'unavailable' | 'wrong' | 'locked'; waitSeconds?: number }

export async function loginWithKey(supa: SupabaseClient, storeId: string, key: string): Promise<LoginResult> {
  const row = await loadAccess(supa, storeId)
  if (!row) return { ok: false, reason: 'unavailable' }
  const now = Date.now()
  if (row.locked_until && new Date(row.locked_until).getTime() > now) {
    return { ok: false, reason: 'locked', waitSeconds: Math.ceil((new Date(row.locked_until).getTime() - now) / 1000) }
  }
  if (key.length < 1 || key.length > MAX_KEY_LENGTH || !(await keyMatches(key, row))) {
    const failed = row.failed_attempts + 1
    const lock = failed >= MAX_FAILED
    await supa.from('store_display_access')
      .update(lock ? { failed_attempts: 0, locked_until: new Date(now + LOCK_MS).toISOString() } : { failed_attempts: failed })
      .eq('store_id', storeId)
    return lock ? { ok: false, reason: 'locked', waitSeconds: LOCK_MS / 1000 } : { ok: false, reason: 'wrong' }
  }
  if (row.failed_attempts > 0 || row.locked_until) {
    await supa.from('store_display_access').update({ failed_attempts: 0, locked_until: null }).eq('store_id', storeId)
  }
  return { ok: true, token: signToken(storeId, row.key_version) }
}
