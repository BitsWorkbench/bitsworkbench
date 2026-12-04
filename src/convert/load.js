/**
 * The way from Python back to blocks (to-blocks.js, with its patterns) is a
 * part of its own, out of the first visit: it loads the first time Python is
 * to become blocks (the Python view, a Python file opened, a pack opened, a
 * mission's code), as a library's part does (blocks/libraries.js). Every
 * caller awaits `loadConverter()` before it converts, and has a way on when
 * the part cannot load (offline on a first visit, or gone after a deploy):
 * the program stays Python, as it is, and nothing of the student's changes.
 */

let part = null
let loading = null
let failedAt = null
let tries = 0

/** Fires `load` once the part is in: what was worked out without it can be again. */
export const converterLoads = new EventTarget()

/**
 * The part's module. A browser keeps a module that failed to load as failed
 * for the life of the page, however the network has come back: a try after
 * a failure asks for the part's address with a query of its own, a fresh
 * module. (Chrome and Firefox name the address in the error; Safari does
 * not, and the address is the one the build's loader preloaded.)
 */
function importPart() {
  if (!failedAt) return import('./to-blocks.js')
  return import(/* @vite-ignore */ `${failedAt}?try=${++tries}`)
}

/**
 * Bring the converter in (once; later calls share the promise). Resolves
 * true once it is in, false when it could not load (a later call tries again).
 */
export function loadConverter() {
  if (part) return Promise.resolve(true)
  loading ??= importPart()
    .then((m) => {
      // No module: the part was gone after a deploy and the page is reloading
      // onto the new build (ui/new-build.js), the student's work saved.
      if (!m?.pythonToBlocks) throw new Error('the converter part is missing')
      part = m
      converterLoads.dispatchEvent(new Event('load'))
      return true
    })
    .catch((err) => {
      console.warn('Python to blocks did not load', err)
      failedAt ??=
        /https?:\/\/[^\s'"?]+\/to-blocks-[^\s'"?/]+\.js/.exec(String(err?.message ?? ''))?.[0] ??
        document.querySelector('link[rel="modulepreload"][href*="/to-blocks-"]')?.href?.split('?')[0] ??
        null
      loading = null
      return false
    })
  return loading
}

/** Whether the converter is in. */
export function converterLoaded() {
  return !!part
}

/**
 * Python as blocks: to-blocks.js pythonToBlocks once the part is in. Before
 * that, { ok: false, unavailable: true }, never a line that does not parse:
 * a caller that has not awaited loadConverter() treats it as "not now".
 */
export function pythonToBlocks(source, targetId, options) {
  return part ? part.pythonToBlocks(source, targetId, options) : { ok: false, unavailable: true }
}
