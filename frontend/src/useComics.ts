import { useCallback, useEffect, useState } from 'react'
import { api, connection, type Comic } from './api'
import { prune } from './offline'
import { analyzer } from './local/analyzer'
import { STANDALONE } from './local/mode'

/** Library list; polls while bubble analysis is running so badges update. */
export function useComics() {
  const [comics, setComics] = useState<Comic[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      const list = await api.comics()
      setComics(list)
      setError(null)
      if (connection.reachable) prune(list) // drop downloads of comics deleted on the PC
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  // phone-only version: update badges as soon as a page has been analyzed
  useEffect(() => (STANDALONE ? analyzer.onChange(() => document.visibilityState === 'visible' && reload()) : undefined), [reload])

  // Poll fast while bubbles are being analyzed (badges update), otherwise now
  // and then so comics from the auto-import folder show up by themselves.
  const busy = comics?.some((c) => c.bubble_status === 'pending' || c.bubble_status === 'processing')
  useEffect(() => {
    const t = window.setInterval(() => document.visibilityState === 'visible' && reload(), busy ? 5000 : 20000)
    const onShow = () => document.visibilityState === 'visible' && reload()
    document.addEventListener('visibilitychange', onShow)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [busy, reload])

  return { comics, error, reload }
}
