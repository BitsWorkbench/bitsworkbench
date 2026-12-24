/**
 * The app built with a Classroom address (src/classroom/config.js) pointing
 * at the tests' class service (classroom-server.mjs), in dist-classroom/,
 * and served until the test ends. Built again whenever src/ is newer than it.
 *
 * The address built in names port 4191, but nothing need listen there: a test
 * starts its class service on a free port and `routeClass` sends the
 * browser's requests for the built-in address to it, so two runs on one
 * computer never meet on a port. The app is served on a free port too.
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { preview } from './preview.mjs'

export const CLASS_PORT = Number(process.env.OCB_CLASS_PORT || 4191)
export const CLASS_BASE = `http://127.0.0.1:${CLASS_PORT}/client/v1`

/** A port nothing on this computer listens on just now. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })
}

/** Send `context`'s requests for the built-in class address to the class service at `base`. */
export async function routeClass(context, base) {
  const from = new URL(CLASS_BASE).origin
  const to = new URL(base).origin
  if (from === to) return
  await context.route((url) => url.origin === from, (route) => route.continue({ url: to + route.request().url().slice(from.length) }))
}
const OUT = 'dist-classroom'

function newest(dir) {
  let t = 0
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name)
    t = Math.max(t, f.isDirectory() ? newest(p) : fs.statSync(p).mtimeMs)
  }
  return t
}

const stale = () => {
  const built = fs.existsSync(`${OUT}/index.html`) ? fs.statSync(`${OUT}/index.html`).mtimeMs : 0
  const stamp = fs.existsSync(`${OUT}/.classroom-url`) ? fs.readFileSync(`${OUT}/.classroom-url`, 'utf8') : ''
  return built < Math.max(newest('src'), fs.statSync('vite.config.js').mtimeMs, fs.statSync('index.html').mtimeMs) || stamp !== CLASS_BASE
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * One build at a time on this computer: two runs that both find the build stale must not build
 * into one folder at once. The lock names its holder, so one left by a run that died is taken over.
 */
async function locked(fn) {
  const lock = `${OUT}.lock`
  for (const end = Date.now() + 10 * 60_000; ; await new Promise((r) => setTimeout(r, 500))) {
    try {
      fs.mkdirSync(lock)
      break
    } catch {
      const holder = Number(fs.existsSync(`${lock}/pid`) ? fs.readFileSync(`${lock}/pid`, 'utf8') : 0)
      if (holder && !alive(holder)) fs.rmSync(lock, { recursive: true, force: true })
      if (Date.now() > end) throw new Error(`${lock} is held by process ${holder}`)
    }
  }
  fs.writeFileSync(`${lock}/pid`, String(process.pid))
  try {
    return await fn()
  } finally {
    fs.rmSync(lock, { recursive: true, force: true })
  }
}

/** Build (when stale) and serve the configured app: { url, close }. */
export async function configuredApp() {
  if (stale()) {
    await locked(() => {
      if (!stale()) return // another run built it while this one waited
      console.log(`  (building the app with a Classroom address into ${OUT}/)`)
      // Built beside and moved into place, so a run serving the old build never sees half of one.
      const tmp = `${OUT}.${process.pid}`
      const r = spawnSync('npx', ['vite', 'build', '--outDir', tmp, '--emptyOutDir'], { stdio: 'ignore', env: { ...process.env, VITE_CLASSROOM_URL: CLASS_BASE } })
      if (r.status !== 0) {
        fs.rmSync(tmp, { recursive: true, force: true })
        throw new Error('the configured build failed')
      }
      fs.writeFileSync(`${tmp}/.classroom-url`, CLASS_BASE)
      fs.rmSync(OUT, { recursive: true, force: true })
      fs.renameSync(tmp, OUT)
    })
  }
  return preview({ port: Number(process.env.OCB_CLASS_APP_PORT) || (await freePort()), outDir: OUT })
}
