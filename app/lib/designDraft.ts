'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

// Scheduled design changes (see the store_design_drafts migration). A store with a draft keeps what the
// design tools change in the draft instead of on the store, until it is published (at its date, or by
// hand). A store with no draft is untouched: the tools save straight to it, as they always did.

export const DESIGN_KEYS = ['template', 'brand_color', 'template_config', 'logo_url', 'banner_url'] as const
const isDesignKey = (k: string) => (DESIGN_KEYS as readonly string[]).includes(k)

export type Draft = { patch: Record<string, unknown>; publish_at: string | null; updated_at: string }

const CHANGED = 'lyte-design-draft-changed'
const announce = () => { try { window.dispatchEvent(new Event(CHANGED)) } catch { /* not in a browser */ } }

export async function fetchDraft(storeId: string): Promise<Draft | null> {
  const { data } = await supabase.from('store_design_drafts').select('patch, publish_at, updated_at').eq('store_id', storeId).maybeSingle()
  return data ? { patch: (data.patch ?? {}) as Record<string, unknown>, publish_at: data.publish_at, updated_at: data.updated_at } : null
}

export async function startDraft(storeId: string): Promise<string | null> {
  const { error } = await supabase.from('store_design_drafts').upsert({ store_id: storeId }, { onConflict: 'store_id', ignoreDuplicates: true })
  announce()
  return error?.message ?? null
}

export async function setPublishAt(storeId: string, iso: string | null): Promise<string | null> {
  const { error } = await supabase.from('store_design_drafts').update({ publish_at: iso, updated_at: new Date().toISOString() }).eq('store_id', storeId)
  announce()
  return error?.message ?? null
}

export async function publishDraft(storeId: string): Promise<string | null> {
  const { error } = await supabase.rpc('publish_store_design', { p_store: storeId, p_force: true })
  announce()
  return error?.message ?? null
}

export async function discardDraft(storeId: string): Promise<string | null> {
  const { error } = await supabase.from('store_design_drafts').delete().eq('store_id', storeId)
  announce()
  return error?.message ?? null
}

async function saveToDraft(storeId: string, draft: Draft, patch: Record<string, unknown>) {
  const { error } = await supabase.from('store_design_drafts')
    .update({ patch: { ...draft.patch, ...patch }, updated_at: new Date().toISOString() }).eq('store_id', storeId)
  return error
}

// What the editors see of a store row: the live values, with the draft's over them for the design columns asked for
function overlay(row: Record<string, unknown>, patch: Record<string, unknown>) {
  const out = { ...row }
  for (const k of DESIGN_KEYS) if (k in patch && k in out) out[k] = patch[k]
  return out
}

/* eslint-disable @typescript-eslint/no-explicit-any */
// The Supabase client for the design tools: identical, except that reading a store by id shows the draft's
// values over the live ones and updating a store's design columns goes to the draft while there is one.
// (Everything else — other tables, storage, auth, the store's non-design columns — is untouched.)
export const designSupabase: typeof supabase = new Proxy(supabase, {
  get(target, prop) {
    const value = (target as any)[prop]
    if (prop !== 'from') return typeof value === 'function' ? value.bind(target) : value
    return (table: string) => {
      const builder: any = target.from(table)
      if (table !== 'stores') return builder

      const select = builder.select.bind(builder)
      builder.select = (...args: unknown[]) => {
        const q: any = select(...args)
        const eq = q.eq.bind(q)
        q.eq = (col: string, val: string) => {
          const r: any = eq(col, val)
          if (col === 'id' && typeof r.maybeSingle === 'function') {
            const maybe = r.maybeSingle.bind(r)
            r.maybeSingle = async () => {
              const res = await maybe()
              if (!res.data) return res
              const d = await fetchDraft(val)
              return d ? { ...res, data: overlay(res.data, d.patch) } : res
            }
          }
          return r
        }
        return q
      }

      const update = builder.update.bind(builder)
      builder.update = (patch: Record<string, unknown>) => {
        const q: any = update(patch)
        const eq = q.eq.bind(q)
        const design = Object.fromEntries(Object.entries(patch).filter(([k]) => isDesignKey(k)))
        if (!Object.keys(design).length) return q
        q.eq = (col: string, val: string) => {
          if (col !== 'id') return eq(col, val)
          return (async () => {
            const d = await fetchDraft(val)
            if (!d) return eq(col, val)
            const live = Object.fromEntries(Object.entries(patch).filter(([k]) => !isDesignKey(k)))
            const liveRes: any = Object.keys(live).length ? await target.from('stores').update(live).eq('id', val) : { error: null }
            const error = (await saveToDraft(val, d, design)) ?? liveRes.error
            return { data: null, error, status: error ? 400 : 204, statusText: '', count: null }
          })()
        }
        return q
      }
      return builder
    }
  },
})
/* eslint-enable @typescript-eslint/no-explicit-any */

export function useDesignDraft(storeId: string | null) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loaded, setLoaded] = useState(false)
  const reload = useCallback(async () => {
    if (!storeId) return
    setDraft(await fetchDraft(storeId))
    setLoaded(true)
  }, [storeId])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload()
    window.addEventListener(CHANGED, reload)
    return () => window.removeEventListener(CHANGED, reload)
  }, [reload])
  return { draft, loaded, reload }
}

// The token the store page needs to show the draft in the dashboard's previews ('' while there is no draft).
// Renewed before it expires (it lasts two hours).
export function useDraftPreviewParam(storeId: string | null): string {
  const { draft } = useDesignDraft(storeId)
  const [token, setToken] = useState('')
  const active = !!draft
  useEffect(() => {
    if (!storeId || !active) { setToken(''); return }
    let gone = false
    const get = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`/api/design-preview?storeId=${storeId}`, { headers: { Authorization: `Bearer ${session?.access_token ?? ''}` }, cache: 'no-store' }).catch(() => null)
      const json = res?.ok ? await res.json().catch(() => null) : null
      if (!gone && json?.token) setToken(json.token)
    }
    get()
    const again = setInterval(get, 90 * 60 * 1000)
    return () => { gone = true; clearInterval(again) }
  }, [storeId, active])
  return token ? `&dt=${encodeURIComponent(token)}` : ''
}
