import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, HashRouter } from 'react-router-dom'
import App from './App'
import { SettingsProvider } from './settings'
import { ToastProvider } from './components/Toasts'
import './styles.css'
import { trackViewport } from './viewport'
import { STANDALONE } from './local/mode'
import { startLocal } from './local/localApi'

trackViewport() // real screen height (fixes a gap under the tab bar in iPhone Home Screen apps)

const root = createRoot(document.getElementById('root')!)

function render() {
  // The phone-only version lives in a sub-folder (GitHub Pages) that can only
  // serve index.html, so its screens are addressed after a "#".
  const Router = STANDALONE ? HashRouter : BrowserRouter
  root.render(
    <StrictMode>
      <Router>
        <SettingsProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </SettingsProvider>
      </Router>
    </StrictMode>,
  )
}

/**
 * Phone-only version: the service worker serves the page images from the
 * device's storage, so it must be in charge before anything is shown.
 */
async function startPhone() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext || !('indexedDB' in window)) {
    root.render(
      <div className="page">
        <div className="empty">
          <h2>This browser can’t keep comics</h2>
          <p>Open Gutter in Safari (not a private tab), then tap Share › Add to Home Screen.</p>
        </div>
      </div>,
    )
    return
  }
  await navigator.serviceWorker.register('sw-phone.js', { scope: './' })
  if (!navigator.serviceWorker.controller) {
    // first visit: the worker installs (saves the app), then takes over this page
    await navigator.serviceWorker.ready
    await new Promise<void>((resolve) => {
      if (navigator.serviceWorker.controller) return resolve()
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true })
      setTimeout(resolve, 3000)
    })
    if (!navigator.serviceWorker.controller) {
      // the worker is running but didn't take over: a fresh load puts it in charge
      if (!sessionStorage.getItem('workerReload')) {
        sessionStorage.setItem('workerReload', '1')
        location.reload()
        return
      }
    }
  }
  // Pages served by the worker are "cross-origin isolated" (the bubble AI can
  // use several cores); the very first page wasn't, so load it once more.
  if (!window.crossOriginIsolated && !sessionStorage.getItem('isolationReload')) {
    sessionStorage.setItem('isolationReload', '1')
    location.reload()
    return
  }
  await startLocal()
  render()
}

if (STANDALONE) {
  startPhone().catch((e) => {
    console.error(e)
    render()
  })
} else {
  // The service worker lets the app open with no connection (offline reading).
  // Browsers only allow it on secure addresses (https, or localhost).
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
  }
  render()
}
