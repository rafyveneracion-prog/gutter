/** Phone-only version: what's kept on this device, and the bubble AI. */
import { useEffect, useState } from 'react'
import { api, formatBytes, type ServerInfo } from '../api'
import Icon from '../components/Icon'
import { useAnalyzer } from '../local/analyzer'
import { useStorageEstimate } from '../offline'

const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

export function aiStatusText(s: ReturnType<typeof useAnalyzer>): string {
  if (s.model === 'error') return s.error
  if (s.model === 'loading')
    return s.modelTotal ? `Downloading the bubble AI… ${Math.round((s.modelLoaded / s.modelTotal) * 100)}%` : 'Starting the bubble AI…'
  if (s.busyComic !== null) return `Finding bubbles${s.queued ? ` (${s.queued} more queued)` : ''}`
  if (s.model === 'ready') return 'Ready'
  return 'Downloads once (about 40 MB) the first time a comic is analyzed, then works offline'
}

export default function DeviceSettings() {
  const [info, setInfo] = useState<ServerInfo | null>(null)
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const ai = useAnalyzer()
  const est = useStorageEstimate([info])

  useEffect(() => {
    api.serverInfo().then(setInfo).catch(() => {})
    navigator.storage?.persisted?.().then(setPersisted, () => setPersisted(null))
  }, [])

  const protect = async () => {
    const ok = await navigator.storage?.persist?.().catch(() => false)
    setPersisted(!!ok)
  }

  return (
    <section className="settings-group">
      <h2>On this device</h2>
      {!installed() && (
        <div className="setting">
          <div className="label">
            <div>
              <Icon name="download" size={16} /> Add Gutter to your Home Screen
            </div>
            <div>
              In Safari, tap Share › <b>Add to Home Screen</b>. It then opens like an app, works with no connection, and Safari won’t clear your
              comics when you haven’t opened it for a while.
            </div>
          </div>
        </div>
      )}
      <div className="setting">
        <div className="label">
          <div>Library</div>
          <div>
            {info ? `${info.comic_count} comic${info.comic_count === 1 ? '' : 's'} · ${formatBytes(info.library_bytes)}` : '…'}
            {est && est.quota > 0 && ` · ${formatBytes(est.usage)} used of ${formatBytes(est.quota)} this app may use`}
          </div>
          <div>Your comics, progress and bookmarks are kept only on this device. Deleting Gutter from the Home Screen deletes them too.</div>
        </div>
      </div>
      {persisted === false && (
        <div className="setting">
          <div className="label">
            <div>Protect your library</div>
            <div>Ask the browser never to clear Gutter’s storage when the device runs low on space.</div>
          </div>
          <button className="btn" onClick={protect}>
            Protect
          </button>
        </div>
      )}
      <div className="setting">
        <div className="label">
          <div>Bubble AI</div>
          <div>{aiStatusText(ai)}</div>
          <div>Runs on this device; nothing is uploaded anywhere.</div>
        </div>
      </div>
    </section>
  )
}
