/**
 * The firmware updater's dialog (docs/firmware-updater.md): what the board
 * gets, how to put it in update mode, Chrome's list, the update itself, and
 * what to do next, in words a student can follow. "Bootloader" and "port"
 * never appear; the mode is update mode.
 *
 * Shown only on a preview build (VITE_UPDATER=1), with `opencodebot.updater.v1`
 * set to "on" in this browser, or with the loopback board (`?flasher=loopback`).
 */
import { t } from '../i18n/index.js'
import { getTarget } from '../device/targets.js'
import { UPDATE_BOARDS, UPDATE_FILTERS, loadFirmwareList, fetchImage, isOlder } from './firmware.js'
import { openFlasher, FlashError } from './flasher.js'
import { runUpdate, UpdateStop } from './update.js'
import { boardFlash, loopbackFlasher, loopbackFromUrl, demoImage, DEMO_DATE, BOARD_LAYOUTS, LOOPBACK_CHIPS } from './loopback-flasher.js'

export const UPDATER_FLAG = 'opencodebot.updater.v1'
const UNFINISHED = 'opencodebot.updater.unfinished.v1'
const SUPPORT = 'support@firialabs.com'

const store = {
  get(k) {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  set(k, v) {
    try {
      if (v == null) localStorage.removeItem(k)
      else localStorage.setItem(k, v)
    } catch {
      // private window: nothing remembered
    }
  },
}

/** Whether this build offers the updater at all. */
export function updaterOffered() {
  return import.meta.env?.VITE_UPDATER === '1' || store.get(UPDATER_FLAG) === 'on' || !!loopbackFromUrl()
}

/** Whether this browser can update a board (Web Serial), or the loopback stands in. */
export const canUpdate = () => !!loopbackFromUrl() || ('serial' in navigator)

const name = (boardId) => getTarget(boardId)?.name ?? boardId
const monthYear = (date) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(document.documentElement.lang || undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** The firmware list, loaded once; the loopback's own when it stands in. */
let listing = null
export function firmwareList() {
  if (loopbackFromUrl()) return Promise.resolve(Object.fromEntries(Object.keys(UPDATE_BOARDS).map((b) => [b, { file: 'loopback', date: DEMO_DATE, sha256: '0'.repeat(64) }])))
  listing ??= loadFirmwareList()
  return listing
}

// The loopback's boards, kept for the page's life so Try again finds a half-written one as it was left.
const loopFlash = new Map()
let loopFailed = false

/** A flasher for `boardId`'s update: the loopback's, or a real board chosen in Chrome's list. */
async function getFlasher(boardId) {
  const loop = loopbackFromUrl()
  if (loop) {
    const really = loop.board ?? boardId
    const key = `${really}:${loop.layout ?? ''}`
    if (!loopFlash.has(key)) loopFlash.set(key, boardFlash(really, loop.layout ? { layout: BOARD_LAYOUTS[loop.layout] } : {}))
    const fail = loopFailed ? null : loop.fail
    if (fail === 'none') {
      loopFailed = true
      throw Object.assign(new Error('none'), { name: 'NotFoundError' })
    }
    if (fail && fail !== 'normal') loopFailed = true
    return loopbackFlasher(loopFlash.get(key), { chip: LOOPBACK_CHIPS[really], fail: ['no-sync', 'gone', 'mismatch'].includes(fail) ? fail : null, delay: 40 })
  }
  const port = await navigator.serial.requestPort({ filters: UPDATE_FILTERS })
  return openFlasher(port)
}

const imageFor = (boardId, entry) => (loopbackFromUrl() ? Promise.resolve(demoImage(boardId)) : fetchImage(entry))

let updatedThisSession = 0

/**
 * Open the updater for `boardId`. `firmware`: the connected board's { version, date } or null.
 * `link`: the serial link, paused while the updater has a board. Resolves when it closes,
 * with whether a board was updated.
 */
export async function openUpdater({ boardId, firmware = null, link = null }) {
  const board = UPDATE_BOARDS[boardId]
  const entry = (await firmwareList())[boardId]
  if (!board || !entry) return false
  let dialog = document.getElementById('updater')
  if (!dialog) {
    dialog = document.createElement('dialog')
    dialog.id = 'updater'
    dialog.className = 'modal updater'
    document.body.append(dialog)
  }
  const boardName = name(boardId)
  const words = { board: boardName, hold: board.hold, press: board.press, label: board.label }
  let busy = false
  let updated = false
  // The screen showing, so a board starting as itself is read only on the steps.
  let screen = 'intro'
  const guard = (e) => {
    e.preventDefault()
    e.returnValue = ''
  }
  // Escape doesn't close it mid-update.
  dialog.oncancel = (e) => busy && e.preventDefault()
  if (link) link.paused = true

  const render = (title, bodyHtml, buttons) => {
    dialog.innerHTML = '<form method="dialog" class="modal-inner"><h2></h2><div class="modal-body"></div><div class="modal-actions"></div></form>'
    dialog.querySelector('h2').textContent = title
    dialog.querySelector('.modal-body').innerHTML = bodyHtml
    const row = dialog.querySelector('.modal-actions')
    for (const b of buttons) {
      const el = document.createElement('button')
      el.type = b.close ? 'submit' : 'button'
      el.className = b.primary ? 'btn' : 'btn btn-ghost'
      el.textContent = b.label
      if (b.id) el.dataset.updater = b.id
      if (b.on) el.addEventListener('click', b.on)
      row.append(el)
    }
    ;(row.querySelector('.btn:not(.btn-ghost)') ?? row.querySelector('.btn'))?.focus()
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  const p = (text) => `<p>${esc(text)}</p>`
  const close = { label: t('update.close'), close: true, id: 'close' }

  const intro = () => {
    screen = 'intro'
    const newer = monthYear(entry.date)
    const older = isOlder(firmware, entry)
    const lines = []
    if (store.get(UNFINISHED) === boardId) lines.push(t('update.unfinished', words))
    else if (firmware?.date && older !== null) lines.push(t('update.fromTo', { ...words, have: monthYear(firmware.date), newer }))
    else lines.push(t('update.puts', { ...words, newer }))
    if (older === false) lines.push(t('update.already', words))
    lines.push(t('update.filesStay'))
    render(t('update.title', words), lines.map(p).join(''), [
      { label: t('update.cancel'), close: true, id: 'cancel' },
      { label: t('update.getReady'), primary: true, id: 'next', on: ready },
    ])
  }

  const steps = () => {
    const list = board.powerSwitch
      ? [t('update.step.switch'), t('update.step.plug'), t('update.step.hold', words), t('update.step.press', words), t('update.step.release', words)]
      : [t('update.step.plug'), t('update.step.hold', words), t('update.step.press', words), t('update.step.release', words)]
    return `<ol class="updater-steps">${list.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`
  }

  const ready = () => {
    screen = 'ready'
    render(t('update.readyTitle', words), steps() + p(t('update.dark')) + p(t('update.listName', { ...words, listed: board.listed })), [
      { label: t('update.back'), id: 'back', on: intro },
      { label: t('update.connect'), primary: true, id: 'connect', on: connect },
    ])
  }

  const nothing = () => {
    screen = 'nothing'
    const items = [t('update.none.mode', words), t('update.none.cable'), t('update.none.tabs'), t('update.none.school', { ids: '303A:0002, 303A:1001' })]
    render(t('update.none.title'), `<ul>${items.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`, [
      { label: t('update.back'), id: 'back', on: ready },
      { label: t('update.connect'), primary: true, id: 'connect', on: connect },
    ])
  }

  const startedNormally = () => {
    screen = 'normal'
    render(t('update.normal.title', words), p(t('update.normal', words)), [close, { label: t('update.tryAgain'), primary: true, id: 'again', on: ready }])
  }

  const stopped = (code, other) => {
    screen = 'stopped'
    const key = {
      'no-sync': 'update.stop.noSync',
      busy: 'update.stop.busy',
      'wrong-board': other === 'codebot-or-codex' ? 'update.stop.wrongChip' : 'update.stop.wrongBoard',
      'old-layout': 'update.stop.oldLayout',
      'factory-app': 'update.stop.factory',
      'unknown-board': 'update.stop.unknown',
      'bad-image': 'update.stop.download',
      fetch: 'update.stop.download',
      hash: 'update.stop.download',
      read: 'update.stop.read',
      gone: 'update.stop.gone',
      write: 'update.stop.gone',
      mismatch: 'update.stop.mismatch',
    }[code] ?? 'update.stop.gone'
    const again = !['old-layout', 'factory-app', 'unknown-board', 'wrong-board'].includes(code)
    const text = t(key, { ...words, other: other && other !== 'codebot-or-codex' ? name(other) : '' })
    render(t('update.stop.title', words), p(text) + p(t('update.support', { email: SUPPORT })), again ? [close, { label: t('update.tryAgain'), primary: true, id: 'again', on: ready }] : [close])
    dialog.querySelector('.modal-body').dataset.stop = code
  }

  const working = (step, fraction = 0) => {
    const label = step === 'writing' ? t('update.writing', { percent: Math.round(fraction * 100) }) : step === 'connecting' ? t('update.connecting', words) : t('update.checking', words)
    screen = 'working'
    if (!dialog.querySelector('.updater-progress')) {
      render(t('update.workingTitle', words), `<p class="updater-step" role="status"></p><progress class="updater-progress" max="100" value="0"></progress>${p(t('update.keep'))}`, [])
    }
    dialog.querySelector('.updater-step').textContent = label
    dialog.querySelector('.updater-progress').value = Math.round(fraction * 100)
  }

  const done = () => {
    screen = 'done'
    updatedThisSession++
    const lines = [t('update.done', words)]
    lines.push(boardId === 'codeair' ? t('update.done.codeair') : t('update.done.press', words))
    if (board.powerSwitch) lines.push(t('update.done.switch'))
    lines.push(t('update.count', { count: updatedThisSession }))
    render(t('update.doneTitle', words), lines.map(p).join(''), [close, { label: t('update.nextBoard', words), primary: true, id: 'next-board', on: ready }])
  }

  async function connect() {
    if (busy) return
    if (loopbackFromUrl()?.fail === 'normal' && !loopFailed) {
      loopFailed = true
      return startedNormally()
    }
    let flasher
    try {
      working('connecting')
      busy = true
      flasher = await getFlasher(boardId)
    } catch (err) {
      busy = false
      if (err?.name === 'NotFoundError') return nothing()
      return stopped(err?.code === 'busy' ? 'busy' : 'no-sync')
    }
    window.addEventListener('beforeunload', guard)
    let outcome
    try {
      const image = await imageFor(boardId, entry)
      await runUpdate({
        boardId,
        flasher,
        image,
        onStep: (s) => {
          // Remembered from the first write: an update refused before it has nothing unfinished.
          if (s === 'writing') store.set(UNFINISHED, boardId)
          if (s !== 'done') working(s)
        },
        onProgress: (f) => working('writing', f),
      })
      store.set(UNFINISHED, null)
      updated = true
      outcome = done
    } catch (err) {
      if (err instanceof UpdateStop || err instanceof FlashError || err?.code) {
        outcome = () => stopped(err.code, err.board)
      } else {
        console.warn('updater', err)
        outcome = () => stopped('write')
      }
    } finally {
      await flasher?.close()
      busy = false
      window.removeEventListener('beforeunload', guard)
    }
    // Shown once the board is let go, so Next board or Try again starts from a closed port.
    outcome()
  }

  // A board that starts as itself while the steps show: the hold key was let go too soon.
  // Only a board that went away (the reset button) and came back as itself within a few
  // seconds, so plugging one in or a board on the done screen doesn't count.
  const portOf = (e) => (e.target?.getInfo ? e.target : e.port)
  const ours = (e) => portOf(e)?.getInfo?.().usbVendorId === 0x544d
  let leftAt = 0
  const onDisconnect = (e) => {
    if (ours(e)) leftAt = Date.now()
  }
  const onConnect = (e) => {
    if (!busy && screen === 'ready' && ours(e) && Date.now() - leftAt < 5000 && dialog.open) startedNormally()
  }
  navigator.serial?.addEventListener?.('connect', onConnect)
  navigator.serial?.addEventListener?.('disconnect', onDisconnect)

  intro()
  dialog.showModal()
  // Escape pressed twice can close a dialog whatever oncancel says: while it works, it opens
  // again, and the serial link stays paused until the update is through.
  await new Promise((resolve) => {
    const closed = () => {
      if (busy) dialog.showModal()
      else {
        dialog.removeEventListener('close', closed)
        resolve()
      }
    }
    dialog.addEventListener('close', closed)
  })
  navigator.serial?.removeEventListener?.('connect', onConnect)
  navigator.serial?.removeEventListener?.('disconnect', onDisconnect)
  if (link) link.paused = false
  return updated
}

/** Whether the board's firmware ({ version, date }) is older than what the updater carries for `boardId`. */
export async function newerFor(boardId, firmware) {
  const entry = (await firmwareList())[boardId]
  return isOlder(firmware, entry) === true
}
