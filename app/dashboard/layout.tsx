'use client'

import { useEffect, useState, useRef } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import Link from 'next/link'
import { useAuth, signOut } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { useT } from '../lib/LocaleProvider'
import { DashboardThemeProvider } from '../lib/dashboardTheme'
import DashboardLoader from './DashboardLoader'
import AssistantPanel from './AssistantPanel'
import DashboardTour from './DashboardTour'
import StoreClosedAlert from './StoreClosedAlert'
import { TOURS, stepsFor } from './tours'
import { useLyteSound } from '../lib/useLyteSound'
import { DashboardStoreProvider, useDashboardStore } from '../lib/DashboardStoreProvider'
import './dashboard.css'

import type { TranslationKey } from '../lib/i18n'
import LyteLogo from '../components/LyteLogo'

const navItems: { href: string; tKey: TranslationKey; exact?: boolean; soon?: boolean; icon: React.ReactNode }[] = [
  {
    href: '/dashboard', tKey: 'nav.dashboard', exact: true,
    icon: <svg viewBox="0 0 20 20" fill="currentColor"><path d="M10.707 2.293a1 1 0 00-1.414 0l-7 7a1 1 0 001.414 1.414L4 10.414V17a1 1 0 001 1h2a1 1 0 001-1v-2a1 1 0 011-1h2a1 1 0 011 1v2a1 1 0 001 1h2a1 1 0 001-1v-6.586l.293.293a1 1 0 001.414-1.414l-7-7z" /></svg>,
  },
  {
    href: '/dashboard/pedidos', tKey: 'nav.orders',
    icon: <svg viewBox="0 0 20 20" fill="currentColor"><path d="M3 1a1 1 0 000 2h1.22l.305 1.222a.997.997 0 00.01.042l1.358 5.43-.893.892C3.74 11.846 4.632 14 6.414 14H15a1 1 0 000-2H6.414l1-1H14a1 1 0 00.894-.553l3-6A1 1 0 0017 3H6.28l-.31-1.243A1 1 0 005 1H3zM16 16.5a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0zM6.5 18a1.5 1.5 0 100-3 1.5 1.5 0 000 3z" /></svg>,
  },
  {
    href: '/dashboard/productos', tKey: 'nav.products',
    icon: <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 2a4 4 0 00-4 4v1H5a1 1 0 00-.994.89l-1 9A1 1 0 004 18h12a1 1 0 00.994-1.11l-1-9A1 1 0 0015 7h-1V6a4 4 0 00-4-4zm2 5V6a2 2 0 10-4 0v1h4zm-6 3a1 1 0 112 0 1 1 0 01-2 0zm7-1a1 1 0 100 2 1 1 0 000-2z" clipRule="evenodd" /></svg>,
  },
  {
    href: '/dashboard/chats', tKey: 'nav.chats', soon: true,
    icon: <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M18 10c0 3.866-3.582 7-8 7a8.841 8.841 0 01-4.083-.98L2 17l1.338-3.123C2.493 12.767 2 11.434 2 10c0-3.866 3.582-7 8-7s8 3.134 8 7zM7 9H5v2h2V9zm8 0h-2v2h2V9zM9 9h2v2H9V9z" clipRule="evenodd" /></svg>,
  },
  {
    href: '/dashboard/analitics', tKey: 'nav.analytics',
    icon: <svg viewBox="0 0 20 20" fill="currentColor"><path d="M2 11a1 1 0 011-1h2a1 1 0 011 1v5a1 1 0 01-1 1H3a1 1 0 01-1-1v-5zM8 7a1 1 0 011-1h2a1 1 0 011 1v9a1 1 0 01-1 1H9a1 1 0 01-1-1V7zM14 4a1 1 0 011-1h2a1 1 0 011 1v12a1 1 0 01-1 1h-2a1 1 0 01-1-1V4z" /></svg>,
  },
  {
    href: '/dashboard/configuracion', tKey: 'nav.settings',
    icon: <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.533 1.533 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.533 1.533 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z" clipRule="evenodd" /></svg>,
  },
]

const canalSubItems: { href: string; tKey: TranslationKey }[] = [
  { href: '/dashboard/canal/vitrina/editor', tKey: 'nav.vitrina' },
  { href: '/dashboard/canal/inicio',         tKey: 'nav.inicio' },
  { href: '/dashboard/canal/checkout',       tKey: 'nav.checkout' },
  { href: '/dashboard/canal/apariencia',     tKey: 'nav.apariencia' },
  { href: '/dashboard/canal/kiosko',         tKey: 'nav.kiosko' },
]

const settingsSubItems: { href: string; tKey: TranslationKey }[] = [
  { href: '/dashboard/configuracion?section=general', tKey: 'nav.general' },
  { href: '/dashboard/configuracion?section=tema',    tKey: 'nav.theme' },
]

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <DashboardStoreProvider>
      <DashboardThemeProvider>
        <DashboardShell>{children}</DashboardShell>
      </DashboardThemeProvider>
    </DashboardStoreProvider>
  )
}

function DashboardShell({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const t = useT()
  const router = useRouter()
  const pathname = usePathname()
  const { storeId, store, stores, setActiveStoreId, loading: storeLoading } = useDashboardStore()
  const storeName = store?.name ?? ''
  const storeSlug = store?.slug ?? ''
  const logoUrl = store?.logo_url ?? null
  const [storePopoverOpen, setStorePopoverOpen] = useState(false)
  const [orderNotif, setOrderNotif] = useState<{ name: string; total: number } | null>(null)
  const notifTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [canalOpen, setCanalOpen]         = useState(false)
  const [productosOpen, setProductosOpen] = useState(false)
  const [settingsOpen, setSettingsOpen]   = useState(false)
  const [mobileNav, setMobileNav] = useState(false)
  // Guided tours (tours.ts): the general one and one per section, each
  // shown the first time — remembered per account (user_metadata.tours_done)
  // and on this device (localStorage) so they don't flash back meanwhile
  const [tour, setTour] = useState<{ id: string; phone: boolean } | null>(null)
  const [toursDone, setToursDone] = useState<string[] | null>(null)
  const { play, unlock } = useLyteSound()

  // Seen tours of *this* account: its user_metadata plus this device's copy,
  // which is keyed by user id — a device-wide flag made every new account
  // signed in on a phone that had already seen the tour skip it too
  const tourUserId = user?.id
  useEffect(() => {
    if (!user) return
    const meta = user.user_metadata ?? {}
    const done = new Set<string>(Array.isArray(meta.tours_done) ? meta.tours_done : [])
    if (meta.tour_done) done.add('intro')
    try {
      for (const id of JSON.parse(localStorage.getItem(`lyte-tours-done:${user.id}`) || '[]')) done.add(id)
      // the old device-wide flags can't tell accounts apart — drop them
      localStorage.removeItem('lyte-tours-done')
      localStorage.removeItem('lyte-tour-done')
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToursDone([...done])
  }, [tourUserId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (loading || storeLoading || !user || stores.length === 0 || !toursDone || tour) return
    const next = TOURS.find(x => x.match(pathname) && !toursDone.includes(x.id))
    if (!next) return
    const t = setTimeout(() => setTour({ id: next.id, phone: window.matchMedia('(max-width: 1024px)').matches }), 900)
    return () => clearTimeout(t)
  }, [loading, storeLoading, user, stores.length, pathname, toursDone, tour])

  function finishTour() {
    if (!tour) return
    const done = [...new Set([...(toursDone ?? []), tour.id])]
    setTour(null)
    setToursDone(done)
    try { if (user) localStorage.setItem(`lyte-tours-done:${user.id}`, JSON.stringify(done)) } catch {}
    supabase.auth.updateUser({ data: { tours_done: done } }).catch(() => {})
  }

  useEffect(() => {
    if (!loading && !storeLoading && user && stores.length === 0 && pathname !== '/dashboard/tienda/nueva') {
      router.push('/dashboard/tienda/nueva')
    }
  }, [loading, storeLoading, user, stores.length, pathname, router])

  // Use of the app, for the platform admin: the last time this dashboard was open, and the days it was
  useEffect(() => {
    if (!storeId || !tourUserId) return
    let lastPing = 0
    let dayDone = ''
    const ping = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastPing < 120_000) return
      lastPing = Date.now()
      supabase.from('store_activity').upsert({ store_id: storeId, last_seen_at: new Date().toISOString() }, { onConflict: 'store_id' }).then(() => {}, () => {})
      const day = new Date().toISOString().slice(0, 10)
      if (dayDone !== day) {
        dayDone = day
        supabase.from('store_activity_days').upsert({ store_id: storeId, day }, { onConflict: 'store_id,day', ignoreDuplicates: true }).then(() => {}, () => {})
      }
    }
    ping()
    const timer = setInterval(ping, 300_000)
    document.addEventListener('visibilitychange', ping)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', ping) }
  }, [storeId, tourUserId])

  // No rubber-band past the header or past the bottom of the page (see
  // html.db-shell in dashboard.css) — only while the dashboard is mounted
  useEffect(() => {
    document.documentElement.classList.add('db-shell')
    return () => document.documentElement.classList.remove('db-shell')
  }, [])

  useEffect(() => {
    const once = () => { unlock(); window.removeEventListener('pointerdown', once) }
    window.addEventListener('pointerdown', once)
    return () => window.removeEventListener('pointerdown', once)
  }, [unlock])

  useEffect(() => {
    // Tint Safari's own bar (the address strip above the page) the navy of
    // the dashboard header, so the two read as one continuous surface
    // instead of a white band over the header.
    let tag = document.querySelector('meta[name="theme-color"]')
    const existed = !!tag
    const prevContent = tag?.getAttribute('content') ?? null
    if (!tag) {
      tag = document.createElement('meta')
      tag.setAttribute('name', 'theme-color')
      document.head.appendChild(tag)
    }
    tag.setAttribute('content', '#1C1B3A')
    return () => {
      if (existed) tag!.setAttribute('content', prevContent!)
      else tag!.remove()
    }
  }, [])

  useEffect(() => {
    if (!loading && !user) router.push('/login')
  }, [user, loading, router])

  useEffect(() => {
    if (!storeId) return
    const channel = supabase
      .channel(`orders-notif-${storeId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'orders', filter: `store_id=eq.${storeId}` },
        (payload) => {
          const o = payload.new as { customer_name: string; total: number }
          play()
          setOrderNotif({ name: o.customer_name, total: o.total })
          if (notifTimer.current) clearTimeout(notifTimer.current)
          notifTimer.current = setTimeout(() => setOrderNotif(null), 3000)
        }
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [storeId])

  useEffect(() => {
    if (pathname.startsWith('/dashboard/canal')) setCanalOpen(true)
    if (pathname.startsWith('/dashboard/productos')) setProductosOpen(true)
    if (pathname.startsWith('/dashboard/configuracion')) setSettingsOpen(true)
    setMobileNav(false)
    setStorePopoverOpen(false)
  }, [pathname])

  if (loading || storeLoading) {
    return <DashboardLoader ready={false} />
  }

  if (!user) return null

  const emailInitial = user.email ? user.email[0].toUpperCase() : '?'
  const pageTitles: Record<string, string> = {
    '/dashboard': t('nav.dashboard'),
    '/dashboard/pedidos': t('nav.orders'),
    '/dashboard/caja': 'Caja',
    '/dashboard/delivery': 'Delivery',
    '/dashboard/clientes': 'Clientes',
    '/dashboard/inventario': 'Inventario',
    '/dashboard/productos': t('nav.products'),
    '/dashboard/productos/categorias': 'Categorias',
    '/dashboard/chats': t('nav.chats'),
    '/dashboard/analitics': t('nav.analytics'),
    '/dashboard/tienda': t('nav.myStore'),
    '/dashboard/tienda/nueva': 'Crear tienda',
    '/dashboard/configuracion': t('nav.settings'),
    '/dashboard/canal/vitrina': t('nav.vitrina'),
    '/dashboard/canal/vitrina/editor': t('nav.vitrina'),
    '/dashboard/canal/inicio': t('nav.inicio'),
    '/dashboard/canal/checkout': t('nav.checkout'),
    '/dashboard/canal/apariencia': t('nav.apariencia'),
    '/dashboard/canal/kiosko': t('nav.kiosko'),
    '/dashboard/canal/menu': t('nav.menu'),
    '/dashboard/canal/resenas': t('nav.resenas'),
  }
  const pageTitle = pageTitles[pathname] ?? t('nav.dashboard')

  async function handleSignOut() {
    await signOut()
    router.push('/')
  }

  return (
    <div className="db-layout">
      {/* Frosted strip behind the iOS status bar (time/signal/battery) so it
          appears to float above blurred content while scrolling */}
      <div className="db-statusbar-blur" />
      <DashboardLoader ready />

      {/* SIDEBAR */}
      <aside className={`db-sidebar${mobileNav ? ' open' : ''}`}>
        {/* Brand + close */}
        <div className="db-sidebar-head">
          <Link href="/dashboard" className="db-brand-link" style={{ margin: 0 }} onClick={() => setMobileNav(false)}>
            <LyteLogo height={38} tone="accent" traceLeaf />
          </Link>
          <button className="db-sidebar-close" onClick={() => setMobileNav(false)}>
            {t('nav.close')}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        {/* Store switcher */}
        <div style={{ position: 'relative', margin: '10px 8px' }}>
          <button
            data-tour="store"
            className="db-store-block"
            style={{ width: '100%', margin: 0, cursor: 'pointer' }}
            onClick={() => setStorePopoverOpen(o => !o)}
          >
            <div className="db-store-avatar" style={logoUrl ? { background: 'transparent', padding: 0, overflow: 'hidden' } : {}}>
              {logoUrl
                ? <img src={logoUrl} alt={storeName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : storeName.slice(0, 1).toUpperCase()
              }
            </div>
            <div style={{ flex: 1, textAlign: 'left', minWidth: 0 }}>
              <div className="db-store-name">{storeName}</div>
              {storeSlug && <div className="db-store-url">lyte-app.com/{storeSlug}</div>}
            </div>
            <svg className="db-canal-chevron" viewBox="0 0 20 20" fill="currentColor" style={{ transform: storePopoverOpen ? 'rotate(180deg)' : undefined, flexShrink: 0 }}>
              <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>

          {storePopoverOpen && (
            <>
              <div className="db-store-popover-backdrop" onClick={() => setStorePopoverOpen(false)} />
              <div className="db-store-popover">
                {stores.length > 1 && (
                  <>
                    <Link href="/dashboard/global" className="db-store-popover-action" style={{ fontWeight: 700 }} onClick={() => setStorePopoverOpen(false)}>
                      Vista global · todas las sedes
                    </Link>
                    <div className="db-store-popover-divider" />
                  </>
                )}
                {stores.filter(s => !s.parent_store_id).map(top => (
                  <div key={top.id}>
                    <button
                      className={`db-store-popover-item${top.id === storeId ? ' active' : ''}`}
                      onClick={() => { setActiveStoreId(top.id); setStorePopoverOpen(false) }}
                    >
                      <div className="db-store-popover-avatar">
                        {top.logo_url
                          ? <img src={top.logo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          : top.name.slice(0, 1).toUpperCase()}
                      </div>
                      {top.name}
                    </button>
                    {stores.filter(s => s.parent_store_id === top.id).map(branch => (
                      <button
                        key={branch.id}
                        className={`db-store-popover-item branch${branch.id === storeId ? ' active' : ''}`}
                        onClick={() => { setActiveStoreId(branch.id); setStorePopoverOpen(false) }}
                      >
                        <div className="db-store-popover-avatar">
                          {branch.logo_url
                            ? <img src={branch.logo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            : branch.name.slice(0, 1).toUpperCase()}
                        </div>
                        {branch.name}
                      </button>
                    ))}
                  </div>
                ))}
                <div className="db-store-popover-divider" />
                <Link href="/dashboard/tienda" className="db-store-popover-action" onClick={() => setStorePopoverOpen(false)}>
                  Editar tienda
                </Link>
                <Link href="/dashboard/tienda/nueva" className="db-store-popover-action" onClick={() => setStorePopoverOpen(false)}>
                  + Crear otra tienda
                </Link>
              </div>
            </>
          )}
        </div>

        {/* Nav */}
        <nav className="db-nav">
          {/* Main items: Dashboard, Orders */}
          {navItems.slice(0, 2).map((item) => {
            const isActive = item.exact ? pathname === item.href : pathname.startsWith(item.href)
            return (
              <Link key={item.href} href={item.href} data-tour={item.href === '/dashboard/pedidos' ? 'orders' : undefined} className={`db-nav-item${isActive ? ' active' : ''}`}>
                {item.icon}
                {t(item.tKey)}
              </Link>
            )
          })}

          {/* All the sedes together (only with more than one) */}
          {stores.length > 1 && (
            <Link href="/dashboard/global" className={`db-nav-item${pathname.startsWith('/dashboard/global') ? ' active' : ''}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3a14 14 0 010 18M12 3a14 14 0 000 18" />
              </svg>
              Vista global
            </Link>
          )}

          {/* Caja */}
          <Link
            data-tour="caja"
            href="/dashboard/caja"
            className={`db-nav-item${pathname.startsWith('/dashboard/caja') ? ' active' : ''}`}
          >
            <svg viewBox="0 0 20 20" fill="currentColor">
              <path d="M4 4a2 2 0 00-2 2v1h16V6a2 2 0 00-2-2H4z"/>
              <path fillRule="evenodd" d="M18 9H2v5a2 2 0 002 2h12a2 2 0 002-2V9zM4 13a1 1 0 011-1h1a1 1 0 110 2H5a1 1 0 01-1-1zm5-1a1 1 0 100 2h1a1 1 0 100-2H9z" clipRule="evenodd"/>
            </svg>
            Caja
          </Link>

          {/* Delivery */}
          <Link
            data-tour="delivery"
            href="/dashboard/delivery"
            className={`db-nav-item${pathname.startsWith('/dashboard/delivery') ? ' active' : ''}`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="1" y="3" width="15" height="13" rx="1"/>
              <path d="M16 8h4l3 5v4h-7V8z"/>
              <circle cx="5.5" cy="18.5" r="2.5"/>
              <circle cx="18.5" cy="18.5" r="2.5"/>
              <path d="M8 18.5h7"/>
            </svg>
            {t('nav.delivery')}
          </Link>

          {/* Productos (expandable) */}
          <button
            data-tour="products"
            className={`db-canal-toggle${productosOpen ? ' open' : ''}${pathname.startsWith('/dashboard/productos') ? ' active' : ''}`}
            onClick={() => setProductosOpen(o => !o)}
          >
            <svg viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M10 2a4 4 0 00-4 4v1H5a1 1 0 00-.994.89l-1 9A1 1 0 004 18h12a1 1 0 00.994-1.11l-1-9A1 1 0 0015 7h-1V6a4 4 0 00-4-4zm2 5V6a2 2 0 10-4 0v1h4zm-6 3a1 1 0 112 0 1 1 0 01-2 0zm7-1a1 1 0 100 2 1 1 0 000-2z" clipRule="evenodd" />
            </svg>
            {t('nav.products')}
            <svg className="db-canal-chevron" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>
          {productosOpen && (
            <div className="db-canal-items">
              <Link href="/dashboard/productos" className={`db-canal-item${pathname === '/dashboard/productos' ? ' active' : ''}`}>
                Mis productos
              </Link>
              <Link href="/dashboard/productos/categorias" className={`db-canal-item${pathname === '/dashboard/productos/categorias' ? ' active' : ''}`}>
                Categorias
              </Link>
            </div>
          )}

          {/* Inventario */}
          <Link
            data-tour="inventario"
            href="#"
            className={`db-nav-item soon${pathname.startsWith('/dashboard/inventario') ? ' active' : ''}`}
            onClick={(e) => { e.preventDefault(); setMobileNav(false) }}
          >
            <svg viewBox="0 0 20 20" fill="currentColor">
              <path d="M4 3a2 2 0 100 4h12a2 2 0 100-4H4z"/>
              <path fillRule="evenodd" d="M3 8h14v7a2 2 0 01-2 2H5a2 2 0 01-2-2V8zm5 3a1 1 0 011-1h2a1 1 0 110 2H9a1 1 0 01-1-1z" clipRule="evenodd"/>
            </svg>
            Inventario
            <span className="db-nav-soon">COMING SOON</span>
          </Link>

          {/* Finanzas — lives outside /dashboard, so this navigates out of this
              layout entirely into its own shell */}
          <Link href="/finanzas" data-tour="finanzas" className="db-nav-item">
            <svg viewBox="0 0 20 20" fill="currentColor">
              <path d="M2 10a8 8 0 018-8v8h8a8 8 0 11-16 0z" />
              <path d="M12 2.252A8.014 8.014 0 0117.748 8H12V2.252z" />
            </svg>
            Finanzas
          </Link>

          {/* Clientes */}
          <Link
            href="/dashboard/clientes"
            className={`db-nav-item${pathname.startsWith('/dashboard/clientes') ? ' active' : ''}`}
          >
            <svg viewBox="0 0 20 20" fill="currentColor">
              <path d="M9 6a3 3 0 11-6 0 3 3 0 016 0zM17 6a3 3 0 11-6 0 3 3 0 016 0zM12.93 17c.046-.327.07-.66.07-1a6.97 6.97 0 00-1.5-4.33A5 5 0 0119 16v1h-6.07zM6 11a5 5 0 015 5v1H1v-1a5 5 0 015-5z" />
            </svg>
            Clientes
          </Link>

          {/* Diseño (web builder) */}
          <button
            data-tour="design"
            className={`db-canal-toggle${canalOpen ? ' open' : ''}`}
            onClick={() => setCanalOpen(o => !o)}
          >
            <svg viewBox="0 0 20 20" fill="currentColor">
              <path d="M3 4a1 1 0 011-1h12a1 1 0 011 1v2a1 1 0 01-1 1H4a1 1 0 01-1-1V4zM3 10a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H4a1 1 0 01-1-1v-6zM14 9a1 1 0 00-1 1v6a1 1 0 001 1h2a1 1 0 001-1v-6a1 1 0 00-1-1h-2z" />
            </svg>
            Diseño
            <svg className="db-canal-chevron" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>

          {canalOpen && (
            <div className="db-canal-items">
              {canalSubItems.map(item => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`db-canal-item${pathname === item.href ? ' active' : ''}`}
                >
                  {t(item.tKey)}
                </Link>
              ))}
            </div>
          )}

          {/* Analytics */}
          <Link
            data-tour="analytics"
            href="/dashboard/analitics"
            className={`db-nav-item${pathname.startsWith('/dashboard/analitics') ? ' active' : ''}`}
          >
            <svg viewBox="0 0 20 20" fill="currentColor"><path d="M2 11a1 1 0 011-1h2a1 1 0 011 1v5a1 1 0 01-1 1H3a1 1 0 01-1-1v-5zM8 7a1 1 0 011-1h2a1 1 0 011 1v9a1 1 0 01-1 1H9a1 1 0 01-1-1V7zM14 4a1 1 0 011-1h2a1 1 0 011 1v12a1 1 0 01-1 1h-2a1 1 0 01-1-1V4z" /></svg>
            {t('nav.analytics')}
          </Link>

          {/* Bottom items: Chats, Settings */}
          <div className="db-nav-section">{t('nav.config')}</div>
          {navItems.slice(3, 4).map((item) => {
            const isActive = item.exact ? pathname === item.href : pathname.startsWith(item.href)
            return (
              <Link
                key={item.href}
                href={item.soon ? '#' : item.href}
                className={`db-nav-item${isActive ? ' active' : ''}${item.soon ? ' soon' : ''}`}
                onClick={item.soon ? (e) => e.preventDefault() : undefined}
              >
                {item.icon}
                {t(item.tKey)}
                {item.soon && <span className="db-nav-soon">{t('nav.soon')}</span>}
              </Link>
            )
          })}

          {/* Settings submenu */}
          <button
            className={`db-canal-toggle${settingsOpen ? ' open' : ''}${pathname.startsWith('/dashboard/configuracion') ? ' active' : ''}`}
            onClick={() => setSettingsOpen(o => !o)}
          >
            <svg viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.533 1.533 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.533 1.533 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z" clipRule="evenodd" />
            </svg>
            {t('nav.settings')}
            <svg className="db-canal-chevron" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>

          {settingsOpen && (
            <div className="db-canal-items">
              {settingsSubItems.map(item => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="db-canal-item"
                >
                  {t(item.tKey)}
                </Link>
              ))}
            </div>
          )}

        </nav>

        {/* Bottom user row */}
        <div className="db-sidebar-bottom">
          <button type="button" className="db-tour-replay" onClick={() => {
            const phone = window.matchMedia('(max-width: 1024px)').matches
            if (pathname !== '/dashboard') router.push('/dashboard')
            setMobileNav(false)
            setTimeout(() => setTour({ id: 'intro', phone }), pathname !== '/dashboard' ? 700 : 250)
          }}>
            <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-3a1 1 0 00-.867.5 1 1 0 11-1.731-1A3 3 0 0113 8a3.001 3.001 0 01-2 2.83V11a1 1 0 11-2 0v-1a1 1 0 011-1 1 1 0 100-2zm0 8a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" /></svg>
            Ver tutorial
          </button>
          <div className="db-user-row" onClick={handleSignOut} role="button" tabIndex={0}>
            <div className="db-user-avatar">{emailInitial}</div>
            <div className="db-user-info">
              <div className="db-user-email">{user.email}</div>
              <div className="db-signout">{t('nav.signOut')}</div>
            </div>
          </div>
        </div>
      </aside>

      {/* MAIN */}
      <div className="db-main">
        <div className="db-topbar">
          <div className="db-topbar-left">
            <button className="db-hamburger" data-tour="menu" onClick={() => setMobileNav(o => !o)} aria-label="Menú">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                {mobileNav
                  ? <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></>
                  : <><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></>
                }
              </svg>
            </button>
            {/* Phone/tablet only — the sidebar (with its own logo) is tucked away there. */}
            <Link href="/dashboard" className="db-topbar-logo" aria-label="Inicio">
              <LyteLogo height={30} tone="accent" traceLeaf />
            </Link>
            <div className="db-crumb">
              <span>{storeName || t('nav.myStore')}</span>
              <span className="db-crumb-sep">›</span>
              <span className="db-crumb-here">{pageTitle}</span>
            </div>
          </div>
          <div className="db-topbar-right">
            <AssistantPanel />
          </div>
        </div>

        {storeId && <StoreClosedAlert key={storeId} storeId={storeId} />}
        <div className="db-content db-fade-in">
          {children}
        </div>
      </div>

      {tour && (
        <DashboardTour key={tour.id} steps={stepsFor(TOURS.find(x => x.id === tour.id)!, tour.phone)}
          phone={tour.phone} onMenu={setMobileNav} onDone={finishTour} />
      )}

      {orderNotif && (
        <div className="db-order-toast">
          <div className="db-toast-bell">
            <svg viewBox="0 0 20 20" fill="currentColor" width="18" height="18">
              <path d="M10 2a6 6 0 00-6 6c0 4.5-2 6-2 6h16s-2-1.5-2-6a6 6 0 00-6-6zM8.7 17a1.5 1.5 0 002.6 0H8.7z"/>
            </svg>
          </div>
          <div className="db-toast-body">
            <div className="db-toast-title">Nuevo pedido</div>
            <div className="db-toast-sub">{orderNotif.name} · ${Number(orderNotif.total).toFixed(2)}</div>
          </div>
          <Link href="/dashboard/pedidos" className="db-toast-link" onClick={() => setOrderNotif(null)}>
            Ver
          </Link>
          <button className="db-toast-close" onClick={() => setOrderNotif(null)}>
            <svg viewBox="0 0 20 20" fill="currentColor" width="11" height="11">
              <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>
        </div>
      )}
    </div>
  )
}
