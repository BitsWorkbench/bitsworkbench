/**
 * The way from Python back to blocks (to-blocks.js, with its patterns) is a
 * part of its own, out of the first visit: it loads the first time Python is
 * to become blocks (the Python view, a Python file opened, a pack opened, a
 * mission's code), as a library's part does (blocks/libraries.js). Every
 * caller awaits `loadConverter()` before it converts, and has a way on when
 * the part cannot load (offline on a first visit, or gone after a deploy):
 * the program stays Python, as it is, and nothing of the student's changes.
 */

import { latePart, PART_TIMEOUT_MS } from '../ui/late-part.js'

let part = null
let loading = null

/** Fires `load` once the part is in: what was worked out without it can be again. */
export const converterLoads = new EventTarget()

/**
 * How long a request for the part may go unanswered: then it fails as
 * offline does, so a file waiting on it opens as Python and its saves are
 * free again (ui/app.js _openRef), and the student is told.
 */
export const CONVERTER_TIMEOUT_MS = PART_TIMEOUT_MS

// Waited on past a timeout, retried at a fresh address after a failure (ui/late-part.js).
const importPart = latePart(() => import('./to-blocks.js'), 'to-blocks', { timeout: CONVERTER_TIMEOUT_MS })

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
      loading = null
      return false
    })
  return loading
}

/** Whether the converter is in. */
export function converterLoaded() {
  return !!part
}

/** The part itself, or null until it is in (take-off.js, whose walk comes with it). */
export function converterPart() {
  return part
}

/**
 * Python as blocks: to-blocks.js pythonToBlocks once the part is in. Before
 * that, { ok: false, unavailable: true }, never a line that does not parse:
 * a caller that has not awaited loadConverter() treats it as "not now".
 */
export function pythonToBlocks(source, targetId, options) {
  return part ? part.pythonToBlocks(source, targetId, options) : { ok: false, unavailable: true }
}
