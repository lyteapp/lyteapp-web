'use client'

import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// One live subscription per store, shared by every screen that asks: a counter that goes up a
// moment after any of the store's orders changes (a new order, a payment set or modified in Caja...).
// Screens put it in the dependencies of what loads their totals, so the totals follow along.
type Entry = { listeners: Set<() => void>; channel: ReturnType<typeof supabase.channel>; timer: ReturnType<typeof setTimeout> | null }
const shared = new Map<string, Entry>()

function subscribe(storeId: string, onChange: () => void) {
  let entry = shared.get(storeId)
  if (!entry) {
    const listeners = new Set<() => void>()
    const e: Entry = { listeners, timer: null, channel: supabase.channel(`orders-tick-${storeId}`) }
    const fire = () => {
      if (e.timer) clearTimeout(e.timer)
      // changes come in bursts (a mixed payment touches several fields): one reload for all
      e.timer = setTimeout(() => listeners.forEach(l => l()), 700)
    }
    e.channel.on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `store_id=eq.${storeId}` }, fire).subscribe()
    shared.set(storeId, e)
    entry = e
  }
  entry.listeners.add(onChange)
  return () => {
    const e = shared.get(storeId)
    if (!e) return
    e.listeners.delete(onChange)
    if (e.listeners.size === 0) {
      if (e.timer) clearTimeout(e.timer)
      supabase.removeChannel(e.channel)
      shared.delete(storeId)
    }
  }
}

export function useOrdersTick(storeId: string | null | undefined): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!storeId) return
    const bump = () => setTick(n => n + 1)
    const off = subscribe(storeId, bump)
    // in case the live connection drops without telling
    const iv = setInterval(bump, 120_000)
    return () => { off(); clearInterval(iv) }
  }, [storeId])
  return tick
}
