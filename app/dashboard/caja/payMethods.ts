// How the payment methods Caja records are named and which currency each one is in.
export const METHOD_CURRENCY: Record<string, { label: string; currency: string; symbol: string }> = {
  'pago movil':       { label: 'Pago Movil',       currency: 'VES', symbol: 'Bs' },
  'pago móvil':       { label: 'Pago Movil',       currency: 'VES', symbol: 'Bs' },
  'efectivo bs':      { label: 'Efectivo Bs',      currency: 'VES', symbol: 'Bs' },
  'transferencia':    { label: 'Transferencia',    currency: 'VES', symbol: 'Bs' },
  'transferencia bs': { label: 'Transferencia Bs', currency: 'VES', symbol: 'Bs' },
  'punto de venta':   { label: 'Punto de Venta',   currency: 'VES', symbol: 'Bs' },
  'punto_venta':      { label: 'Punto de Venta',   currency: 'VES', symbol: 'Bs' },
  'zelle':            { label: 'Zelle',            currency: 'USD', symbol: '$'  },
  'zinli':            { label: 'Zinli',            currency: 'USD', symbol: '$'  },
  'efectivo usd':     { label: 'Efectivo USD',     currency: 'USD', symbol: '$'  },
  'efectivo':         { label: 'Efectivo USD',     currency: 'USD', symbol: '$'  },
  'usdt':             { label: 'USDT',             currency: 'USDT', symbol: '₮' },
  'binance':          { label: 'Binance Pay',      currency: 'USDT', symbol: '₮' },
  'binance pay':      { label: 'Binance Pay',      currency: 'USDT', symbol: '₮' },
}

export function getCurrencyInfo(method: string | null) {
  if (!method) return { label: 'Sin metodo', currency: 'USD', symbol: '$' }
  return METHOD_CURRENCY[method.toLowerCase().trim()] ?? { label: method, currency: 'USD', symbol: '$' }
}
