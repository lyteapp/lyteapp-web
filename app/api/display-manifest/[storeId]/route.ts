export async function GET(
  _req: Request,
  { params }: { params: Promise<{ storeId: string }> }
) {
  const { storeId } = await params
  const manifest = {
    name: 'Display de pedidos',
    short_name: 'Display',
    description: 'Comandas y casilleros para el personal',
    start_url: `/display/${storeId}`,
    scope: `/display/${storeId}`,
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#F1F5F9',
    theme_color: '#0F172A',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  }
  return new Response(JSON.stringify(manifest), {
    headers: { 'Content-Type': 'application/manifest+json' },
  })
}
