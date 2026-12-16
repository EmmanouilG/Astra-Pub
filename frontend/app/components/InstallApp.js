'use client'
import { useSyncExternalStore } from 'react'
import { subscribe, getInstallMode, install } from '../lib/installPrompt'

// Home page only. Shows nothing when the app is already installed or when the
// browser does not offer installation.
export default function InstallApp() {
  const mode = useSyncExternalStore(subscribe, getInstallMode, () => '')
  if (!mode) return null

  return (
    <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 text-center space-y-2">
      {mode === 'prompt' ? (
        <button
          onClick={install}
          className="text-blue-400 hover:text-blue-300 text-sm font-medium py-1.5 px-3 transition"
        >
          Install Astra-Pub as an app
        </button>
      ) : (
        <p className="text-gray-300 text-sm">
          To install Astra-Pub as an app, tap Share and then &quot;Add to Home Screen&quot;.
        </p>
      )}
      <p className="text-gray-500 text-xs">
        Projects stay on the device and in the browser or app where you create them.
      </p>
    </div>
  )
}
