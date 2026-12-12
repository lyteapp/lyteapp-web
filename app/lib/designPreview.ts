import { createHmac, hkdfSync, timingSafeEqual } from 'crypto'

// Server only. The dashboard's preview of a store with a scheduled design (a draft) opens the
// store page with a short-lived token that says "show this store's draft": the draft is private,
// so the page can't take the owner's word for it from the address alone.

const TTL_MS = 2 * 60 * 60 * 1000

function secret(): Buffer {
  const base = process.env.SUPABASE_SERVICE_KEY
  if (!base) throw new Error('Falta la clave de servicio')
  return Buffer.from(hkdfSync('sha256', base, 'lyte-design-preview', 'design preview token v1', 32))
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url')

export function signPreview(storeId: string): string {
  const body = b64u(JSON.stringify({ s: storeId, e: Date.now() + TTL_MS }))
  return `${body}.${b64u(createHmac('sha256', secret()).update(body).digest())}`
}

export function checkPreview(token: string | null | undefined, storeId: string): boolean {
  if (!token || !storeId) return false
  try {
    const [body, sig] = token.split('.')
    if (!body || !sig) return false
    const expected = createHmac('sha256', secret()).update(body).digest()
    const given = Buffer.from(sig, 'base64url')
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    return p.s === storeId && typeof p.e === 'number' && p.e > Date.now()
  } catch { return false }
}
