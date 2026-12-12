/**
 * Keeps a page that is open across a deploy on the right build.
 *
 * The service worker keeps the site for offline use. A new build's service
 * worker takes over as soon as it is installed, so the next visit, or the
 * installed app's next start, is the new build. A page already open stays on
 * the build it started from.
 *
 * While the page is open it asks for a new service worker when the student
 * comes back to it, when it is back online, and every half hour; offline, the
 * question fails quietly. When a new build takes over the page, a small
 * notice says a new version is ready, and Update reloads onto it, the work
 * saved first. If a reload would cost something (a running program, a
 * connected board, a file that could not be saved), Update says so and waits
 * for Update anyway. In a class, a deploy never reloads every open tab at once.
 * A page the student only just opened and has not touched (a plain reload,
 * which the old build serves while the new one installs) reloads onto the
 * new build at once instead.
 *
 * Until then, a part the page loads only when it is first needed (the
 * simulator's picture, its worker, their styles) may be gone with the old
 * build, and the simulator would stop before it started. The page then is
 * already broken: it saves the student's work and reloads once onto the new
 * build. A reload within the last minute is not repeated, so a part that is
 * really missing can never make the page reload over and over.
 */
import { t } from '../i18n/index.js'
import { notice } from './notify.js'

const LAST_RELOAD = 'opencodebot.newBuildReload'
const QUIET_MS = 60_000
const CHECK_EVERY_MS = 30 * 60_000
// A page this new, not yet touched, is one the student only just opened.
const UNTOUCHED_MS = 2 * 60_000

// Chrome, Firefox and Safari say a module failed to load in these words.
const MISSING_PART = /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i

/** True for the error a page gets when one of its parts is no longer on the server. */
export function isMissingPart(err) {
  return MISSING_PART.test(String(err?.message ?? err ?? ''))
}

let reloadOnce = () => false

/**
 * If the server no longer has `url`, the page reloads onto the new build.
 * Resolves true when the page is reloading.
 */
export async function reloadIfGone(url) {
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store' })
    return res.status === 404 && reloadOnce()
  } catch {
    return false // offline: the part is not missing, the network is
  }
}

/**
 * For a part that fails without naming itself (a worker whose script would
 * not load): if this page's own build is gone from the server, the part was
 * too, and the page reloads onto the new build. Resolves true when it does.
 */
export function reloadIfStale() {
  const entry = document.querySelector('script[type="module"][src]')
  return entry ? reloadIfGone(entry.src) : Promise.resolve(false)
}

/**
 * @param {{ save: () => void, costs: () => Promise<string[]>, reload?: () => void }} app
 *   save puts the student's work where a reload finds it; costs saves what
 *   else it can and says, a sentence each, what a reload would still cost;
 *   reload is for tests
 */
export function followNewBuilds({ save, costs, reload = () => location.reload() }) {
  reloadOnce = () => {
    try {
      if (Date.now() - Number(sessionStorage.getItem(LAST_RELOAD) || 0) < QUIET_MS) return false
      sessionStorage.setItem(LAST_RELOAD, String(Date.now()))
    } catch {
      return false // with no way to remember the reload, a loop is possible: do not start one
    }
    save()
    reload()
    return true
  }

  offerNewBuilds({ save, costs, reload })

  // A late part's module or its styles (Vite's loader says which). The server
  // is asked first: a part that failed on a flaky network, or offline, is not
  // gone, and the page carries on (the Python editor, loaded on the first
  // switch to Python, then leaves its text box as the editor).
  window.addEventListener('vite:preloadError', (e) => {
    const url = /https?:\/\/[^\s'"]+/.exec(String(e.payload?.message ?? ''))?.[0]
    if (url) reloadIfGone(url)
    else reloadIfStale()
  })
  window.addEventListener('unhandledrejection', (e) => {
    if (isMissingPart(e.reason) && reloadOnce()) e.preventDefault()
  })
  // A stylesheet fails with no error a script sees: one added later says so
  // to the window; one the page linked is empty, or has no sheet, once the
  // page has loaded (the server is asked before anything reloads).
  window.addEventListener(
    'error',
    (e) => {
      if (e.target instanceof HTMLLinkElement && e.target.rel === 'stylesheet') reloadIfGone(e.target.href)
    },
    true,
  )
  const checkSheets = () => {
    for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
      let empty = true
      try {
        empty = !link.sheet || link.sheet.cssRules.length === 0
      } catch {
        empty = false // another site's sheet: its rules are not ours to read
      }
      if (empty) reloadIfGone(link.href)
    }
  }
  if (document.readyState === 'complete') checkSheets()
  else window.addEventListener('load', checkSheets, { once: true })
}

const TOUCHES = ['pointerdown', 'keydown']

// True when the page a reload would get is another build than this one: its
// entry script differs (each build names its own). Asked of the service
// worker, as a reload would be; unanswered, it is not.
async function servedNewer() {
  const mine = document.querySelector('script[type="module"][src]')?.src
  if (!mine) return false
  try {
    const page = await (await fetch(new URL('./', document.baseURI))).text()
    const entry = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/.exec(page)?.[1]
    return !!entry && new URL(entry, document.baseURI).href !== mine
  } catch {
    return false
  }
}

// True when a reload costs nothing now; a costs() that fails or does not
// answer soon counts as a cost, and the notice is shown instead.
async function costsNone(costs) {
  try {
    const owed = await Promise.race([costs(), new Promise((r) => setTimeout(() => r(null), 3000))])
    return Array.isArray(owed) && owed.length === 0
  } catch {
    return false
  }
}

/** Asks for new builds while the page is open, and offers the reload when one takes over. */
function offerNewBuilds({ save, costs, reload }) {
  const sw = navigator.serviceWorker
  if (!sw) return
  // A worker that takes the page over is a new build once one was here when
  // the page started: it served the page, or (after a hard reload, which
  // skips it) it was installed. On a first visit, the first is the site itself.
  let known = !!sw.controller
  sw.getRegistration()
    .then((r) => {
      if (r?.active) known = true
    })
    .catch(() => {})
  let shown = null

  // Update, and Update anyway: reload, once the student has been told every
  // cost there is now (a board plugged in, a program started, since the last word).
  const update = async (told = []) => {
    const owed = await costs()
    if (owed.some((c) => !told.includes(c))) {
      shown.say({
        kind: 'update',
        title: t('update.costTitle'),
        detail: owed.join(' '),
        actions: [
          { label: t('update.anyway'), primary: true, run: () => update(owed) },
          { label: t('update.later') },
        ],
      })
      return true
    }
    save()
    reload()
  }

  // Untouched since it opened: no key, click or tap yet.
  const opened = performance.now()
  let touched = false
  const touch = () => {
    touched = true
    for (const type of TOUCHES) window.removeEventListener(type, touch, true)
  }
  for (const type of TOUCHES) window.addEventListener(type, touch, true)

  // A reload served the old build from the service worker while the new one
  // installed (a plain reload always does, once, after a deploy): when the
  // student has done nothing on it yet, it goes onto the new build at once,
  // and never asks. A page in use is only offered the update. The new worker
  // may have taken the page over before this ran (a deploy that changed
  // little installs at once), so the page asks what build it would get now.
  // reloadOnce saves first, and never reloads twice in a minute, so a site
  // that serves two builds in turn cannot reload the page forever.
  const untouched = () => !touched && performance.now() - opened < UNTOUCHED_MS
  const ontoNewBuild = async () =>
    untouched() && (await servedNewer()) && untouched() && (await costsNone(costs)) && untouched() && reloadOnce()
  const offer = () => {
    shown?.close()
    shown = notice({
      kind: 'update',
      title: t('update.title'),
      detail: t('update.detail'),
      actions: [
        { label: t('update.now'), primary: true, run: () => update() },
        { label: t('update.later') },
      ],
    })
  }
  // Taken over before this ran, and so on an old build: onto the new one,
  // or the notice, as the takeover would have given.
  if (sw.controller) {
    servedNewer().then(async (newer) => {
      if (newer && !(await ontoNewBuild())) offer()
    })
  }

  sw.addEventListener('controllerchange', async () => {
    const isNew = known
    known = true
    if (!isNew) return
    if (!(await ontoNewBuild())) offer()
  })

  const check = () => {
    if (document.hidden) return
    sw.getRegistration()
      .then((r) => r?.update())
      .catch(() => {}) // offline, or the site unreachable: ask again later
  }
  document.addEventListener('visibilitychange', check)
  window.addEventListener('online', check)
  setInterval(check, CHECK_EVERY_MS)
}
