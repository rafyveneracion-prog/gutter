/** Phone-only version: what's kept on this device, and the bubble AI. */
import { useEffect, useState } from 'react'
import { api, formatBytes, type ServerInfo } from '../api'
import Icon from '../components/Icon'
import { getSpeed, keepAwakeOn, keepAwakeSupported, setKeepAwake, setSpeed, useAnalyzer, type Speed } from '../local/analyzer'
import { BASE_CONFIDENCE } from '../local/guesses'
import { forget, useLearned } from '../local/learn'
import { useStorageEstimate } from '../offline'

const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

const SPEED_TEXT: Record<Speed, string> = {
  cool: 'Uses one core and rests twice as long as it works. The phone stays cool; a comic takes several times longer.',
  balanced: 'Uses two cores and rests as long as it works: much less heat than Fast, at about a third of its pace.',
  fast: 'Uses up to four cores with no rest. Quickest, but the phone gets hot (especially while charging).',
}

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
  const [awake, setAwake] = useState(keepAwakeOn)
  const [speed, setSpeedState] = useState(getSpeed)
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
          <div>
            Runs on this device; nothing is uploaded anywhere. It works while Gutter is open (on any screen, also while you read). Phones pause
            web apps in the background, so it carries on where it left off when you come back.
          </div>
        </div>
      </div>
      <div className="setting">
        <div className="label">
          <div>Bubble AI speed</div>
          <div>{SPEED_TEXT[speed]}</div>
        </div>
        <div className="segmented">
          {(['cool', 'balanced', 'fast'] as const).map((s) => (
            <button
              key={s}
              className={s === speed ? 'on' : ''}
              onClick={() => {
                setSpeed(s)
                setSpeedState(s)
              }}
            >
              {s[0].toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>
      {keepAwakeSupported() && (
        <div className="setting">
          <div className="label">
            <div>Keep the screen on while finding bubbles</div>
            <div>So a new comic gets analyzed even if you put the phone down with Gutter open. The screen locks as usual once it’s done.</div>
          </div>
          <label className="switch">
            <input
              type="checkbox"
              checked={awake}
              onChange={(e) => {
                setKeepAwake(e.target.checked)
                setAwake(e.target.checked)
              }}
            />
            <span />
          </label>
        </div>
      )}
      <Learning />
    </section>
  )
}

const pct = (v: number) => `${Math.round(v * 100)}%`

function Learning() {
  const l = useLearned()
  const [busy, setBusy] = useState(false)
  const changed = l.th[0] !== BASE_CONFIDENCE || l.th[1] !== BASE_CONFIDENCE || l.orderAfter > l.orderBefore
  const startOver = async () => {
    if (!confirm('Forget what Gutter learned from your fixes? Your fixed pages stay as they are.')) return
    setBusy(true)
    await forget().finally(() => setBusy(false))
  }
  return (
    <div className="setting">
      <div className="label">
        <div>Learning from your fixes</div>
        {l.fixedPages === 0 ? (
          <div>
            Every page you fix with ✏️ teaches Gutter which of the AI’s guesses to show and how you read bubbles. It then adjusts the bubbles on
            every page you haven’t fixed.
          </div>
        ) : (
          <>
            <div>
              Learned from {l.fixedPages} fixed page{l.fixedPages === 1 ? '' : 's'}.
            </div>
            <div>
              Shows a speech bubble when the AI is at least {pct(l.th[0])} sure, and other text (captions, sound effects) at {pct(l.th[1])}
              {changed ? ` (it started at ${pct(BASE_CONFIDENCE)}).` : '. No change needed yet.'}
            </div>
            {l.orderPages > 0 && (
              <div>
                Reading order:{' '}
                {l.orderAfter > l.orderBefore
                  ? `adjusted to you. It now gets ${l.orderAfter} of the ${l.orderPages} pages you ordered right (the standard order got ${l.orderBefore}).`
                  : `the standard order already matches ${l.orderBefore} of the ${l.orderPages} pages you ordered${l.orderPages < 3 ? '; it adjusts after 3 pages' : ''}.`}
              </div>
            )}
          </>
        )}
      </div>
      {(l.fixedPages > 0 || changed) && (
        <button className="btn" onClick={startOver} disabled={busy}>
          Start over
        </button>
      )}
    </div>
  )
}
