import { cache } from 'react'
import { preconnect } from 'react-dom'
import { createClient } from '@supabase/supabase-js'
import { notFound } from 'next/navigation'
import StoreShell from './StoreShell'
import { resizedImg } from '../lib/storeImages'
import { storeLoaderColor } from '../lib/storeTheme'
import { isLightColor, poweredByColors } from '../lib/colorContrast'
import { checkPreview } from '../lib/designPreview'
import './store.css'

export const dynamic = 'force-dynamic'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
)

const supabaseService = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { auth: { persistSession: false } }
)

const getStore = cache(async (slug: string) => {
  const { data } = await supabase.from('stores').select('*').eq('slug', slug).maybeSingle()
  // a scheduled design that is due goes live with the first visit after its time
  if (data?.design_publish_at && Date.parse(data.design_publish_at) <= Date.now()) {
    const { data: done } = await supabaseService.rpc('publish_store_design', { p_store: data.id })
    if (done) {
      const { data: fresh } = await supabase.from('stores').select('*').eq('slug', slug).maybeSingle()
      return fresh
    }
  }
  return data
})

const DESIGN_KEYS = ['template', 'brand_color', 'template_config', 'logo_url', 'banner_url']

export async function generateMetadata({ params }: { params: Promise<{ store: string }> }) {
  const { store: slug } = await params
  const data = await getStore(slug)
  if (!data) return { title: 'Tienda no encontrada' }
  return {
    title: data.name,
    description: data.description ?? `Bienvenido a ${data.name}`,
    manifest: `/api/store-manifest/${slug}`,
    appleWebApp: {
      capable: true,
      statusBarStyle: 'black-translucent' as const,
      title: data.name,
    },
    // This fork's appleWebApp.capable only emits the generic
    // mobile-web-app-capable tag, not apple-mobile-web-app-capable — iOS
    // still keys some of its standalone/full-screen safe-area behavior off
    // the Apple-specific one, so it's added explicitly here.
    other: {
      'apple-mobile-web-app-capable': 'yes',
    },
    ...((data.template_config?.pwaIconUrl || data.logo_url) && {
      icons: { apple: [{ url: data.template_config?.pwaIconUrl || data.logo_url, sizes: '180x180' }] },
    }),
  }
}

export default async function StorePage({ params, searchParams }: { params: Promise<{ store: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Opens the connection to Supabase Storage while the HTML is still parsing,
  // so the first photos don't wait for DNS + TLS.
  preconnect(process.env.NEXT_PUBLIC_SUPABASE_URL!)
  const { store: slug } = await params
  const query = await searchParams

  let store = await getStore(slug)

  if (!store) notFound()

  // The owner's preview of a scheduled design: the draft's changes over the store (token-checked)
  if (typeof query.dt === 'string' && checkPreview(query.dt, store.id)) {
    const { data: draft } = await supabaseService.from('store_design_drafts').select('patch').eq('store_id', store.id).maybeSingle()
    const patch = (draft?.patch ?? {}) as Record<string, unknown>
    store = { ...store, ...Object.fromEntries(DESIGN_KEYS.filter(k => k in patch).map(k => [k, patch[k]])) }
  }

  const currency = (store.store_currency ?? 'USD') as string
  // Everything the store needs goes out in one parallel batch: each extra
  // sequential Supabase round trip adds its latency to every page view.
  const pm = store.payment_methods as Record<string, { enabled?: boolean }> | null
  const needsBankCheck = !!pm && !Array.isArray(pm) && !!pm.debito_inmediato?.enabled
  const [{ data: products }, { data: categories }, { data: rateRow }, { data: zones }, bankRes] = await Promise.all([
    supabase.from('products').select('*, product_categories(category_id)')
      .eq('store_id', store.id).eq('is_active', true)
      .order('position', { ascending: true, nullsFirst: false }),
    supabase.from('categories').select('*')
      .eq('store_id', store.id).order('position', { ascending: true }),
    supabaseService.from('exchange_rates').select('rate').eq('currency', currency).maybeSingle(),
    supabaseService.from('delivery_zones').select('*').eq('store_id', store.id),
    needsBankCheck
      ? supabaseService.from('store_bank_credentials')
          .select('store_id').eq('store_id', store.id).eq('provider', 'bnc').not('client_id', 'is', null).maybeSingle()
      : Promise.resolve(null),
  ])

  // Débito inmediato charges into the store's OWN bank account, with the
  // credentials that store got from BNC itself — a store that turned the
  // method on without saving them doesn't get it offered to its customers.
  if (needsBankCheck && pm && !bankRes?.data) {
    store.payment_methods = { ...pm, debito_inmediato: { ...pm.debito_inmediato, enabled: false } }
  }

  // The store's own rate when it set one in Ajustes, otherwise today's BCV.
  const cs = (store.checkout_settings ?? {}) as { rateMode?: string; customRate?: unknown }
  const customRate = cs.rateMode === 'custom' && Number(cs.customRate) > 0 ? Number(cs.customRate) : null
  const initialBcvRate       = customRate ?? (rateRow?.rate ? Number(rateRow.rate) : null)
  const initialDeliveryZones = zones ?? []
  const mapboxToken          = process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? ''

  // A product can belong to more than one category via product_categories;
  // category_id stays as a fallback (and as the primary category for older
  // readers).
  const productsWithCategories = (products ?? []).map(({ product_categories, ...p }) => {
    const ids = ((product_categories ?? []) as { category_id: string }[]).map(r => r.category_id)
    return { ...p, category_ids: ids.length ? ids : (p.category_id ? [p.category_id] : []) }
  })
  // A hidden category is not on the store, nor are the products that belong only to hidden ones
  const hiddenCatIds = new Set((categories ?? []).filter(c => c.is_hidden).map(c => c.id as string))
  const storeCategories = (categories ?? []).filter(c => !c.is_hidden)
  const storeProducts = hiddenCatIds.size === 0
    ? productsWithCategories
    : productsWithCategories.filter(p => p.category_ids.length === 0 || p.category_ids.some((id: string) => !hiddenCatIds.has(id)))

  // Logo loading screen, in the server HTML so it covers the very first
  // paint — StoreShell fades it out once fonts, the banner/logo and the
  // measured header/ad positions have settled (see its boot effect), so the
  // store appears already in place instead of visibly shifting around.
  // Skipped inside the dashboard's live-preview iframes, which reload a lot.
  const showBoot = query.preview !== '1' && query.previewCheckout !== '1'
  // Kiosk mode: a bigger logo and loading bar. Whether this screen is a
  // kiosk is only known in the browser, so tablets are matched by CSS
  // (sf-boot-kiosk-able) and ?kiosko=1 / an earlier ?kiosko=1 by class.
  const kioskOn = !!(store.template_config as { kiosk?: { enabled?: boolean } } | null)?.kiosk?.enabled
  const pageBg = (store.template_config as { pageBg?: string } | null)?.pageBg
  const bootPowered = poweredByColors(isLightColor(pageBg || '#FAFAF9'))
  return (
    <>
      {showBoot && (
        <div id="sf-boot" className={`sf-co-transition sf-boot${kioskOn ? ' sf-boot-kiosk-able' : ''}${kioskOn && query.kiosko === '1' ? ' sf-kiosk-loader' : ''}`} style={{ ...(pageBg ? { background: pageBg } : {}), '--sf-loader-color': storeLoaderColor(store) } as React.CSSProperties} aria-hidden="true">
          {store.logo_url
            ? <img src={resizedImg(store.logo_url, 400)} alt="" className="sf-co-transition-logo" />
            : <div className="sf-co-transition-name">{store.name}</div>}
          <div className="sf-co-transition-bar"><span /></div>
          <div className="sf-powered-by" style={{ color: bootPowered.text }}>
            <span>Powered by</span>
            <span className="sf-powered-by-logo" role="img" aria-label="Lyte app" style={{ color: bootPowered.strong }} />
          </div>
        </div>
      )}
      {showBoot && kioskOn && (
        // a screen put in kiosk mode by ?kiosko=1 earlier in this visit
        // (StoreShell keeps it in sessionStorage): big loader before first paint
        <script dangerouslySetInnerHTML={{ __html: "try{if(sessionStorage.getItem('lyte-kiosko')==='1'){var b=document.getElementById('sf-boot');if(b)b.classList.add('sf-kiosk-loader')}}catch(e){}" }} />
      )}
      <StoreShell store={store} products={storeProducts} categories={storeCategories} initialBcvRate={initialBcvRate} initialDeliveryZones={initialDeliveryZones} mapboxToken={mapboxToken} />
    </>
  )
}
