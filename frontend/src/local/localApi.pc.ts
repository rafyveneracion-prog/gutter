/**
 * Stand-in for localApi.ts in the PC version's build (see vite.config.ts), so
 * the phone-only code (archive readers, bubble AI) isn't shipped to the PC.
 * Never called there: STANDALONE is false.
 */
import type { localApi as Real } from './localApi'

export const localApi = {} as typeof Real
export async function startLocal() {}
