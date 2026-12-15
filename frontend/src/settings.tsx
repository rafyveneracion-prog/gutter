import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, type Settings } from './api'

const DEFAULTS: Settings = {
  default_direction: 'ltr',
  theme: 'dark',
  bubble_mode_default: false,
  bubble_show_full_page: true,
  bubble_max_zoom: 2.5,
  page_flip: true,
  auto_detect: true,
}

interface Ctx {
  settings: Settings
  loaded: boolean
  update: (patch: Partial<Settings>) => Promise<void>
}

const SettingsContext = createContext<Ctx>({ settings: DEFAULTS, loaded: false, update: async () => {} })

function applyTheme(theme: Settings['theme']) {
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULTS)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    api
      .settings()
      .then(setSettings)
      .catch(() => {})
      .finally(() => setLoaded(true))
  }, [])

  useEffect(() => applyTheme(settings.theme), [settings.theme])

  const update = useCallback(async (patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }))
    setSettings(await api.saveSettings(patch))
  }, [])

  return <SettingsContext.Provider value={{ settings, loaded, update }}>{children}</SettingsContext.Provider>
}

export const useSettings = () => useContext(SettingsContext)
