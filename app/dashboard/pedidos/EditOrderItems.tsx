'use client'

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../../lib/supabase'

// Edit what the customer picked on each product of an order already placed (an ingredient, a size,
// an extra, a note). The price is worked out again from the product's options; the server checks it all.

type Choice = { value: string; price?: number }
type Group = { label: string; choices: (Choice | string)[]; min?: number; max?: number }
type Additional = { name: string; price: number }
type ProductOptions = { variables?: Group[]; additionals?: Additional[]; colors?: string[]; colorVariants?: { label: string }[] }
export type EditableSelected = { variables?: Record<string, string[] | string>; color?: string; additionals?: { name: string; price: number }[]; notes?: string; promo?: string }
export type EditableItem = {
  id: string; product_id?: string | null; product_name: string; product_price: number
  quantity: number; subtotal: number; selected_options?: EditableSelected | null
}
export type EditResult = { total: number; items: { id: string; selected_options: EditableSelected | null; subtotal: number }[] }

type Draft = { variables: Record<string, string[]>; color: string; adds: string[]; notes: string }

const cents = (n: number) => Math.round(Number(n) * 100)
const arr = (v: string | string[] | undefined) => (!v ? [] : Array.isArray(v) ? v : [v]).filter(Boolean)
const choiceOf = (c: Choice | string): Choice => (typeof c === 'string' ? { value: c, price: 0 } : c)
const bounds = (g: Group) => {
  const max = g.max && g.max > 0 ? Math.floor(g.max) : 1
  const min = g.min && g.min > 0 ? Math.min(Math.floor(g.min), max) : 0
  return { min, max }
}
const money = (n: number) => `$${n.toFixed(2)}`

export default function EditOrderItems({ order, onClose, onSaved }: {
  order: { id: string; order_number?: number | null; total: number; items: EditableItem[]; paid: boolean }
  onClose: () => void
  onSaved: (r: EditResult) => void
}) {
  const [defs, setDefs] = useState<Record<string, ProductOptions> | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(order.items.map(i => [i.id, {
    variables: Object.fromEntries(Object.entries(i.selected_options?.variables ?? {}).map(([k, v]) => [k, arr(v)])),
    color: i.selected_options?.color ?? '',
    adds: (i.selected_options?.additionals ?? []).map(a => a.name),
    notes: i.selected_options?.notes ?? '',
  }])))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const ids = [...new Set(order.items.map(i => i.product_id).filter((x): x is string => !!x))]
    let alive = true
    ;(async () => {
      const { data } = ids.length ? await supabase.from('products').select('id, options').in('id', ids) : { data: [] }
      if (alive) setDefs(Object.fromEntries((data ?? []).map(p => [p.id as string, (p.options ?? {}) as ProductOptions])))
    })()
    return () => { alive = false }
  }, [order.items])

  // the new price of each line, as the server will work it out
  const lines = useMemo(() => order.items.map(item => {
    const opts = item.product_id ? defs?.[item.product_id] : undefined
    const d = drafts[item.id]
    if (!opts || !d) return { subtotal: item.subtotal, ok: true }
    const variablePrice = (opts.variables ?? []).reduce((sum, g) => sum + (d.variables[g.label] ?? []).reduce((s, v) => s + (g.choices.map(choiceOf).find(c => c.value === v)?.price ?? 0), 0), 0)
    const addsPrice = (opts.additionals ?? []).filter(a => d.adds.includes(a.name)).reduce((s, a) => s + Number(a.price || 0), 0)
    const missing = (opts.variables ?? []).find(g => {
      const { min } = bounds(g)
      const had = arr(item.selected_options?.variables?.[g.label]).length > 0
      const n = (d.variables[g.label] ?? []).length
      return n < min && (had || n > 0)
    })
    return { subtotal: item.selected_options?.promo ? 0 : ((cents(item.product_price) + cents(variablePrice + addsPrice)) * item.quantity) / 100, ok: !missing, missing: missing?.label }
  }), [order.items, defs, drafts])

  const delta = lines.reduce((a, l, i) => a + cents(l.subtotal) - cents(order.items[i].subtotal), 0)
  const newTotal = (cents(order.total) + delta) / 100
  const blocked = order.paid && delta !== 0
  const invalid = lines.find(l => !l.ok)
  const changed = order.items.some(item => {
    const d = drafts[item.id]
    const now = JSON.stringify([Object.entries(d.variables).filter(([, v]) => v.length).sort(), d.color, [...d.adds].sort(), d.notes.trim()])
    const was = JSON.stringify([Object.entries(item.selected_options?.variables ?? {}).map(([k, v]) => [k, arr(v)]).filter(([, v]) => v.length).sort(), item.selected_options?.color ?? '', (item.selected_options?.additionals ?? []).map(a => a.name).sort(), (item.selected_options?.notes ?? '').trim()])
    return now !== was
  })

  function setDraft(id: string, patch: Partial<Draft>) {
    setDrafts(d => ({ ...d, [id]: { ...d[id], ...patch } }))
  }
  function toggleVar(id: string, g: Group, value: string) {
    const { max } = bounds(g)
    const cur = drafts[id].variables[g.label] ?? []
    let next: string[]
    if (max <= 1) next = cur[0] === value ? [] : [value]
    else if (cur.includes(value)) next = cur.filter(x => x !== value)
    else if (cur.length >= max) return
    else next = [...cur, value]
    setDraft(id, { variables: { ...drafts[id].variables, [g.label]: next } })
  }

  async function save() {
    setSaving(true); setError('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setError('Tu sesión venció. Vuelve a entrar.'); return }
      const res = await fetch('/api/order-edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          orderId: order.id,
          items: order.items.map(i => {
            const d = drafts[i.id]
            return { id: i.id, selected_options: { variables: d.variables, color: d.color, additionals: d.adds.map(name => ({ name })), notes: d.notes } }
          }),
        }),
      })
      const json = await res.json().catch(() => ({})) as Partial<EditResult> & { error?: string }
      if (!res.ok) { setError(json.error ?? 'No se pudo guardar el cambio'); return }
      onSaved({ total: json.total ?? newTotal, items: json.items ?? [] })
    } catch {
      setError('Error de conexión. Intenta de nuevo.')
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div className="pd-modal-overlay" onClick={() => { if (!saving) onClose() }}>
      <div className="pd-modal pd-edit-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="Editar pedido">
        <div className="pd-modal-header">
          <div>
            <div className="pd-modal-title">Editar pedido #{order.order_number ?? order.id.slice(0, 8).toUpperCase()}</div>
            <div className="pd-modal-desc">Cambia lo que el cliente eligió en cada producto. El precio se recalcula solo.</div>
          </div>
          <button className="pd-modal-x" onClick={onClose} disabled={saving} aria-label="Cerrar">
            <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16"><path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" /></svg>
          </button>
        </div>

        <div className="pd-edit-body">
          {defs === null ? <div className="pd-edit-hint">Cargando opciones…</div> : order.items.map((item, idx) => {
            const opts = item.product_id ? defs[item.product_id] : undefined
            const d = drafts[item.id]
            const colors = opts ? [...(opts.colorVariants ?? []).map(c => c.label), ...(opts.colors ?? [])] : []
            return (
              <div key={item.id} className="pd-edit-item">
                <div className="pd-edit-item-head">
                  <span className="pd-edit-qty">{item.quantity}×</span>
                  <span className="pd-edit-name">{item.product_name}</span>
                  <span className="pd-edit-price">{money(lines[idx].subtotal)}</span>
                </div>
                {!opts ? (
                  <div className="pd-edit-hint">Este producto ya no existe, así que no se puede editar.</div>
                ) : (
                  <>
                    {(opts.variables ?? []).map(g => {
                      const { min, max } = bounds(g)
                      const picked = d.variables[g.label] ?? []
                      return (
                        <div key={g.label} className="pd-edit-group">
                          <div className="pd-edit-label">{g.label}<span>{max > 1 ? ` · hasta ${max}` : ''}{min > 0 ? ` · mínimo ${min}` : ''}</span></div>
                          <div className="pd-edit-chips">
                            {g.choices.map(c => {
                              const ch = choiceOf(c)
                              const on = picked.includes(ch.value)
                              return (
                                <button key={ch.value} type="button" className={`pd-edit-chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggleVar(item.id, g, ch.value)}>
                                  {ch.value}{ch.price ? ` +${money(Number(ch.price))}` : ''}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })}
                    {colors.length > 0 && (
                      <div className="pd-edit-group">
                        <div className="pd-edit-label">Color</div>
                        <div className="pd-edit-chips">
                          {colors.map(c => (
                            <button key={c} type="button" className={`pd-edit-chip${d.color === c ? ' on' : ''}`} aria-pressed={d.color === c} onClick={() => setDraft(item.id, { color: d.color === c ? '' : c })}>{c}</button>
                          ))}
                        </div>
                      </div>
                    )}
                    {(opts.additionals ?? []).length > 0 && (
                      <div className="pd-edit-group">
                        <div className="pd-edit-label">Extras</div>
                        <div className="pd-edit-chips">
                          {(opts.additionals ?? []).map(a => {
                            const on = d.adds.includes(a.name)
                            return (
                              <button key={a.name} type="button" className={`pd-edit-chip${on ? ' on' : ''}`} aria-pressed={on}
                                onClick={() => setDraft(item.id, { adds: on ? d.adds.filter(x => x !== a.name) : [...d.adds, a.name] })}>
                                {a.name}{a.price ? ` +${money(Number(a.price))}` : ''}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}
                    <div className="pd-edit-group">
                      <div className="pd-edit-label">Nota para cocina</div>
                      <input className="pd-edit-input" maxLength={300} value={d.notes} placeholder="Ej: sin cebolla" onChange={e => setDraft(item.id, { notes: e.target.value })} />
                    </div>
                    {!lines[idx].ok && <div className="pd-edit-warn">Falta elegir en {lines[idx].missing}.</div>}
                  </>
                )}
              </div>
            )
          })}
        </div>

        <div className="pd-edit-foot">
          <div className="pd-edit-total">
            <span>Total del pedido</span>
            <span>
              {delta !== 0 && <s>{money(order.total)}</s>} <b>{money(newTotal)}</b>
              {delta !== 0 && <em className={delta > 0 ? 'up' : 'down'}>{delta > 0 ? '+' : '−'}{money(Math.abs(delta) / 100)}</em>}
            </span>
          </div>
          {blocked && <div className="pd-edit-warn">El pago de este pedido ya está registrado en Caja, así que no se puede mover el total. Elige opciones del mismo precio, o ajusta el pago en Caja primero.</div>}
          {error && <div className="pd-edit-error" role="alert">{error}</div>}
          <div className="pd-edit-actions">
            <button className="pd-action-btn" onClick={onClose} disabled={saving}>Cancelar</button>
            <button className="pd-action-btn deliver" onClick={save} disabled={saving || !changed || blocked || !!invalid || defs === null}>
              {saving ? 'Guardando...' : 'Guardar cambios'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
