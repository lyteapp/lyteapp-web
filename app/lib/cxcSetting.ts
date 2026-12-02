import { supabase } from './supabase'

/** Whether what customers still owe (CXC) counts in the sales totals: on unless the store turned it off */
export async function fetchCxcInSales(storeId: string): Promise<boolean> {
  const { data } = await supabase.from('stores').select('checkout_settings').eq('id', storeId).maybeSingle()
  return (data?.checkout_settings as { cxcInSales?: boolean } | null)?.cxcInSales !== false
}
