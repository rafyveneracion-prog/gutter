import { useEffect, useState } from 'react'
import { formatBytes, type ServerInfo } from '../api'
import Icon from '../components/Icon'
import { useToast } from '../components/Toasts'
import { offlineSupported, remove, useOffline, useStorageEstimate } from '../offline'
import { pendingChanges } from '../sync'

type Device = 'android' | 'apple'

const guessDevice = (): Device => (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document ? 'apple' : 'android')

/** Settings › Offline reading: one-time setup per device, and what's downloaded. */
export default function OfflineSettings({ info }: { info: ServerInfo | null }) {
  const toast = useToast()
  const { records, jobs } = useOffline()
  const [device, setDevice] = useState<Device>(guessDevice)
  const [swReady, setSwReady] = useState(false)
  const est = useStorageEstimate([Object.keys(records).length, jobs.size])
  const ready = offlineSupported()
  const list = Object.entries(records).sort((a, b) => a[1].title.localeCompare(b[1].title))
  const total = list.reduce((n, [, r]) => n + r.bytes, 0)
  const waiting = pendingChanges()

  useEffect(() => {
    if (!ready) return
    navigator.serviceWorker.ready.then(() => setSwReady(true))
  }, [ready])

  const httpsUrl = info?.https_urls[0]

  return (
    <section className="settings-group">
      <h2>Offline reading</h2>

      {ready ? (
        <div className="setup-status ok">
          <Icon name="check" size={18} /> {swReady ? 'This device is set up for offline reading' : 'Getting ready for offline reading…'}
        </div>
      ) : (
        <div className="setup-status warn">
          <Icon name="lock" size={18} /> Set up once on each phone or tablet to read away from home
        </div>
      )}

      {ready ? (
        <div className="setting">
          <div className="label">
            <div>How to use it</div>
            <div>
              Tap a comic’s ⋯ and choose <b>Download for offline</b>, or open a collection and tap <b>Download all</b>. Downloaded comics
              show a <Icon name="download" size={12} /> badge and open with no connection. Progress and bookmarks you make away from home are
              sent to your PC when you’re back on your Wi-Fi.
              {waiting > 0 && ` (${waiting} change${waiting === 1 ? '' : 's'} waiting to sync.)`}
            </div>
            {/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches && (
              <div style={{ marginTop: 6 }}>
                <b>iPhone / iPad:</b> open this from your Home Screen (Share › Add to Home Screen). Safari can clear saved data of websites you
                haven’t opened for a week; Home Screen apps keep theirs.
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="setting">
            <div className="label">
              <div>Why a setup step?</div>
              <div>
                Phones only let a web app save itself and your comics on a secure (https) address. Your PC makes its own private certificate
                for that; each device trusts it once. It only works on your home network.
              </div>
            </div>
          </div>
          <div className="setting">
            <div className="label">
              <div>Your device</div>
            </div>
            <div className="segmented">
              <button className={device === 'android' ? 'on' : ''} onClick={() => setDevice('android')}>
                Android
              </button>
              <button className={device === 'apple' ? 'on' : ''} onClick={() => setDevice('apple')}>
                iPhone / iPad
              </button>
            </div>
          </div>
          {!info?.https_urls.length ? (
            <p className="setting muted">
              The secure address isn’t running. Restart the app on your PC with <b>start.bat</b>, then reload this page.
            </p>
          ) : (
            <ol className="setup-steps">
              <li>
                <a className="btn" href="/api/ca.crt" download="Gutter.crt">
                  <Icon name="download" size={16} /> Get the certificate
                </a>
              </li>
              {device === 'android' ? (
                <>
                  <li>
                    Open the phone’s <b>Settings</b> and search for <b>“CA certificate”</b> (usually Security › More security settings ›
                    Encryption &amp; credentials › Install a certificate › <b>CA certificate</b>).
                  </li>
                  <li>
                    Tap <b>Install anyway</b>, then pick <b>Gutter.crt</b> from Downloads.
                  </li>
                </>
              ) : (
                <>
                  <li>
                    Open this page in <b>Safari</b> and tap <b>Allow</b> when it asks to download a configuration profile.
                  </li>
                  <li>
                    Open the <b>Settings</b> app › <b>Profile Downloaded</b> (near the top) › <b>Install</b>.
                  </li>
                  <li>
                    Then <b>Settings › General › About › Certificate Trust Settings</b> and turn on <b>{info.ca_name || 'Gutter on …'}</b>.
                  </li>
                </>
              )}
              <li>
                Open the secure address{device === 'apple' ? ' in Safari' : ''}:{' '}
                {info.https_urls.map((u) => (
                  <a key={u} href={u} className="mono" style={{ display: 'block', marginTop: 4 }}>
                    {u}
                  </a>
                ))}
              </li>
              <li>
                Add it to your Home Screen ({device === 'apple' ? 'Share › Add to Home Screen' : 'Chrome menu ⋮ › Add to Home screen / Install app'}),
                and always open the app from there.
              </li>
            </ol>
          )}
          {info?.ca_fingerprint && (
            <div className="setting">
              <div className="label">
                <div>Certificate check (optional)</div>
                <div>
                  The certificate’s SHA-256 fingerprint, shown in the phone’s certificate details: <span className="mono">{info.ca_fingerprint}</span>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {ready && (
        <div className="setting">
          <div className="label">
            <div>Downloaded to this device</div>
            <div>
              {list.length ? `${list.length} comic${list.length === 1 ? '' : 's'} · ${formatBytes(total)}` : 'Nothing yet'}
              {est && est.quota > 0 && ` · ${formatBytes(Math.max(est.quota - est.usage, 0))} free for downloads`}
            </div>
            {list.map(([id, r]) => (
              <div key={id} className="download-row">
                <span>{r.title}</span>
                <span className="muted small">{formatBytes(r.bytes)}</span>
                <button
                  className="icon-btn"
                  aria-label={`Remove download of ${r.title}`}
                  onClick={() => remove(Number(id)).then(() => toast.show({ text: 'Download removed' }))}
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {ready && httpsUrl && !location.href.startsWith('https://') && (
        <p className="setting muted small">Phones and tablets: use {httpsUrl}</p>
      )}
    </section>
  )
}
