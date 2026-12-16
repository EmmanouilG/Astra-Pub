'use client'
import { useEffect } from 'react'
import '../lib/installPrompt' // start listening on every page

// Registers the offline page (public/sw.js). Skipped in development, where a
// service worker would get in the way of "next dev".
export default function PwaSetup() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .catch(err => console.warn('Offline page not available:', err))
  }, [])
  return null
}
