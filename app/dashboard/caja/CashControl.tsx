'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'

type Shift = {
  id: string
  opened_at: string; opened_by: string | null; opening_float: number | null
  closed_at: string | null; closed_by: string | null
  closing_cash: number | null; expected_cash: number | null
  cash_usd: number | null; cash_bs: number | null
  cash_received: number | null; change_cash: number | null; change_pm: number | null; change_other: number | null; tips: number | null
}

const money = (n: number | null | undefined) => (n == null ? '—' : `$${Number(n).toFixed(2)}`)
const when = (iso: string) => new Date(iso).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// The register's cash, shift by shift: the float the cashier put in when the store opened, the cash
// they counted when it closed, and what the sales say it should be.
export default function CashControl({ storeId }: { storeId: string }) {
  const [shifts, setShifts] = useState<Shift[] | null>(null)
  const [all, setAll] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from('cash_shifts')
      .select('id, opened_at, opened_by, opening_float, closed_at, closed_by, closing_cash, expected_cash, cash_usd, cash_bs, cash_received, change_cash, change_pm, change_other, tips')
      .eq('store_id', storeId).order('opened_at', { ascending: false }).limit(60)
    setShifts((data ?? []).map(s => ({
      ...s,
      opening_float: s.opening_float == null ? null : Number(s.opening_float),
      closing_cash: s.closing_cash == null ? null : Number(s.closing_cash),
      expected_cash: s.expected_cash == null ? null : Number(s.expected_cash),
      cash_usd: s.cash_usd == null ? null : Number(s.cash_usd),
      cash_bs: s.cash_bs == null ? null : Number(s.cash_bs),
      cash_received: s.cash_received == null ? null : Number(s.cash_received),
      change_cash: s.change_cash == null ? null : Number(s.change_cash),
      change_pm: s.change_pm == null ? null : Number(s.change_pm),
      change_other: s.change_other == null ? null : Number(s.change_other),
      tips: s.tips == null ? null : Number(s.tips),
    })) as Shift[])
  }, [storeId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    const id = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30_000)
    return () => clearInterval(id)
  }, [load])

  if (shifts === null) return null
  const open = shifts.find(s => !s.closed_at)
  const closed = shifts.filter(s => s.closed_at)
  const shown = all ? closed : closed.slice(0, 7)

  return (
    <div className="cc-section">
      <div className="cc-head">
        <div className="cx-breakdown-title">Control de efectivo</div>
        <div className="cc-sub">El fondo que la cajera pone al abrir y el efectivo que cuenta al cerrar, contra lo que dicen las ventas.</div>
      </div>

      {open && (
        <div className="cc-open">
          Caja abierta{open.opened_by ? <> por <b>{open.opened_by}</b></> : null} · {when(open.opened_at)} · Fondo de caja <b>{money(open.opening_float)}</b>
        </div>
      )}

      {closed.length === 0 ? (
        <div className="cc-empty">
          {open ? 'Cuando la cajera cierre la tienda y cuente el efectivo, el reporte sale aquí.' : 'Todavía no hay cierres con conteo de efectivo. La cajera pone el fondo al abrir la tienda y cuenta el efectivo al cerrarla, desde la app de caja.'}
        </div>
      ) : (
        <div className="cc-list">
          <div className="cc-row cc-row--head">
            <span>Turno</span><span>Fondo</span><span>Ventas efectivo</span><span>Esperado</span><span>Contado</span><span>Diferencia</span>
          </div>
          {shown.map(s => {
            const diff = s.closing_cash != null && s.expected_cash != null ? Math.round((s.closing_cash - s.expected_cash) * 100) / 100 : null
            const sales = s.cash_usd != null || s.cash_bs != null ? (s.cash_usd ?? 0) + (s.cash_bs ?? 0) : null
            return (
              <div key={s.id} className="cc-row">
                <span className="cc-shift">
                  <b>{when(s.opened_at)}</b>
                  <small>{s.opened_by ? `Abrió ${s.opened_by}` : 'Sin apertura registrada'}{s.closed_at ? ` · cerró ${s.closed_by ?? '—'} ${when(s.closed_at)}` : ''}</small>
                </span>
                <span data-l="Fondo">{money(s.opening_float)}</span>
                <span data-l="Ventas efectivo" title={s.cash_bs ? `${money(s.cash_usd)} en dólares + ${money(s.cash_bs)} en bolívares (valor en $)` : undefined}>{money(sales)}</span>
                <span data-l="Esperado">{money(s.expected_cash)}</span>
                <span data-l="Contado"><b>{money(s.closing_cash)}</b></span>
                <span data-l="Diferencia" className={diff === null ? '' : diff === 0 ? 'cc-ok' : diff < 0 ? 'cc-short' : 'cc-over'}>
                  {diff === null ? '—' : diff === 0 ? 'Cuadra' : `${diff > 0 ? 'Sobra' : 'Falta'} $${Math.abs(diff).toFixed(2)}`}
                </span>
                {(s.cash_received ?? 0) > 0 && (
                  <span className="cc-detail">
                    Efectivo recibido <b>{money(s.cash_received)}</b>
                    {(s.change_cash ?? 0) > 0 && <> · vuelto en efectivo <b>{money(s.change_cash)}</b></>}
                    {(s.change_pm ?? 0) > 0 && <> · vuelto por Pago Móvil <b>{money(s.change_pm)}</b></>}
                    {(s.change_other ?? 0) > 0 && <> · otro vuelto <b>{money(s.change_other)}</b></>}
                    {(s.tips ?? 0) > 0 && <> · propinas <b>{money(s.tips)}</b></>}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}
      {closed.length > 7 && (
        <button type="button" className="cx-settings-btn" onClick={() => setAll(a => !a)}>{all ? 'Ver menos' : `Ver todos (${closed.length})`}</button>
      )}
      <div className="cc-note">Esperado = fondo + ventas en efectivo (dólares y bolívares) registradas en Caja durante el turno. Si el vuelto salió por Pago Móvil o quedó de propina, ese efectivo se queda en la caja y cuenta en lo esperado.</div>
    </div>
  )
}
