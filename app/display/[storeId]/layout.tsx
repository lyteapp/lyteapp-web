import type { Metadata, Viewport } from 'next'

export async function generateMetadata(
  { params }: { params: Promise<{ storeId: string }> }
): Promise<Metadata> {
  const { storeId } = await params
  return {
    title: 'Display de pedidos',
    manifest: `/api/display-manifest/${storeId}`,
    // a staff screen: not for search engines
    robots: { index: false, follow: false },
    appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'Display' },
    icons: { apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }] },
  }
}

export const viewport: Viewport = { themeColor: '#0F172A', width: 'device-width', initialScale: 1 }

export default function DisplayLayout({ children }: { children: React.ReactNode }) {
  return children
}
