/**
 * A `vite preview` server a test starts and is sure to stop. It runs in its
 * own process group, so stopping it reaches vite and not only the npx in
 * front of it, and it is stopped when the test's process ends for any
 * reason: done, failed, thrown or interrupted. A server already on the port
 * is never reused: it may be another checkout's build, left by a run that
 * died, and the test would pass or fail against the wrong app.
 */
import { spawn } from 'node:child_process'

async function reachable(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1500) })
    return true
  } catch {
    return false
  }
}

const running = new Set()
const stopAll = () => {
  for (const stop of running) stop()
}
process.on('exit', stopAll)
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => {
    stopAll()
    process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 })[signal])
  })
}

/** Serve `outDir` on `port` until the process ends: { url, close }. */
export async function preview({ port, outDir = 'dist' }) {
  const url = `http://localhost:${port}/`
  if (await reachable(url)) {
    throw new Error(`port ${port} is already serving something; stop it, or choose another port (see the test's OCB_ variables)`)
  }
  const proc = spawn('npx', ['vite', 'preview', '--outDir', outDir, '--port', String(port), '--strictPort'], { stdio: 'ignore', detached: true })
  const stop = () => {
    running.delete(stop)
    try {
      process.kill(-proc.pid, 'SIGTERM')
    } catch {
      // already gone
    }
  }
  running.add(stop)
  for (let i = 0; i < 120 && !(await reachable(url)); i++) {
    if (proc.exitCode !== null) break
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!(await reachable(url))) {
    stop()
    throw new Error(`vite preview of ${outDir}/ did not start on port ${port}`)
  }
  return { url, close: stop }
}
