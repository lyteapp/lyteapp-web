-- Cash handling from Caja: how much cash the customer handed over for an order and what the
-- cashier did with the rest (change in cash, change sent by Pago Móvil, a tip, ...).
-- { received, due, change: [{ kind, amount }], by, at } with amounts in dollars.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cash_handling jsonb;

-- What the shifts add up at the close, next to the cash control
ALTER TABLE public.cash_shifts ADD COLUMN IF NOT EXISTS cash_received numeric(12,2);
ALTER TABLE public.cash_shifts ADD COLUMN IF NOT EXISTS change_cash numeric(12,2);
ALTER TABLE public.cash_shifts ADD COLUMN IF NOT EXISTS change_pm numeric(12,2);
ALTER TABLE public.cash_shifts ADD COLUMN IF NOT EXISTS change_other numeric(12,2);
ALTER TABLE public.cash_shifts ADD COLUMN IF NOT EXISTS tips numeric(12,2);
