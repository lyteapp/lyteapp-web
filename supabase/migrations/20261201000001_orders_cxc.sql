-- Accounts receivable (CXC) set from Caja: an order, or part of one, left to be
-- paid later. cxc_amount is the amount owed (kept after it is collected, as
-- history); cxc_by/cxc_at record which cashier put it there. When it is
-- collected the CXC part of the payment is replaced by the method it was paid
-- with, and cxc_collected_* record who collected it, when and how.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cxc_amount numeric;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cxc_by text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cxc_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cxc_collected_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cxc_collected_by text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cxc_collected_method text;

-- Caja lists what is still owed
CREATE INDEX IF NOT EXISTS orders_cxc_open_idx ON public.orders (store_id, cxc_at)
  WHERE cxc_amount IS NOT NULL AND cxc_collected_at IS NULL;
