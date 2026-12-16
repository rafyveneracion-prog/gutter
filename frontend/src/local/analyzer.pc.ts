/** Stand-in for analyzer.ts in the PC version's build (see localApi.pc.ts). */
import type { AnalyzerState, Speed } from './analyzer'

const idle: AnalyzerState = { model: 'idle', modelLoaded: 0, modelTotal: 0, error: '', busyComic: null, queued: 0 }

export const analyzer = {
  comic: (_id: number) => {},
  page: (_id: number, _page: number) => {},
  onChange: (_l: (comicId: number) => void) => () => {},
  state: idle,
}

export const useAnalyzer = (): AnalyzerState => idle

export const keepAwakeSupported = () => false
export const keepAwakeOn = () => false
export const setKeepAwake = (_on: boolean) => {}
export const getSpeed = (): Speed => 'balanced'
export const setSpeed = (_s: Speed) => {}
