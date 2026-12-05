/**
 * The app built with a Classroom address (src/classroom/config.js) pointing
 * at the tests' class service (classroom-server.mjs), in dist-classroom/,
 * and served until the test ends. Built again whenever src/ is newer than it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { preview } from './preview.mjs'

export const CLASS_PORT = Number(process.env.OCB_CLASS_PORT || 4191)
export const APP_PORT = Number(process.env.OCB_CLASS_APP_PORT || 4192)
export const CLASS_BASE = `http://127.0.0.1:${CLASS_PORT}/client/v1`
const OUT = 'dist-classroom'

function newest(dir) {
  let t = 0
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name)
    t = Math.max(t, f.isDirectory() ? newest(p) : fs.statSync(p).mtimeMs)
  }
  return t
}

/** Build (when stale) and serve the configured app: { url, close }. */
export async function configuredApp() {
  const built = fs.existsSync(`${OUT}/index.html`) ? fs.statSync(`${OUT}/index.html`).mtimeMs : 0
  const stamp = fs.existsSync(`${OUT}/.classroom-url`) ? fs.readFileSync(`${OUT}/.classroom-url`, 'utf8') : ''
  if (built < Math.max(newest('src'), fs.statSync('vite.config.js').mtimeMs, fs.statSync('index.html').mtimeMs) || stamp !== CLASS_BASE) {
    console.log(`  (building the app with a Classroom address into ${OUT}/)`)
    const r = spawnSync('npx', ['vite', 'build', '--outDir', OUT, '--emptyOutDir'], { stdio: 'ignore', env: { ...process.env, VITE_CLASSROOM_URL: CLASS_BASE } })
    if (r.status !== 0) throw new Error('the configured build failed')
    fs.writeFileSync(`${OUT}/.classroom-url`, CLASS_BASE)
  }
  return preview({ port: APP_PORT, outDir: OUT })
}
