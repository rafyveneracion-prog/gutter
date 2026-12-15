/**
 * Fits the app to whatever view the device gives it. Nothing here is specific
 * to one phone: it all comes from what the device itself reports.
 *
 *  --app-h        the visible height (window.innerHeight), steadier than CSS
 *                 viewport units in phone Home Screen apps.
 *  (The room under the tab bar for the phone's home bar comes straight from the
 *  phone: env(safe-area-inset-bottom), see --safe-bottom in styles.css.)
 *  theme-color    follows the tab bar (black in the reader), so any strip the
 *                 system paints outside the app matches what's next to it.
 */

export function appHeight(): number {
  return window.innerHeight
}

function update() {
  document.documentElement.style.setProperty('--app-h', `${appHeight()}px`)
  syncThemeColor()
}

function syncThemeColor() {
  const root = document.documentElement
  const color = root.classList.contains('in-reader') ? '#000000' : getComputedStyle(root).getPropertyValue('--surface').trim()
  if (!color) return
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  if (meta.content !== color) meta.content = color
}

export function trackViewport() {
  update()
  window.addEventListener('resize', update)
  window.visualViewport?.addEventListener('resize', update)
  window.addEventListener('orientationchange', () => setTimeout(update, 300))
  // iOS sometimes settles the size a moment after launch
  setTimeout(update, 500)
  // reader opened or closed, or the theme changed: follow it
  new MutationObserver(syncThemeColor).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })
}

/** What this device reports about its screen, for troubleshooting layout on a phone. */
export function screenInfo(): [string, string][] {
  const p = document.createElement('div')
  p.style.cssText =
    'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;width:100vw;' +
    'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)'
  const units = ['100vh', '100dvh', '100svh', '100lvh'].map((u) => {
    const d = document.createElement('div')
    d.style.cssText = `position:fixed;left:0;top:0;width:1px;visibility:hidden;height:${u}`
    document.body.appendChild(d)
    const hh = Math.round(d.getBoundingClientRect().height)
    d.remove()
    return `${u.slice(3)} ${hh}`
  })
  document.body.appendChild(p)
  const cs = getComputedStyle(p)
  const safe = ['top', 'right', 'bottom', 'left'].map((s) => Math.round(parseFloat(cs.getPropertyValue(`padding-${s}`)))).join(' / ')
  p.remove()
  const vv = window.visualViewport
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  return [
    ['Window', `${window.innerWidth} × ${window.innerHeight}`],
    ['Visible area', vv ? `${Math.round(vv.width)} × ${Math.round(vv.height)} at ${Math.round(vv.offsetTop)}` : '—'],
    ['Screen', `${screen.width} × ${screen.height} · ${window.devicePixelRatio}×`],
    ['Viewport units', units.join(' · ')],
    ['Safe areas (top / right / bottom / left)', safe],
    ['Home-bar room used', getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom').trim() || '—'],
    ['Opened as', standalone ? 'Home Screen app' : 'browser tab'],
    [
      'Status bar',
      // with a solid status bar the app starts below it, so the top safe area is 0
      standalone ? (parseFloat(safe) > 0 ? 'see-through (app under it)' : 'solid (app below it)') : '—',
    ],
    ['Status bar the page asks for', document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-status-bar-style"]')?.content ?? '—'],
    ['Browser', navigator.userAgent],
  ]
}
