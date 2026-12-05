/**
 * A part the page loads when first needed (the converter, a library, the
 * Python editor), loaded so that a failure is never for good.
 *
 * A browser keeps a module that failed to load as failed for the life of the
 * page, however the network has come back: asked again at the same address,
 * it fails again at once. So after a failure the part is asked for at its
 * address with a query of its own (`?try=n`, which the service worker
 * ignores, so offline its cached copy answers), a fresh module. The address
 * is the one the error names (Chrome, Firefox), else the one the build's
 * loader preloaded (Safari names none). `name` is the part's file name
 * without its hash (`to-blocks`, `random`, `python-editor`).
 *
 * `timeout` (ms): a request that has not answered by then fails, as offline
 * does, but is not given up: the next call waits on the same request (with a
 * timeout of its own), so a slow connection gets the part in the end, and
 * should it come between calls, the next has it at once. Only a request that
 * fails is asked again at a fresh address.
 *
 * Imports nothing, so a part's own loader can use it.
 */

/** How long a part may take before the page carries on without it. */
export const PART_TIMEOUT_MS = 20_000

export function latePart(load, name, { timeout = 0 } = {}) {
  let failedAt = null
  let tries = 0
  let pending = null // the request under way or answered; null once it has failed
  const named = new RegExp(`https?://[^\\s'"?]+/${name}-[^\\s'"?/]+\\.js`)
  const ask = () => {
    if (pending) return pending
    const asked = failedAt ? import(/* @vite-ignore */ `${failedAt}?try=${++tries}`) : load()
    pending = asked
    asked.catch((err) => {
      if (pending === asked) pending = null
      failedAt ??=
        named.exec(String(err?.message ?? ''))?.[0] ??
        document.querySelector(`link[rel="modulepreload"][href*="/${name}-"]`)?.href?.split('?')[0] ??
        null
    })
    return asked
  }
  return () => {
    const asked = ask()
    if (!timeout) return asked
    let timer
    const late = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${name} did not load in ${timeout} ms`)), timeout)
    })
    return Promise.race([asked, late]).finally(() => clearTimeout(timer))
  }
}
