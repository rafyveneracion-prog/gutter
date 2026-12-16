/**
 * Phone-only version: how to add Gutter to the Home Screen, for the device in
 * hand. Installed, it opens like an app, works offline, and (on iPhone) Safari
 * won't clear its storage after a few weeks without use.
 */
import { useEffect, useState } from 'react'

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

// Chrome on Android offers its own install dialog; catch the offer as early as possible.
let offer: InstallPrompt | null = null
const offerListeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    offer = e as InstallPrompt
    offerListeners.forEach((l) => l())
  })
  window.addEventListener('appinstalled', () => {
    offer = null
    offerListeners.forEach((l) => l())
  })
}

export const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

function device(): 'ios' | 'android' | 'other' {
  const ua = navigator.userAgent
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'
  if (/Android/.test(ua)) return 'android'
  return 'other'
}

/** The steps as text, plus an Install button where the browser offers one. */
export default function InstallHint() {
  const [, rerender] = useState(0)
  useEffect(() => {
    const l = () => rerender((n) => n + 1)
    offerListeners.add(l)
    return () => {
      offerListeners.delete(l)
    }
  }, [])
  if (isInstalled()) return null

  const d = device()
  const steps =
    d === 'ios' ? (
      <>
        In <b>Safari</b>, tap the Share button (the square with an arrow), then <b>Add to Home Screen</b>.
      </>
    ) : d === 'android' ? (
      <>
        In <b>Chrome</b>, tap the ⋮ menu, then <b>Add to Home screen</b> or <b>Install app</b>.
      </>
    ) : (
      <>Open this page on your phone, or use your browser’s menu to install it as an app.</>
    )
  const why =
    d === 'ios'
      ? 'It then opens like an app, works with no connection, and Safari won’t clear your comics after a few weeks without use.'
      : 'It then opens like an app and works with no connection.'

  const install = async () => {
    const o = offer
    if (!o) return
    offer = null
    await o.prompt().catch(() => {})
    rerender((n) => n + 1)
  }

  return (
    <div className="install-hint">
      <div>
        {steps} {why}
      </div>
      {offer && (
        <button className="btn primary" onClick={install}>
          Install Gutter
        </button>
      )}
    </div>
  )
}
