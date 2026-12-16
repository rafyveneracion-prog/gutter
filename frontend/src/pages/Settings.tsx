import { useEffect, useState } from 'react'
import { api, formatBytes, type DetectorStatus, type ServerInfo } from '../api'
import { screenInfo } from '../viewport'
import { useSettings } from '../settings'
import OfflineSettings from './OfflineSettings'
import WatchSettings from './WatchSettings'
import About from './About'
import DeviceSettings, { aiStatusText } from './DeviceSettings'
import { useAnalyzer } from '../local/analyzer'
import { STANDALONE } from '../local/mode'

function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  )
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map(([v, label]) => (
        <button key={v} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

export default function SettingsPage() {
  const { settings, update } = useSettings()
  const [info, setInfo] = useState<ServerInfo | null>(null)
  const [det, setDet] = useState<DetectorStatus | null>(null)
  const ai = useAnalyzer()

  useEffect(() => {
    if (STANDALONE) return
    api.serverInfo().then(setInfo).catch(() => {})
    api.detector().then(setDet).catch(() => {})
  }, [])

  const detText = STANDALONE
    ? aiStatusText(ai)
    : !det
    ? '…'
    : !det.installed
      ? 'AI packages not installed. Bubbles can still be added by hand.'
      : det.error
        ? det.error
        : det.busy || det.queued
          ? `Working (${det.queued} queued)`
          : det.loaded
            ? 'Ready'
            : 'Installed, loads on first use'

  return (
    <div className="page" style={{ maxWidth: 720 }}>
      <div className="page-header">
        <h1>Settings</h1>
      </div>

      <section className="settings-group">
        <h2>Reading</h2>
        <div className="setting">
          <div className="label">
            <div>Default reading direction</div>
            <div>Each comic can override this from its ⋮ menu.</div>
          </div>
          <Segmented
            value={settings.default_direction}
            options={[
              ['ltr', 'Western →'],
              ['rtl', '← Manga'],
            ]}
            onChange={(v) => update({ default_direction: v })}
          />
        </div>
        <div className="setting">
          <div className="label">
            <div>Theme</div>
          </div>
          <Segmented
            value={settings.theme}
            options={[
              ['dark', 'Dark'],
              ['light', 'Light'],
              ['system', 'System'],
            ]}
            onChange={(v) => update({ theme: v })}
          />
        </div>
      </section>

      <section className="settings-group">
        <h2>Bubble mode</h2>
        <div className="setting">
          <div className="label">
            <div>Open comics in bubble mode</div>
            <div>Pop out speech bubbles one at a time as you scroll or swipe. Swipe up or double-tap a bubble to start; double-tap again to stop. Wrong order? Press and hold the bubble that should come next.</div>
          </div>
          <Switch checked={settings.bubble_mode_default} onChange={(v) => update({ bubble_mode_default: v })} />
        </div>
        <div className="setting">
          <div className="label">
            <div>Show the whole page first</div>
            <div>See the full page before zooming into its first bubble.</div>
          </div>
          <Switch checked={settings.bubble_show_full_page} onChange={(v) => update({ bubble_show_full_page: v })} />
        </div>
        <div className="setting">
          <div className="label">
            <div>Bubble size</div>
            <div>Popped-out bubbles grow up to {settings.bubble_max_zoom.toFixed(1)}×</div>
          </div>
          <input
            type="range"
            min={1.25}
            max={5}
            step={0.25}
            value={settings.bubble_max_zoom}
            onChange={(e) => update({ bubble_max_zoom: Number(e.target.value) })}
          />
        </div>
        <div className="setting">
          <div className="label">
            <div>Page flip animation</div>
            <div>Turn pages with a page-curl, like a real book.</div>
          </div>
          <Switch checked={settings.page_flip} onChange={(v) => update({ page_flip: v })} />
        </div>
        <div className="setting">
          <div className="label">
            <div>Find bubbles automatically</div>
            <div>Analyze new comics with the bubble AI when they’re added. Status: {detText}</div>
          </div>
          <Switch checked={settings.auto_detect} onChange={(v) => update({ auto_detect: v })} />
        </div>
      </section>

      {STANDALONE ? (
        <>
          <DeviceSettings />
          <section className="settings-group">
            <h2>Troubleshooting</h2>
            <ScreenInfo />
          </section>
        </>
      ) : (
        <>
          <WatchSettings />
          <OfflineSettings info={info} />
          <ServerSettings info={info} />
        </>
      )}
      <About />
    </div>
  )
}

function ScreenInfo() {
  return (
    <details className="setting screen-info">
      <summary>Screen info (for troubleshooting)</summary>
      <dl>
        {screenInfo().map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

function ServerSettings({ info }: { info: ServerInfo | null }) {
  return (
      <section className="settings-group">
        <h2>Server</h2>
        <div className="setting">
          <div className="label">
            <div>Open on your phone</div>
            <div>Connect your phone to the same Wi-Fi, then open:</div>
            {(info?.https_urls.length ? info.https_urls : info?.urls)?.map((u) => (
              <div key={u} style={{ marginTop: 6 }}>
                <code className="url">{u}</code>
              </div>
            ))}
            {info?.https_urls.length ? (
              <div style={{ marginTop: 6 }}>The secure address needs the one-time setup under Offline reading. Without it, use {info.urls[0]}.</div>
            ) : null}
            <div style={{ marginTop: 6 }}>
              Tip: give your PC a fixed address in your router (“DHCP reservation”), so the phone’s saved app keeps working.
            </div>
          </div>
        </div>
        <div className="setting">
          <div className="label">
            <div>Library</div>
            <div>
              {info ? `${info.comic_count} comics · ${formatBytes(info.library_bytes)}` : '…'}
              {info && !info.cbr_supported && ' · CBR needs 7-Zip installed'}
            </div>
            <div>{info?.data_dir}</div>
          </div>
        </div>
        <ScreenInfo />
      </section>
  )
}
