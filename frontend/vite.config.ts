import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultClientConditions, defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const here = dirname(fileURLToPath(import.meta.url))
const MODEL = 'bubbles-640-int8-v1.onnx' // made by scripts/export_model.py
const ORT_FILES = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

/**
 * The phone-only version (npm run build:phone → dist-phone/): relative
 * addresses (it lives in a sub-folder on GitHub Pages), the bubble AI files,
 * its own service worker, and the list of files to keep for offline use.
 */
function phoneBuild(outDir: string): Plugin {
  return {
    name: 'gutter-phone',
    transformIndexHtml: (html) => html.replace(/(href|src)="\/(?!\/)/g, '$1="./'),
    closeBundle() {
      const out = resolve(here, outDir)
      rmSync(join(out, 'sw.js'), { force: true }) // the PC version's service worker
      mkdirSync(join(out, 'ort'), { recursive: true })
      for (const f of ORT_FILES) copyFileSync(resolve(here, 'node_modules/onnxruntime-web/dist', f), join(out, 'ort', f))
      const model = resolve(here, 'models', MODEL)
      if (!existsSync(model)) throw new Error(`Missing ${model}: run scripts/export_model.py first`)
      mkdirSync(join(out, 'models'), { recursive: true })
      copyFileSync(model, join(out, 'models', MODEL))
      const manifest = JSON.parse(readFileSync(join(out, 'manifest.webmanifest'), 'utf8'))
      manifest.start_url = './'
      manifest.scope = './'
      manifest.id = './'
      for (const icon of manifest.icons) icon.src = icon.src.replace(/^\//, '')
      writeFileSync(join(out, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2))
      // GitHub Pages: serve files as they are (no Jekyll processing)
      writeFileSync(join(out, '.nojekyll'), '')
      // the engine is loaded from ort/ (see resolve.conditions): drop the bundler's copy
      for (const f of readdirSync(join(out, 'assets'))) if (/^ort-wasm.*\.wasm$/.test(f)) rmSync(join(out, 'assets', f))
      // files: saved when the app is installed; lazy (big, AI): saved when first used
      const all = walk(out)
        .map((p) => relative(out, p).replace(/\\/g, '/'))
        .filter((f) => !['sw-phone.js', 'precache.json', '.nojekyll'].includes(f))
      const isLazy = (f: string) => /^(ort|models)\//.test(f)
      writeFileSync(
        join(out, 'precache.json'),
        JSON.stringify({ built: new Date().toISOString(), files: all.filter((f) => !isLazy(f)), lazy: all.filter(isLazy) }, null, 1),
      )
    },
  }
}

/**
 * The PC version leaves out the phone version's code: its on-device API and
 * bubble AI are swapped for empty stand-ins (*.pc.ts), and its service worker
 * isn't copied.
 */
const pcBuild: Plugin = {
  name: 'gutter-pc',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!/\/local\/(localApi|analyzer)$/.test(source)) return null
    const real = await this.resolve(source, importer, { ...options, skipSelf: true })
    return real ? real.id.replace(/\.ts$/, '.pc.ts') : null
  },
  closeBundle() {
    rmSync(resolve(here, 'dist', 'sw-phone.js'), { force: true })
  },
}

export default defineConfig(({ mode }) => {
  const phone = mode === 'phone'
  return {
    plugins: [react(), phone ? phoneBuild('dist-phone') : pcBuild],
    base: phone ? './' : '/',
    // ONNX Runtime's build that loads its engine from ort/ (copied there by
    // phoneBuild), so its extra threads start from that file, not our worker
    resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
    build: phone ? { outDir: 'dist-phone', chunkSizeWarningLimit: 1500 } : undefined,
    worker: { format: 'es' },
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    // In development the API runs on :8000 (start.bat); `npm run dev` proxies to it.
    server: {
      proxy: { '/api': 'http://localhost:8000' },
    },
  }
})
