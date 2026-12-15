import { useCallback, useEffect, useState } from 'react'
import { api, type Collection } from './api'

export function useCollections() {
  const [collections, setCollections] = useState<Collection[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      setCollections(await api.collections())
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  return { collections, error, reload }
}
