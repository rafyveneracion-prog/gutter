/**
 * True in the phone-only build (npm run build:phone): no PC, everything is
 * stored and analyzed on the device. Fixed at build time, so the other
 * version's code is left out of each build.
 */
export const STANDALONE = import.meta.env.VITE_STANDALONE === '1'
