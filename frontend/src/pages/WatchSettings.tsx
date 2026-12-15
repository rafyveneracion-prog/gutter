import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type WatchStatus } from '../api'
import Icon from '../components/Icon'
import { useToast } from '../components/Toasts'

function ago(iso: string | null): string {
  if (!iso) return 'not yet'
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 60) return `${s} s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  return new Date(iso).toLocaleString()
}

/** Settings › Auto-import: a folder on the PC whose new comics are added by themselves. */
export default function WatchSettings() {
  const toast = useToast()
  const [st, setSt] = useState<WatchStatus | null>(null)
  const [folder, setFolder] = useState('')
  const [subfolders, setSubfolders] = useState(true)
  const [busy, setBusy] = useState(false)
  // after "Turn on": comics already in the folder, waiting for "import them too?"
  const [existing, setExisting] = useState<number | null>(null)

  const load = useCallback(async () => {
    try {
      const s = await api.watch()
      setSt(s)
      return s
    } catch {
      return null
    }
  }, [])

  useEffect(() => {
    load().then((s) => {
      if (!s) return
      setFolder(s.folder || s.suggestions[0] || '')
      setSubfolders(s.subfolders)
    })
  }, [load])

  // keep the status fresh while it's on
  useEffect(() => {
    if (!st?.enabled) return
    const t = window.setInterval(load, 5000)
    return () => window.clearInterval(t)
  }, [st?.enabled, load])

  const fail = (e: unknown) => toast.show({ text: (e as Error).message, error: true })

  const turnOn = async () => {
    setBusy(true)
    try {
      const c = await api.checkWatchFolder(folder, subfolders)
      if (c.new > 0) setExisting(c.new)
      else await save(false)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const save = async (importExisting: boolean) => {
    setBusy(true)
    setExisting(null)
    try {
      const s = await api.setWatch({ enabled: true, folder, subfolders, import_existing: importExisting })
      setSt(s)
      setFolder(s.folder)
      toast.show({ text: importExisting ? 'Importing the comics in that folder…' : 'Watching the folder for new comics' })
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const turnOff = async () => {
    try {
      setSt(await api.setWatch({ enabled: false }))
    } catch (e) {
      fail(e)
    }
  }

  const changed = !!st && (st.folder !== folder || st.subfolders !== subfolders)

  return (
    <section className="settings-group">
      <h2>Auto-import</h2>
      <div className="setting">
        <div className="label">
          <div>Import new comics from a folder</div>
          <div>
            Choose a folder on your PC, like Downloads. New .cbz and .cbr files that land there are added to your library by themselves,
            once they’ve finished downloading. Your files are copied, never moved or deleted.
          </div>
        </div>
        {st?.enabled && (
          <label className="switch">
            <input type="checkbox" checked onChange={turnOff} aria-label="Auto-import on" />
            <span />
          </label>
        )}
      </div>

      <div className="setting watch-form">
        <label className="field" style={{ flex: 1, margin: 0 }}>
          Folder on the PC
          <input
            className="input mono"
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder="C:\Users\you\Downloads"
            spellCheck={false}
          />
          {st && st.suggestions.length > 0 && (
            <span className="chips" style={{ margin: '6px 0 0' }}>
              {st.suggestions.map((s) => (
                <button key={s} type="button" className={`chip${s === folder ? ' on' : ''}`} onClick={() => setFolder(s)}>
                  {s.split(/[\\/]/).pop()}
                </button>
              ))}
            </span>
          )}
        </label>
      </div>
      <div className="setting">
        <div className="label">
          <div>Include subfolders</div>
          <div>Also look inside folders within it (many downloads come in their own folder).</div>
        </div>
        <label className="switch">
          <input type="checkbox" checked={subfolders} onChange={(e) => setSubfolders(e.target.checked)} />
          <span />
        </label>
      </div>

      {existing !== null ? (
        <div className="setting watch-ask">
          <div className="label">
            <div>
              This folder already has {existing} comic{existing === 1 ? '' : 's'} that {existing === 1 ? 'isn’t' : 'aren’t'} in your library.
            </div>
            <div>Import {existing === 1 ? 'it' : 'them'} now too, or only comics that arrive from now on?</div>
          </div>
          <div className="watch-actions">
            <button className="btn primary" disabled={busy} onClick={() => save(true)}>
              Import {existing === 1 ? 'it' : `all ${existing}`}
            </button>
            <button className="btn" disabled={busy} onClick={() => save(false)}>
              Only new ones
            </button>
            <button className="btn ghost" onClick={() => setExisting(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        (!st?.enabled || changed) && (
          <div className="setting">
            <span style={{ flex: 1 }} />
            <button className="btn primary" disabled={busy || !folder.trim()} onClick={turnOn}>
              {st?.enabled ? 'Save folder' : 'Turn on auto-import'}
            </button>
          </div>
        )
      )}

      {st?.enabled && !changed && (
        <div className="setting">
          <div className="label">
            <div>
              {st.error ? (
                <span className="danger-text">{st.error}</span>
              ) : (
                <>
                  Watching · checked {ago(st.last_scan)}
                  {st.waiting > 0 && ` · ${st.waiting} file${st.waiting === 1 ? '' : 's'} still downloading`}
                </>
              )}
            </div>
            <div>{st.imported} comic{st.imported === 1 ? '' : 's'} imported from this folder so far</div>
            {st.recent.map((r) => (
              <div key={r.name + r.at} className="watch-row">
                <Icon name={r.status === 'imported' ? 'check' : r.status === 'failed' ? 'close' : 'library'} size={14} />
                <span className="name">
                  {r.comic_id ? <Link to={`/read/${r.comic_id}`}>{r.title || r.name}</Link> : r.name}
                  {r.status !== 'imported' && <span className="muted"> — {r.status === 'duplicate' ? 'already in your library' : r.error}</span>}
                </span>
                <span className="muted small">{ago(r.at)}</span>
              </div>
            ))}
          </div>
          <button
            className="btn"
            onClick={async () => {
              try {
                setSt(await api.scanWatchFolder())
              } catch (e) {
                fail(e)
              }
            }}
          >
            <Icon name="refresh" size={16} /> Check now
          </button>
        </div>
      )}
    </section>
  )
}
