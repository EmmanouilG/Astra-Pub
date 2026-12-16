// Web app manifest: lets a phone or computer install Astra-Pub as an app.
// Served by Next.js at /manifest.webmanifest and linked from every page.
export default function manifest() {
  return {
    id: '/',
    name: 'Astra-Pub — AI Research Orchestration',
    short_name: 'Astra-Pub',
    description: 'Guides a researcher from the research question to a submission package, step by step.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#030712',
    theme_color: '#111827',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
