'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from './auth'
import { useDashboardStore } from './DashboardStoreProvider'
import { storeOpenState, type CloseSettings, type OperatingHours } from './storeHours'

// What all of an owner's sedes (stores and branches) sell, side by side: shared by the global dashboard
// page and the home widget. The numbers come from the owner_* functions of the database, which only
// ever look at the caller's own stores.

export type Period = 1 | 7 | 30
export type DayRow = { store_id: string; day: string; orders: number; sold: number }
type Live = { store_id: string; in_queue: number; last_order_at: string | null }
type StoreInfo = { id: string; store_currency: string | null; checkout_settings: CloseSettings | null; operating_hours: OperatingHours | null }

export const SEDE_COLORS = ['#1C1B3A', '#9AB7FD', '#34336B', '#F59E0B', '#10B981', '#EF4444', '#8B5CF6', '#0EA5E9']
const SYMBOL: Record<string, string> = { USD: '$', EUR: '€' }
export const currencySymbol = (cur: string) => SYMBOL[cur] ?? `${cur} `

export const caracasToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
export const fmtMoney = (cur: string, n: number, locale = 'es') => `${currencySymbol(cur)}${n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const agoText = (iso: string | null) => {
  if (!iso) return 'sin pedidos'
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000)
  if (m < 1) return 'ahora'
  if (m < 60) return `hace ${m} min`
  const h = Math.floor(m / 60)
  return h < 24 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} d`
}

export function useSedes(period: Period, refreshMs = 0) {
  const { user } = useAuth()
  const { stores, loading: storesLoading } = useDashboardStore()
  const [rows, setRows] = useState<DayRow[] | null>(null)
  const [live, setLive] = useState<Live[]>([])
  const [info, setInfo] = useState<StoreInfo[]>([])
  const [error, setError] = useState('')
  const userId = user?.id

  const load = useCallback(async () => {
    if (!userId) return
    const [sales, status, meta] = await Promise.all([
      supabase.rpc('owner_sales_by_day', { p_days: 30 }),
      supabase.rpc('owner_live_status'),
      supabase.from('stores').select('id, store_currency, checkout_settings, operating_hours').eq('owner_id', userId),
    ])
    if (sales.error) { setError('No se pudieron cargar las ventas'); return }
    setError('')
    setRows((sales.data ?? []).map((r: DayRow) => ({ ...r, sold: Number(r.sold), orders: Number(r.orders) })))
    setLive((status.data ?? []) as Live[])
    setInfo((meta.data ?? []) as StoreInfo[])
  }, [userId])

  useEffect(() => {
    if (storesLoading) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    if (!refreshMs) return
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, refreshMs)
    return () => clearInterval(t)
  }, [storesLoading, load, refreshMs])

  const today = caracasToday()
  const days = useMemo(() => Array.from({ length: period }, (_, i) => shiftDay(today, i - (period - 1))), [today, period])

  const sedes = useMemo(() => {
    const infoOf = new Map(info.map(i => [i.id, i]))
    const liveOf = new Map(live.map(l => [l.store_id, l]))
    const inPeriod = (rows ?? []).filter(r => days.includes(String(r.day).slice(0, 10)))
    return stores.map((s, idx) => {
      const mine = inPeriod.filter(r => r.store_id === s.id)
      const i = infoOf.get(s.id)
      const orders = mine.reduce((a, r) => a + r.orders, 0)
      const sold = mine.reduce((a, r) => a + r.sold, 0)
      return {
        ...s, color: SEDE_COLORS[idx % SEDE_COLORS.length],
        currency: i?.store_currency ?? 'USD',
        open: i ? storeOpenState(i.checkout_settings, i.operating_hours).open : true,
        orders, sold, ticket: orders ? sold / orders : 0,
        inQueue: liveOf.get(s.id)?.in_queue ?? 0, lastOrder: liveOf.get(s.id)?.last_order_at ?? null,
        parent: s.parent_store_id ? stores.find(p => p.id === s.parent_store_id)?.name ?? null : null,
      }
    }).sort((a, b) => b.sold - a.sold)
  }, [stores, info, live, rows, days])

  // totals by currency: sedes in different currencies are never added together
  const totals = useMemo(() => {
    const by = new Map<string, { sold: number; orders: number }>()
    for (const s of sedes) {
      const t = by.get(s.currency) ?? { sold: 0, orders: 0 }
      t.sold += s.sold; t.orders += s.orders
      by.set(s.currency, t)
    }
    return by
  }, [sedes])

  return {
    stores, sedes, totals, rows, days, today, error,
    loading: storesLoading || (!rows && !error),
    orderTotal: sedes.reduce((a, s) => a + s.orders, 0),
    queueTotal: sedes.reduce((a, s) => a + s.inQueue, 0),
    openCount: sedes.filter(s => s.open).length,
  }
}
