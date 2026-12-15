import { useSyncExternalStore } from 'react'
import { connection } from './api'

/** False while the PC can't be reached (away from home): the app runs on what's saved on this device. */
export function useReachable(): boolean {
  return useSyncExternalStore(connection.subscribe, () => connection.reachable)
}
