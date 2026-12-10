// The price and options of one order item after the owner edits what the customer picked.
// Pure, so the server and its tests use the same code: the price always comes from the product's
// own options, never from what the screen sends.

export type Choice = { value: string; price?: number }
export type Group = { label: string; choices: (Choice | string)[]; min?: number; max?: number }
export type Additional = { name: string; price: number } & Record<string, unknown>
export type ProductOptions = { variables?: Group[]; additionals?: Additional[]; colors?: string[]; colorVariants?: { label: string }[] }
export type Selected = { variables?: Record<string, string[] | string>; color?: string; additionals?: Additional[]; notes?: string; promo?: string }
export type ItemRow = { id: string; product_id: string | null; product_price: number; quantity: number; subtotal: number; selected_options: Selected | null }

export const cents = (n: number) => Math.round(Number(n) * 100)
const toArray = (v: unknown): string[] => (v == null || v === '' ? [] : (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string'))
const choiceOf = (c: Choice | string): Choice => (typeof c === 'string' ? { value: c, price: 0 } : c)
export const groupBounds = (g: Group) => {
  const max = g.max && g.max > 0 ? Math.floor(g.max) : 1
  const min = g.min && g.min > 0 ? Math.min(Math.floor(g.min), max) : 0
  return { min, max }
}

export function editItem(row: ItemRow, input: Selected, opts: ProductOptions): { error: string } | { next: Selected; subtotalCents: number } {
  // variables: only choices the product offers, within each group's minimum and maximum
  const variables: Record<string, string[]> = {}
  for (const g of opts.variables ?? []) {
    if (!(input.variables && g.label in input.variables)) {
      const keep = toArray(row.selected_options?.variables?.[g.label])
      if (keep.length) variables[g.label] = keep
      continue
    }
    const allowed = new Set(g.choices.map(c => choiceOf(c).value))
    const picked = [...new Set(toArray(input.variables[g.label]).filter(v => allowed.has(v)))]
    const { min, max } = groupBounds(g)
    const had = toArray(row.selected_options?.variables?.[g.label]).length > 0
    if (picked.length > max) return { error: `En ${g.label} puedes elegir hasta ${max}` }
    if (picked.length < min && (had || picked.length > 0)) return { error: `En ${g.label} elige al menos ${min}` }
    if (picked.length) variables[g.label] = picked
  }
  const variablePrice = (opts.variables ?? []).reduce((sum, g) => sum + (variables[g.label] ?? []).reduce((s, v) => {
    const c = g.choices.map(choiceOf).find(x => x.value === v)
    return s + (c?.price ?? 0)
  }, 0), 0)

  // what is not sent stays as it was: only what the screen sends is changed
  const names = new Set((input.additionals ?? row.selected_options?.additionals ?? []).map(a => a?.name))
  const additionals = (opts.additionals ?? []).filter(a => names.has(a.name))
  const colorChoices = [...(opts.colorVariants ?? []).map(c => c.label), ...(opts.colors ?? [])]
  const wantedColor = input.color === undefined ? row.selected_options?.color : input.color
  const color = colorChoices.length
    ? (typeof wantedColor === 'string' && colorChoices.includes(wantedColor) ? wantedColor : undefined)
    : row.selected_options?.color
  const rawNotes = input.notes === undefined ? row.selected_options?.notes : input.notes
  const notes = typeof rawNotes === 'string' ? rawNotes.trim().slice(0, 300) : ''

  const next: Selected = {
    ...(Object.keys(variables).length ? { variables } : {}),
    ...(color ? { color } : {}),
    ...(additionals.length ? { additionals } : {}),
    ...(notes ? { notes } : {}),
    ...(row.selected_options?.promo ? { promo: row.selected_options.promo } : {}),
  }
  const extra = additionals.reduce((s, a) => s + Number(a.price || 0), 0) + variablePrice
  // the free half of a 2x1 pair stays free
  if (row.selected_options?.promo) return { next, subtotalCents: 0 }
  return { next, subtotalCents: Math.round((cents(row.product_price) + cents(extra)) * row.quantity) }
}
