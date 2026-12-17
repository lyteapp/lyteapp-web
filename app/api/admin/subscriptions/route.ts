import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { adminFromRequest, errorMessage } from '../../../lib/adminAuth'

const PLANS = ['free', 'starter', 'pro', 'business']
const STATUSES = ['active', 'disabled', 'suspended']
const METHODS = ['Pago Móvil', 'Transferencia', 'Zelle', 'Zinli', 'Binance / USDT', 'Efectivo', 'Otro']

const db = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { auth: { persistSession: false } },
)

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '') || null
const money = (v: unknown) => {
  if (v === '' || v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 && n <= 100_000 ? Math.round(n * 100) / 100 : undefined
}
const day = (d: Date) => d.toISOString().slice(0, 10)

/** A date plus whole months, keeping the day of the month (the 31st lands on the last day of a shorter month) */
function addMonths(date: string, months: number) {
  const d = new Date(`${date}T00:00:00Z`)
  const dom = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(dom, last))
  return day(d)
}

// Today in Caracas (the platform's day)
const caracasToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

export async function GET(req: NextRequest) {
  try {
    const admin = await adminFromRequest(req)
    if ('status' in admin) return NextResponse.json({ error: admin.status === 401 ? 'No autorizado' : 'No tienes acceso a este panel', email: admin.email }, { status: admin.status })
    const supa = db()

    // one store's payments, on demand
    const paymentsOf = req.nextUrl.searchParams.get('payments')
    if (paymentsOf) {
      const { data, error } = await supa.from('subscription_payments')
        .select('id, paid_at, amount_usd, method, reference, months, period_from, period_to, note, created_by, created_at')
        .eq('store_id', paymentsOf).order('paid_at', { ascending: false }).order('created_at', { ascending: false }).limit(50)
      if (error) throw error
      return NextResponse.json({ payments: data ?? [] })
    }

    const users: { id: string; email?: string; last_sign_in_at?: string | null }[] = []
    for (let page = 1; page <= 10; page++) {
      const { data, error } = await supa.auth.admin.listUsers({ page, perPage: 1000 })
      if (error) throw error
      users.push(...data.users)
      if (data.users.length < 1000) break
    }
    const userById = new Map(users.map(u => [u.id, u]))

    const since14 = day(new Date(Date.now() - 14 * 86_400_000))
    const [{ data: stores, error: sErr }, { data: subs, error: subErr }, { data: metrics, error: mErr }, { data: seen }, { data: days }, { data: lastPays }] = await Promise.all([
      supa.from('stores').select('id, name, slug, owner_id, created_at').order('created_at', { ascending: false }),
      supa.from('store_subscriptions').select('*'),
      supa.rpc('admin_store_metrics'),
      supa.from('store_activity').select('store_id, last_seen_at'),
      supa.from('store_activity_days').select('store_id, day').gte('day', since14),
      supa.from('subscription_payments').select('store_id, paid_at, amount_usd, method, reference').order('paid_at', { ascending: false }).limit(5000),
    ])
    if (sErr) throw sErr
    if (subErr) throw subErr
    if (mErr) throw mErr

    const subOf = new Map((subs ?? []).map(s => [s.store_id, s]))
    const metricOf = new Map((metrics ?? []).map((m: { store_id: string }) => [m.store_id, m]))
    const seenOf = new Map((seen ?? []).map(s => [s.store_id, s.last_seen_at as string]))
    const daysOf = new Map<string, number>()
    for (const d of days ?? []) daysOf.set(d.store_id, (daysOf.get(d.store_id) ?? 0) + 1)
    const lastPayOf = new Map<string, { paid_at: string; amount_usd: number | null; method: string | null; reference: string | null }>()
    for (const p of lastPays ?? []) if (!lastPayOf.has(p.store_id)) lastPayOf.set(p.store_id, p)

    const out = (stores ?? []).map(s => {
      const sub = subOf.get(s.id)
      const m = (metricOf.get(s.id) ?? {}) as Record<string, number | string | null>
      const owner = userById.get(s.owner_id)
      const num = (k: string) => Number(m[k] ?? 0)
      // a store younger than 30 days is averaged over the days it has existed
      const ageDays = Math.max(1, Math.min(30, Math.ceil((Date.now() - new Date(s.created_at).getTime()) / 86_400_000)))
      return {
        id: s.id, name: s.name, slug: s.slug, created_at: s.created_at,
        owner_email: owner?.email ?? null,
        owner_last_sign_in: owner?.last_sign_in_at ?? null,
        last_seen_at: seenOf.get(s.id) ?? null,
        active_days_14: daysOf.get(s.id) ?? 0,
        sub: {
          plan: sub?.plan ?? 'free', status: sub?.status ?? 'active', started_at: sub?.started_at ?? s.created_at.slice(0, 10),
          next_due_at: sub?.next_due_at ?? null, payment_ref: sub?.payment_ref ?? null, last_paid_at: sub?.last_paid_at ?? null,
          price_usd: sub?.price_usd == null ? null : Number(sub.price_usd), notes: sub?.notes ?? null,
        },
        last_payment: lastPayOf.get(s.id) ?? null,
        metrics: {
          orders_today: num('orders_today'), orders_7d: num('orders_7d'), orders_30d: num('orders_30d'), orders_total: num('orders_total'),
          revenue_today: num('revenue_today'), revenue_7d: num('revenue_7d'), revenue_30d: num('revenue_30d'),
          avg_daily_revenue: Math.round((num('revenue_30d') / ageDays) * 100) / 100,
          avg_daily_orders: Math.round((num('orders_30d') / ageDays) * 10) / 10,
          last_order_at: (m.last_order_at as string | null) ?? null,
        },
      }
    })
    return NextResponse.json({ today: caracasToday(), stores: out })
  } catch (err) {
    return NextResponse.json({ error: errorMessage(err) }, { status: 500 })
  }
}

// Edit a store's subscription (PATCH) or register a payment received (POST)
async function authorized(req: NextRequest) {
  const admin = await adminFromRequest(req)
  if ('status' in admin) return { error: NextResponse.json({ error: admin.status === 401 ? 'No autorizado' : 'No tienes acceso a este panel' }, { status: admin.status }) }
  return { email: admin.email }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await authorized(req)
    if ('error' in auth) return auth.error
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    const storeId = typeof body?.storeId === 'string' ? body.storeId : ''
    if (!body || !storeId) return NextResponse.json({ error: 'Falta la tienda' }, { status: 400 })

    const update: Record<string, unknown> = { updated_at: new Date().toISOString(), updated_by: auth.email }
    if ('plan' in body) {
      if (typeof body.plan !== 'string' || !PLANS.includes(body.plan)) return NextResponse.json({ error: 'Plan inválido' }, { status: 400 })
      update.plan = body.plan
    }
    if ('status' in body) {
      if (typeof body.status !== 'string' || !STATUSES.includes(body.status)) return NextResponse.json({ error: 'Estado inválido' }, { status: 400 })
      update.status = body.status
    }
    if ('started_at' in body) {
      if (!isDate(body.started_at)) return NextResponse.json({ error: 'Fecha de inicio inválida' }, { status: 400 })
      update.started_at = body.started_at
    }
    if ('next_due_at' in body) {
      if (body.next_due_at !== null && body.next_due_at !== '' && !isDate(body.next_due_at)) return NextResponse.json({ error: 'Fecha de vencimiento inválida' }, { status: 400 })
      update.next_due_at = body.next_due_at || null
    }
    if ('payment_ref' in body) update.payment_ref = text(body.payment_ref, 120)
    if ('notes' in body) update.notes = text(body.notes, 500)
    if ('price_usd' in body) {
      const p = money(body.price_usd)
      if (p === undefined) return NextResponse.json({ error: 'Precio inválido' }, { status: 400 })
      update.price_usd = p
    }

    const { data, error } = await db().from('store_subscriptions').upsert({ store_id: storeId, ...update }, { onConflict: 'store_id' }).select('*').single()
    if (error) throw error
    return NextResponse.json({ ok: true, sub: data })
  } catch (err) {
    return NextResponse.json({ error: errorMessage(err) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authorized(req)
    if ('error' in auth) return auth.error
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    const storeId = typeof body?.storeId === 'string' ? body.storeId : ''
    if (!body || !storeId || body.action !== 'payment') return NextResponse.json({ error: 'Pedido inválido' }, { status: 400 })

    const months = Number(body.months ?? 1)
    if (!Number.isInteger(months) || months < 1 || months > 24) return NextResponse.json({ error: 'Los meses van de 1 a 24' }, { status: 400 })
    const amount = money(body.amount)
    if (amount === undefined) return NextResponse.json({ error: 'Monto inválido' }, { status: 400 })
    const method = typeof body.method === 'string' && METHODS.includes(body.method) ? body.method : null
    const reference = text(body.reference, 120)
    if (!reference) return NextResponse.json({ error: 'Escribe la referencia del pago' }, { status: 400 })
    const paidAt = body.paid_at === undefined || body.paid_at === '' ? caracasToday() : body.paid_at
    if (!isDate(paidAt)) return NextResponse.json({ error: 'Fecha de pago inválida' }, { status: 400 })

    const supa = db()
    const { data: sub } = await supa.from('store_subscriptions').select('next_due_at').eq('store_id', storeId).maybeSingle()
    // it extends from the due date when that is still ahead, else from the day it was paid
    const from = sub?.next_due_at && sub.next_due_at > paidAt ? sub.next_due_at : paidAt
    const to = addMonths(from, months)

    const { error: payErr } = await supa.from('subscription_payments').insert({
      store_id: storeId, paid_at: paidAt, amount_usd: amount, method, reference, months,
      period_from: from, period_to: to, note: text(body.note, 300), created_by: auth.email,
    })
    if (payErr) throw payErr
    const { data, error } = await supa.from('store_subscriptions').upsert({
      store_id: storeId, status: 'active', payment_ref: reference, last_paid_at: paidAt, next_due_at: to,
      updated_at: new Date().toISOString(), updated_by: auth.email,
    }, { onConflict: 'store_id' }).select('*').single()
    if (error) throw error
    return NextResponse.json({ ok: true, sub: data })
  } catch (err) {
    return NextResponse.json({ error: errorMessage(err) }, { status: 500 })
  }
}
