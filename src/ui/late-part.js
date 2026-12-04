/**
 * A part the page loads when first needed (the converter, a library, the
 * Python editor), loaded so that a failure is never for good.
 *
 * A browser keeps a module that failed to load as failed for the life of the
 * page, however the network has come back: asked again at the same address,
 * it fails again at once. So after a failure the part is asked for at its
 * address with a query of its own, a fresh module. The address is the one
 * the error names (Chrome, Firefox), else the one the build's loader
 * preloaded (Safari names none). `name` is the part's file name without its
 * hash (`to-blocks`, `random`, `python-editor`).
 *
 * `timeout` (ms): a request that never answers fails after it, as offline
 * does; should the part come after all, a later call has it at once.
 *
 * Imports nothing, so a part's own loader can use it.
 */
export function latePart(load, name, { timeout = 0 } = {}) {
  let failedAt = null
  let tries = 0
  const named = new RegExp(`https?://[^\\s'"?]+/${name}-[^\\s'"?/]+\\.js`)
  const ask = () => {
    if (!failedAt) return load()
    return import(/* @vite-ignore */ `${failedAt}?try=${++tries}`)
  }
  return () => {
    const asked = ask()
    const answer = timeout
      ? Promise.race([asked, new Promise((resolve, reject) => setTimeout(() => reject(new Error(`${name} did not load in ${timeout} ms`)), timeout))])
      : asked
    return answer.catch((err) => {
      failedAt ??=
        named.exec(String(err?.message ?? ''))?.[0] ??
        document.querySelector(`link[rel="modulepreload"][href*="/${name}-"]`)?.href?.split('?')[0] ??
        null
      throw err
    })
  }
}
