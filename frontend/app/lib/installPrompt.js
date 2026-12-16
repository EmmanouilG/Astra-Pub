// Remembers the browser's "can be installed" event (Chrome, Edge, Samsung
// Internet), because it can arrive before the home page shows its button.
let promptEvent = null
const listeners = new Set()
const set = value => { promptEvent = value; listeners.forEach(fn => fn()) }

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); set(e) })
  window.addEventListener('appinstalled', () => set(null))
}

export const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }

// 'prompt' = show a button; 'ios' = explain the Share menu; '' = show nothing
export function getInstallMode() {
  if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone) return ''
  if (promptEvent) return 'prompt'
  // iPadOS reports itself as a Mac, but a Mac has no touch screen
  const ua = navigator.userAgent
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  return ios ? 'ios' : ''
}

export async function install() {
  const e = promptEvent
  if (!e) return
  set(null) // the browser allows each event to be used only once
  await e.prompt()
}
